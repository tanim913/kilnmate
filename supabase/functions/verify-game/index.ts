// verify-game: replays a game's stored moves with chess.js and settles rule-based endings.
//
// Players submit moves through the play_move RPC, which checks turn order and clocks but
// knows no chess. A client calls this function when its own chess.js sees a checkmate, a
// draw by rule, or an illegal move from the opponent. The replay here is the authority:
//   - an illegal move loses the game for the side that played it ('illegal')
//   - checkmate, stalemate, threefold, fifty-move and insufficient material end the game
// Anything else leaves the game untouched. Deploy with JWT verification on (the default).

import { createClient } from 'npm:@supabase/supabase-js@2';
import { Chess } from 'npm:chess.js@1.4.0';

// Browsers may call this only from the live site, its preview deploys and local development.
const ALLOWED_ORIGIN = /^(https:\/\/([a-z0-9-]+\.)?kilnmate\.pages\.dev|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;
function corsFor(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGIN.test(origin) ? origin : 'https://kilnmate.pages.dev',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(body: unknown, status: number, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },
  });
}

type Verdict = { winner: 'w' | 'b' | null; reason: string; ply: number } | null;

function replay(startFen: string | null, moves: string[]): { verdict: Verdict; fen: string } {
  let chess: Chess;
  try {
    chess = new Chess(startFen ?? undefined);
  } catch {
    chess = new Chess();
  }
  for (let i = 0; i < moves.length; i++) {
    const uci = moves[i];
    const mover = chess.turn();
    let ok = false;
    if (/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) {
      try {
        ok = Boolean(chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }));
      } catch {
        ok = false;
      }
    }
    if (!ok) return { verdict: { winner: mover === 'w' ? 'b' : 'w', reason: 'illegal', ply: i + 1 }, fen: chess.fen() };
    const v = ruleEnding(chess, i + 1);
    if (v) return { verdict: v, fen: chess.fen() };
  }
  return { verdict: null, fen: chess.fen() };
}

function ruleEnding(chess: Chess, ply: number): Verdict {
  if (chess.isCheckmate()) return { winner: chess.turn() === 'w' ? 'b' : 'w', reason: 'checkmate', ply };
  if (chess.isStalemate()) return { winner: null, reason: 'stalemate', ply };
  if (chess.isInsufficientMaterial()) return { winner: null, reason: 'insufficient', ply };
  if (chess.isThreefoldRepetition()) return { winner: null, reason: 'threefold', ply };
  if (chess.isDrawByFiftyMoves()) return { winner: null, reason: 'fifty-move', ply };
  return null;
}

Deno.serve(async (req: Request) => {
  const cors = corsFor(req);
  const send = (b: unknown, status = 200) => json(b, status, cors);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return send({ error: 'method not allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const authHeader = req.headers.get('Authorization') ?? '';
  const token = authHeader.replace(/^Bearer\s+/i, '');
  if (!token) return send({ error: 'not signed in' }, 401);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  const { data: userData, error: userErr } = await admin.auth.getUser(token);
  if (userErr || !userData.user) return send({ error: 'not signed in' }, 401);

  if (Number(req.headers.get('Content-Length') ?? 0) > 1024) return send({ error: 'bad request' }, 413);
  let gameId: string;
  try {
    gameId = String((await req.json()).game_id ?? '');
  } catch {
    return send({ error: 'bad request' }, 400);
  }
  if (!/^[0-9a-f-]{36}$/i.test(gameId)) return send({ error: 'bad game id' }, 400);

  const { data: g, error } = await admin
    .from('games')
    .select('id, status, white_id, black_id, start_fen, moves')
    .eq('id', gameId)
    .maybeSingle();
  if (error) {
    console.error('verify-game: load failed', error.message);
    return send({ error: 'server error' }, 500);
  }
  if (!g) return send({ error: 'game not found' }, 404);
  const uid = userData.user.id;
  if (uid !== g.white_id && uid !== g.black_id) return send({ error: 'not a player in this game' }, 403);
  if (g.status !== 'active') return send({ status: g.status, settled: false });

  const { verdict, fen } = replay(g.start_fen, g.moves ?? []);
  if (!verdict) {
    // Keep the stored position honest even when nothing ends: clients write the fen.
    await admin.from('games').update({ fen }).eq('id', g.id).eq('status', 'active');
    return send({ status: 'active', settled: false });
  }

  const { error: settleErr } = await admin.rpc('settle_game', {
    p_game: g.id,
    p_winner: verdict.winner,
    p_reason: verdict.reason,
  });
  if (settleErr) {
    console.error('verify-game: settle failed', settleErr.message);
    return send({ error: 'server error' }, 500);
  }
  return send({ status: 'ended', settled: true, winner: verdict.winner, reason: verdict.reason, ply: verdict.ply });
});
