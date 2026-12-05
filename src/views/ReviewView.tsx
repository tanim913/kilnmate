import type { JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Chess } from "chess.js";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Lightbulb,
  RefreshCw,
  Microscope,
  Sparkles,
} from "lucide";
import { Icon } from "../ui/Icon";
import {
  CameraCluster,
  EvalBar,
  NavButtons,
  BoardPlayers,
  PromotionDialog,
  useBoardKeys,
} from "../ui/hud";
import { ClassBadge, MoveList, classIcon } from "../ui/MoveList";
import { useStage, DOCK_WIDTH } from "./useStage";
import { game, type GameDriver, type PlayerInfo } from "../game/GameController";
import {
  analyzeGame,
  evaluatePosition,
  type GameReview,
} from "../review/analyzeGame";
import { MOVE_CLASS_META, type MoveClass } from "../review/classify";
import { winPercent } from "../review/accuracy";
import { getCachedReview, putCachedReview } from "../review/reviewCache";
import { getLocalGame, listLocalGames } from "../game/archive";
import { navigate, href } from "../app/router";
import { railContent, stageBusy, stagePaused, toast } from "../app/store";
import { supabase } from "../net/supabase";
import { START_FEN, type GameResult } from "../chess/engine";
import { playSound } from "../audio/sound";

interface SourceGame {
  key: string;
  remoteId?: string;
  startFen: string;
  moves: string[];
  players: { w: PlayerInfo; b: PlayerInfo };
  result: GameResult | null;
  userColor: "w" | "b" | null;
}

async function loadSource(
  source: string | undefined,
  id: string | undefined,
): Promise<SourceGame | null> {
  if (source === "local" && id) {
    const g = getLocalGame(id);
    if (!g) return null;
    return {
      key: `local:${id}`,
      remoteId: g.remoteId,
      startFen: g.startFen,
      moves: g.moves,
      players: g.players,
      result: g.result,
      userColor: g.userColor,
    };
  }
  if (source === "online" && id && supabase) {
    const { data } = await supabase.rpc("get_game", { p_game: id });
    if (!data) return null;
    const row = data as {
      start_fen: string | null;
      moves: string[];
      white_id: string;
      black_id: string;
      winner: "w" | "b" | null;
      end_reason: string | null;
    };
    const { data: profs } = await supabase
      .from("profiles")
      .select("id,username,avatar_url")
      .in("id", [row.white_id, row.black_id]);
    const by = new Map(
      (
        (profs ?? []) as Array<{
          id: string;
          username: string;
          avatar_url: string | null;
        }>
      ).map((p) => [p.id, p]),
    );
    return {
      key: `online:${id}`,
      remoteId: id,
      startFen: row.start_fen || START_FEN,
      moves: row.moves,
      players: {
        w: { name: by.get(row.white_id)?.username ?? "White" },
        b: { name: by.get(row.black_id)?.username ?? "Black" },
      },
      result: row.end_reason
        ? ({ winner: row.winner, reason: row.end_reason } as GameResult)
        : null,
      userColor: null,
    };
  }
  if (source === "current" && game.engine.ply > 0) {
    return {
      key: `current:${game.engine.getUciMoves().join("")}`,
      startFen: game.engine.startFen,
      moves: game.engine.getUciMoves(),
      players: game.players.value,
      result: game.result.value,
      userColor: game.userColor.value,
    };
  }
  return null;
}

/** Review budget per position: depth 18 in quiet positions, capped at ~160k nodes in sharp ones.
 * About 9× faster than a flat depth 14 with the same blunders, mistakes and accuracy (±1). */
