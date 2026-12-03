/**
 * UCI client for Stockfish 19 (lite NNUE) running in a dedicated Web Worker.
 * Uses the multi-threaded build when the page is cross-origin isolated, else the single-thread build.
 * Searches are serialized: starting a new search stops the current one first.
 */

export interface EngineLine {
  multipv: number;
  depth: number;
  /** Centipawns from the side-to-move's point of view. */
  cp?: number;
  /** Moves to mate from the side-to-move's point of view (negative = getting mated). */
  mate?: number;
  pv: string[];
}

export interface SearchLimits {
  depth?: number;
  movetime?: number;
  nodes?: number;
  multipv?: number;
}

export interface SearchResult {
  bestmove: string | null;
  lines: EngineLine[];
}

type Listener = (line: string) => void;

function engineUrl(): { url: string; threads: number } {
  const base = import.meta.env.BASE_URL || '/';
  const isolated = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
  if (isolated && typeof SharedArrayBuffer !== 'undefined') {
    const cores = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
    return { url: `${base}engine/stockfish-19-lite.js`, threads: cores };
  }
  return { url: `${base}engine/stockfish-19-lite-single.js`, threads: 1 };
}

export function parseInfo(line: string): EngineLine | null {
  if (!line.startsWith('info ') || !line.includes(' pv ') || !line.includes(' score ')) return null;
  const tok = line.split(' ');
  const out: EngineLine = { multipv: 1, depth: 0, pv: [] };
  for (let i = 1; i < tok.length; i++) {
    const t = tok[i];
    if (t === 'depth') out.depth = Number(tok[++i]);
    else if (t === 'multipv') out.multipv = Number(tok[++i]);
    else if (t === 'score') {
      const kind = tok[++i];
      const val = Number(tok[++i]);
      if (kind === 'cp') out.cp = val;
      else if (kind === 'mate') out.mate = val;
      // Skip bound markers: lowerbound / upperbound lines are provisional.
      if (tok[i + 1] === 'lowerbound' || tok[i + 1] === 'upperbound') return null;
    } else if (t === 'pv') {
      out.pv = tok.slice(i + 1).filter(Boolean);
      break;
    }
  }
  return out;
}

export class StockfishEngine {
  private worker: Worker | null = null;
  private listeners = new Set<Listener>();
  private chain: Promise<unknown> = Promise.resolve();
  private searching = false;
  private readonly threads: number;
  readonly ready: Promise<void>;
  readonly multiThreaded: boolean;

  constructor(opts: { hashMb?: number; threads?: number } = {}) {
    const { url, threads } = engineUrl();
    this.threads = opts.threads ?? threads;
    this.multiThreaded = this.threads > 1;
    this.worker = new Worker(url);
    this.worker.onmessage = (e: MessageEvent) => {
      const data = typeof e.data === 'string' ? e.data : String(e.data);
      for (const l of data.split('\n')) if (l) for (const fn of this.listeners) fn(l);
    };
    const nThreads = this.threads;
    this.ready = (async () => {
      await this.sendAndWait('uci', (l) => l === 'uciok');
      if (nThreads > 1) this.send(`setoption name Threads value ${nThreads}`);
      this.send(`setoption name Hash value ${opts.hashMb ?? 32}`);
      await this.isReady();
    })();
  }

  private send(cmd: string): void {
    this.worker?.postMessage(cmd);
  }

  private sendAndWait(cmd: string, done: (line: string) => boolean): Promise<void> {
    return new Promise((resolve) => {
      const fn: Listener = (l) => {
        if (done(l)) {
          this.listeners.delete(fn);
          resolve();
        }
      };
      this.listeners.add(fn);
      this.send(cmd);
    });
  }

  isReady(): Promise<void> {
    return this.sendAndWait('isready', (l) => l === 'readyok');
  }

  async setOption(name: string, value: string | number | boolean): Promise<void> {
    await this.ready;
    await this.whenIdle();
    this.send(`setoption name ${name} value ${value}`);
  }

  async newGame(): Promise<void> {
    await this.ready;
    await this.whenIdle();
    this.send('ucinewgame');
    await this.isReady();
  }

  private whenIdle(): Promise<unknown> {
    return this.chain.catch(() => undefined);
  }

  /** Stops the running search (its promise still resolves with the best move found so far). */
  stop(): void {
    if (this.searching) this.send('stop');
  }

  /**
   * Search `fen` (optionally followed by UCI `moves`). `onInfo` receives the latest line set as depth grows.
   * Calling search while another runs stops the previous one.
   */
  search(
    fen: string,
    limits: SearchLimits,
    onInfo?: (lines: EngineLine[]) => void,
    moves: string[] = [],
  ): Promise<SearchResult> {
    this.stop();
    const job = this.chain.catch(() => undefined).then(async () => {
      await this.ready;
      const multipv = limits.multipv ?? 1;
      this.send(`setoption name MultiPV value ${multipv}`);
      this.send(`position fen ${fen}${moves.length ? ` moves ${moves.join(' ')}` : ''}`);
      const lines = new Map<number, EngineLine>();
      return new Promise<SearchResult>((resolve) => {
        const fn: Listener = (l) => {
          if (l.startsWith('bestmove')) {
            this.listeners.delete(fn);
            this.searching = false;
            const bm = l.split(' ')[1];
            resolve({
              bestmove: bm && bm !== '(none)' ? bm : null,
              lines: [...lines.values()].sort((a, b) => a.multipv - b.multipv),
            });
            return;
          }
          const info = parseInfo(l);
          if (info) {
            lines.set(info.multipv, info);
            if (onInfo && info.multipv === multipv) {
              onInfo([...lines.values()].sort((a, b) => a.multipv - b.multipv));
            }
          }
        };
        this.listeners.add(fn);
        this.searching = true;
        const parts = ['go'];
        if (limits.depth) parts.push('depth', String(limits.depth));
        if (limits.movetime) parts.push('movetime', String(limits.movetime));
        if (limits.nodes) parts.push('nodes', String(limits.nodes));
        if (parts.length === 1) parts.push('depth', '16');
        this.send(parts.join(' '));
      });
    });
    this.chain = job;
    return job;
  }

  terminate(): void {
    this.worker?.terminate();
    this.worker = null;
    this.listeners.clear();
  }
}

let analysisEngine: StockfishEngine | null = null;
let botEngine: StockfishEngine | null = null;

/** Shared engine for analysis, review, hints and puzzles. */
export function getAnalysisEngine(): StockfishEngine {
  if (!analysisEngine) analysisEngine = new StockfishEngine({ hashMb: 64 });
  return analysisEngine;
}

/** Separate engine for bot play so analysis never blocks the opponent's reply. */
export function getBotEngine(): StockfishEngine {
  if (!botEngine) botEngine = new StockfishEngine({ hashMb: 16, threads: 1 });
  return botEngine;
}

/** Converts a side-to-move score to White's point of view in centipawns (mate mapped to ±100000 − n). */
export function toWhiteCp(line: Pick<EngineLine, 'cp' | 'mate'>, sideToMove: 'w' | 'b'): number {
  let cp: number;
  if (line.mate !== undefined) {
    cp = line.mate > 0 ? 100000 - line.mate * 100 : line.mate < 0 ? -100000 - line.mate * 100 : -100000;
    if (line.mate === 0) cp = -100000; // side to move is mated
  } else cp = line.cp ?? 0;
  return sideToMove === 'w' ? cp : -cp;
}