const REVIEW_DEPTH = 18;
const REVIEW_NODES = 160_000;
const NARROW = "(max-width: 920px)";

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches);
  useEffect(() => {
    const mq = window.matchMedia(NARROW);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return narrow;
}

const reviewDriver: GameDriver = {
  kind: "review",
  canMove: () => false,
  allowNavigation: true,
};

/** White win% curve with key moments; click to jump. */
function EvalGraph({
  review,
  ply,
  onSeek,
}: {
  review: GameReview;
  ply: number;
  onSeek: (p: number) => void;
}): JSX.Element {
  const W = 320;
  const H = 84;
  const n = review.winsWhite.length;
  const x = (i: number) => (n <= 1 ? 0 : (i / (n - 1)) * W);
  const y = (w: number) => H - (w / 100) * H;
  const pts = review.winsWhite
    .map((w, i) => `${x(i).toFixed(1)},${y(w).toFixed(1)}`)
    .join(" ");
  const area = `0,${H} ${pts} ${W},${H}`;
  const bad = review.moves.filter(
    (m) =>
      m.cls === "blunder" ||
      m.cls === "mistake" ||
      m.cls === "miss" ||
      m.cls === "brilliant" ||
      m.cls === "great",
  );
  const svgRef = useRef<SVGSVGElement>(null);
  const seek = (e: MouseEvent) => {
    const r = svgRef.current!.getBoundingClientRect();
    const i = Math.round(((e.clientX - r.left) / r.width) * (n - 1));
    onSeek(Math.max(0, Math.min(n - 1, i)));
  };
  return (
    <svg
      ref={svgRef}
      class="eval-graph"
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      role="img"
      aria-label="Evaluation graph"
      onClick={seek}
    >
      <rect class="eval-graph-bg" x="0" y="0" width={W} height={H} />
      <polygon class="eval-graph-area" points={area} />
      <line class="eval-graph-mid" x1="0" x2={W} y1={H / 2} y2={H / 2} />
      <line class="eval-graph-cursor" x1={x(ply)} x2={x(ply)} y1="0" y2={H} />
      {bad.map((m) => (
        <circle
          key={m.ply}
          cx={x(m.ply)}
          cy={y(review.winsWhite[m.ply])}
          r="3.2"
          fill={MOVE_CLASS_META[m.cls].color}
        />
      ))}
    </svg>
  );
}

const SUMMARY_CLASSES: MoveClass[] = [
  "brilliant",
  "great",
  "best",
  "excellent",
  "good",
  "book",
  "inaccuracy",
  "mistake",
  "miss",
  "blunder",
];

function Summary({
  review,
  players,
  onPick,
}: {
  review: GameReview;
  players: SourceGame["players"];
  onPick: (cls: MoveClass, color?: "w" | "b") => void;
}): JSX.Element {
  return (
    <div class="review-summary">
      <div class="acc-row">
        {(["w", "b"] as const).map((c) => (
          <div key={c} class={`acc-card is-${c === "w" ? "white" : "black"}`}>
            <span class="acc-name">{players[c].name}</span>
            <span class="acc-value mono">{review.accuracy[c].toFixed(1)}</span>
            <span class="acc-label">accuracy</span>
            <span
              class="acc-est mono"
              title="Estimated playing strength in this game"
            >
              ≈ {review.estRating[c]}
            </span>
          </div>
        ))}
      </div>
      {review.opening && (
        <p class="review-opening">
          <span class="mono muted">{review.opening.eco}</span>{" "}
          {review.opening.name}
        </p>
      )}
      <table class="class-table">
        <tbody>
          {SUMMARY_CLASSES.map((cls) => {
            const w = review.counts.w[cls] ?? 0;
            const b = review.counts.b[cls] ?? 0;
            const label = MOVE_CLASS_META[cls].label;
            const count = (c: "w" | "b", n: number) =>
              n ? (
                <button
                  type="button"
                  class="class-count mono"
                  onClick={() => onPick(cls, c)}
                  aria-label={`${players[c].name}: ${n} ${label}, show next`}
                >
                  {n}
                </button>
              ) : (
                <span class="class-count is-zero mono">0</span>
              );
            return (
              <tr key={cls} class={w + b ? "" : "is-empty"}>
                <td class="num">{count("w", w)}</td>
                <td>
                  {w + b ? (
                    <button
                      type="button"
                      class="class-cell"
                      onClick={() => onPick(cls)}
                      title={`Show the next ${label.toLowerCase()} move`}
                    >
                      <ClassBadge cls={cls} size={18} />
                      <span>{label}</span>
                    </button>
                  ) : (
                    <span class="class-cell">
                      <ClassBadge cls={cls} size={18} />
                      <span>{label}</span>
                    </span>
                  )}
                </td>
                <td class="num">{count("b", b)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

interface RetryState {
  ply: number;
  status: "waiting" | "checking" | "good" | "bad";
  text?: string;
}

export function ReviewView({
  source,
  id,
}: {
  source?: string;
  id?: string;
}): JSX.Element {
  useStage({ right: DOCK_WIDTH + 24, interactive: true }, [source, id]);
  useBoardKeys(true);
  const [src, setSrc] = useState<SourceGame | null>(null);
  const [missing, setMissing] = useState(false);
  const [review, setReview] = useState<GameReview | null>(null);
  const [progress, setProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [tab, setTab] = useState<"coach" | "summary">("summary");
  const [retry, setRetry] = useState<RetryState | null>(null);
  const cancel = useRef({ cancelled: false });
  const narrow = useNarrow();
  // Phones: the report opens over the whole stage; the player can drop it to see the board.
  const [full, setFull] = useState(() => window.matchMedia(NARROW).matches);
  const sheetFull = narrow && full;

  const showReviewBoard = (s: SourceGame, ply?: number) => {
    game.start({
      driver: reviewDriver,
      fen: s.startFen,
      uciMoves: s.moves,
      players: s.players,
      title: "Game review",
      orientation: s.userColor ?? "w",
    });
    if (s.result) game.result.value = s.result;
    game.navigate(ply ?? 0);
  };

  useEffect(() => {
    let live = true;
    cancel.current = { cancelled: false };
    setReview(null);
    setMissing(false);
    void (async () => {
      const s = await loadSource(source, id);
      if (!live) return;
      if (!s || !s.moves.length) {
        setMissing(true);
        return;
      }
      setSrc(s);
      showReviewBoard(s);
      const cached = await getCachedReview(s.key, s.remoteId);
      if (cached && cached.moves.length === s.moves.length) {
        setReview(cached);
        return;
      }
      setProgress({ done: 0, total: s.moves.length + 1 });
      try {
        const r = await analyzeGame(s.startFen, s.moves, {
          depth: REVIEW_DEPTH,
          nodes: REVIEW_NODES,
          signal: cancel.current,
          onProgress: (done, total) => live && setProgress({ done, total }),
        });
        if (!live) return;
        putCachedReview(s.key, r, s.remoteId);
        setReview(r);
        setProgress(null);
        playSound("notify");
      } catch (e) {
        if ((e as Error).message !== "cancelled")
          toast("Review failed: the engine stopped.", "error");
      }
    })();
    return () => {
      live = false;
      cancel.current.cancelled = true;
      game.arrows.value = [];
    };
  }, [source, id]);

  const ply = game.currentPly();
  const move = review && ply > 0 ? review.moves[ply - 1] : null;
  const classes = useMemo(() => review?.moves.map((m) => m.cls), [review]);

  // The covered stage stops drawing; while the engine works, it draws at the background rate.
  useEffect(() => {
    stagePaused.value = sheetFull;
    return () => {
      stagePaused.value = false;
    };
  }, [sheetFull]);
  const analysing = Boolean(progress) && !review;
  useEffect(() => {
    stageBusy.value = analysing;
    return () => {
      stageBusy.value = false;
    };
  }, [analysing]);

  // Going to a move from the full-screen report (move list, arrows) drops the sheet to show the board.
  const lastPly = useRef<number | null>(null);
  useEffect(() => {
    if (!review) {
      lastPly.current = null;
      return;
    }
    if (lastPly.current !== null && lastPly.current !== ply && sheetFull)
      setFull(false);
    lastPly.current = ply;
  }, [ply, review]);

  const jump = (p: number) => {
    game.navigate(p);
    if (narrow) setFull(false);
  };

  /** Next move of this class after the current one (wrapping), for one side or both. */
  const pickClass = (cls: MoveClass, color?: "w" | "b") => {
    if (!review || retry) return;
    const list = review.moves.filter(
      (m) => m.cls === cls && (!color || m.color === color),
    );
    if (!list.length) return;
    const next = list.find((m) => m.ply > ply) ?? list[0];
    jump(next.ply);
  };

  // Arrows: played move (class colour) and, for errors, the better move in green.
  useEffect(() => {
    if (retry) return;
    if (!move) {
      game.arrows.value = [];
      return;
    }
    const arrows = [];
    const needsBest = ["inaccuracy", "mistake", "blunder", "miss"].includes(
      move.cls,
    );
    if (needsBest && move.bestUci && move.bestUci !== move.uci) {
      arrows.push({
        from: move.bestUci.slice(0, 2) as never,
        to: move.bestUci.slice(2, 4) as never,
        color: "#8fbf5a",
        opacity: 0.8,
      });
    }
    game.arrows.value = arrows;
    game.marks.value = [];
  }, [move?.ply, review, retry]);

  // The 3D coin over the moved piece: its class mark, as on chess.com's board badges.
  useEffect(() => {
    if (retry || !move) {
      game.moveBadge.value = null;
      return;
    }
    const meta = MOVE_CLASS_META[move.cls];
    game.moveBadge.value = {
      square: move.uci.slice(2, 4) as never,
      color: meta.color,
      symbol: meta.symbol,
      icon: classIcon(move.cls) ?? undefined,
    };
  }, [move?.ply, review, retry]);
  useEffect(
    () => () => {
      game.moveBadge.value = null;
    },
    [],
  );

  useEffect(() => {
    railContent.value = move ? (
      <span class="rail-review">
        <ClassBadge cls={move.cls} size={16} /> {Math.ceil(move.ply / 2)}
        {move.color === "w" ? "." : "…"} {move.san} ·{" "}
        {MOVE_CLASS_META[move.cls].label}
      </span>
    ) : (
      <span class="notation-empty">
        {review ? "Step through with ← →" : "Reviewing…"}
      </span>
    );
  }, [move?.ply, review]);

  const startRetry = () => {
    if (!move || !src) return;
    const target = move.ply;
    const fen = move.fenBefore;
    const color = move.color;
    const best = move.bestUci;
    setRetry({ ply: target, status: "waiting" });
    game.start({
      driver: {
        kind: "review",
        canMove: (c) => c === color,
        onUserMove: (rec) => {
          setRetry({ ply: target, status: "checking" });
          void evaluatePosition(rec.fenAfter, 12).then((ev) => {
            const wb = winPercent(
              color === "w"
                ? review!.evals[target - 1]
                : -review!.evals[target - 1],
            );
            const wa = winPercent(color === "w" ? ev.cp : -ev.cp);
            const good = rec.uci === best || wb - wa < 4;
            playSound(good ? "correct" : "wrong");
            setRetry({
              ply: target,
              status: good ? "good" : "bad",
              text: good
                ? rec.uci === best
                  ? "That is the best move."
                  : "Good enough: that keeps the advantage."
                : `Not quite. ${move.bestSan} was stronger.`,
            });
          });
        },
      },
      fen,
      players: src.players,
      title: "Retry",
      orientation: color,
    });
  };

  const endRetry = () => {
    if (!src || !retry) return;
    const back = retry.ply;
    setRetry(null);
    showReviewBoard(src, back);
  };

  if (missing) {
    const recent = listLocalGames().slice(0, 6);
    return (
      <aside class="dock" aria-label="Game review">
        <div class="dock-body">
          <h2 class="dock-title">Game review</h2>
          <p class="muted">
            That game is not on this device. Pick one of your recent games:
          </p>
          <div class="action-list">
            {recent.map((g) => (
              <a
                key={g.id}
                class="action-row"
                href={href(`/review/local/${g.id}`)}
              >
                <span class="action-label">
                  {g.players.w.name} – {g.players.b.name}
                </span>
                <span class="action-meta">
                  {new Date(g.date).toLocaleDateString()}
                </span>
              </a>
            ))}
            {!recent.length && (
              <p class="muted small">
                No games yet. Play one and it will show up here.
              </p>
            )}
          </div>
        </div>
      </aside>
    );
  }

  const evalCp = review ? (review.evals[ply] ?? 0) : 0;

  return (
    <>
      <div class="eval-bar-slot">
        {review && (
          <EvalBar
            cp={evalCp}
            mate={Math.abs(evalCp) >= 99000 ? (evalCp > 0 ? 1 : -1) : null}
          />
        )}
      </div>
      <BoardPlayers />
      <CameraCluster />
      <PromotionDialog />
      <aside
        class={`dock review-dock${sheetFull ? " is-full" : ""}`}
        aria-label="Game review"
      >
        <div class="dock-tabs-row">
          <div class="dock-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "summary"}
              class={`dock-tab${tab === "summary" ? " is-active" : ""}`}
              onClick={() => setTab("summary")}
            >
              Report
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "coach"}
              class={`dock-tab${tab === "coach" ? " is-active" : ""}`}
              onClick={() => setTab("coach")}
            >
              Moves
            </button>
          </div>
          {narrow && (
            <button
              type="button"
              class="util-btn icon-btn sheet-toggle"
              aria-expanded={full}
              aria-label={full ? "Show the board" : "Expand the report"}
              title={full ? "Show the board" : "Expand the report"}
              onClick={() => setFull(!full)}
            >
              <Icon node={full ? ChevronDown : ChevronUp} size={18} />
            </button>
          )}
        </div>
        <div class="dock-body">
          {!review && progress && (
            <div class="review-progress" role="status">
              <Icon node={Microscope} />
              <div class="progress-track">
                <div
                  class="progress-fill"
                  style={{
                    width: `${(progress.done / progress.total) * 100}%`,
                  }}
                />
              </div>
              <span class="mono muted">
                {progress.done}/{progress.total} positions
              </span>
            </div>
          )}
          {review && src && (
            <>
              <EvalGraph
                review={review}
                ply={retry ? retry.ply - 1 : ply}
                onSeek={(p) => !retry && jump(p)}
              />
              {retry ? (
                <div class={`coach-card is-${retry.status}`}>
                  <p class="coach-text">
                    {retry.status === "waiting" &&
                      "Find a better move for this position."}
                    {retry.status === "checking" && "Checking…"}
                    {(retry.status === "good" || retry.status === "bad") &&
                      retry.text}
                  </p>
                  <div class="coach-actions">
                    {retry.status === "bad" && (
                      <button
                        type="button"
                        class="btn btn-small"
                        onClick={startRetry}
                      >
                        <Icon node={RefreshCw} size={14} /> Try again
                      </button>
                    )}
                    <button
                      type="button"
                      class="btn btn-small"
                      onClick={endRetry}
                    >
                      <Icon node={ArrowLeft} size={14} /> Back to review
                    </button>
                  </div>
                </div>
              ) : move ? (
                <div
                  class="coach-card"
                  style={
                    {
                      "--class-color": MOVE_CLASS_META[move.cls].color,
                    } as Record<string, string>
                  }
                >
                  <div class="coach-head">
                    <ClassBadge cls={move.cls} size={22} />
                    <span class="coach-move mono">
                      {Math.ceil(move.ply / 2)}
                      {move.color === "w" ? "." : "…"} {move.san}
                    </span>
                    <span class="coach-class">
                      {MOVE_CLASS_META[move.cls].label}
                    </span>
                  </div>
                  <p class="coach-text">{move.coach}</p>
                  {move.bestLineSan.length > 0 && move.bestUci !== move.uci && (
                    <p class="coach-line mono muted">
                      <Icon node={Lightbulb} size={13} />{" "}
                      {move.bestLineSan.slice(0, 6).join(" ")}
                    </p>
                  )}
                  {["inaccuracy", "mistake", "blunder", "miss"].includes(
                    move.cls,
                  ) && (
                    <div class="coach-actions">
                      <button
                        type="button"
                        class="btn btn-small btn-primary"
                        onClick={startRetry}
                      >
                        <Icon node={RefreshCw} size={14} /> Retry
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div class="coach-card">
                  <p class="coach-text">
                    <Icon node={Sparkles} size={14} /> Step through the game
                    with the arrows. Key moments:{" "}
                    {review.keyMoments.map((k) => (
                      <button
                        key={k}
                        type="button"
                        class="link-btn mono"
                        onClick={() => jump(k)}
                      >
                        {Math.ceil(k / 2)}
                        {k % 2 ? "." : "…"}
                        {review.moves[k - 1].san}
                      </button>
                    ))}
                  </p>
                </div>
              )}
              {tab === "summary" ? (
                <Summary
                  review={review}
                  players={src.players}
                  onPick={pickClass}
                />
              ) : (
                <MoveList classes={classes} />
              )}
            </>
          )}
        </div>
        <div class="dock-foot">
          <NavButtons />
          {review && !retry && (
            <button
              type="button"
              class="btn btn-small"
              onClick={() =>
                navigate(
                  `/analysis?fen=${encodeURIComponent(new Chess(game.snapshot.value.fen).fen())}`,
                )
              }
            >
              Analyse here
            </button>
          )}
        </div>
      </aside>
    </>
  );
}
