# Kilnmate

3D chess in rain and fire. An online chess platform played on a ceramic board that lives in a WebGL scene: blue-hour rain on obsidian, or kiln-fired celadon over charred cedar, changing with the time of day.

**Play:** https://kilnmate.pages.dev

## What's in it

- **Play online:** matchmaking from bullet to daily, rated or casual, challenge links, rematches, draw and takeback offers, chat, spectating.
- **Ratings:** Glicko-2 per category (bullet, blitz, rapid, daily, puzzles) with history graphs and leaderboards.
- **Bots:** nine Stockfish personalities from 400 to 3000, with hints and takebacks.
- **Game Review:** accuracy, move classifications, evaluation graph, key moments, best-move arrows and "retry the mistake".
- **Analysis board:** three engine lines, eval bar, arrows, PGN/FEN import and export, opening names.
- **Puzzles:** rated puzzles with themes, Puzzle Rush (3 min, 5 min, survival) and a daily puzzle.
- **Learn:** guided lessons from the rules to endgames.
- **Tournaments:** hourly arenas (win streaks earn double points) and a nightly swiss.
- **Profiles:** rating tiles and charts, results, badges, friends, game archive with PGN download.
- **The board:** camera presets with a view lock and a flat top-down view, sculpted pieces with crackle glaze, five atmospheres, quality tiers that adapt to your GPU, and a headless CMS for themes, shaders, scenarios and piece lore.

## Running locally

```sh
npm install
npm run dev          # http://localhost:5173
npm test
npm run build        # type-check + production build in dist/
```

Without Supabase settings the app runs offline: bots, analysis, review, puzzles and lessons all work, and online features stay switched off.

### Connecting Supabase

1. Create a Supabase project. In **Database → Extensions**, enable `pg_cron`.
2. Run the files in `supabase/migrations/` in order in the SQL editor.
3. **Authentication → Providers → Google:** add the client ID and secret from a Google Cloud OAuth client. The secret stays in Supabase; it never goes in this repo or the browser.
4. **Authentication → URL configuration:** set the Site URL to your deployed origin and add it plus `http://localhost:5173` to the redirect URLs. In Google Cloud, add `https://<project-ref>.supabase.co/auth/v1/callback` as an authorized redirect URI.
5. Deploy the edge function: `supabase functions deploy verify-game`.
6. Copy `.env.example` to `.env.local` and fill in the project URL and publishable key.
7. To let an account publish CMS changes: `update profiles set role = 'admin' where username = '<name>';`

## Architecture

- **Client:** Vite, TypeScript, Preact with signals. The Three.js stage stays mounted across routes; each screen tells it how much room its panels take, and the camera re-centres the board.
- **Engine:** Stockfish 19 lite (WASM) in a Web Worker. With cross-origin isolation (`public/_headers`) it runs multi-threaded.
- **Server:** Supabase. Clients never write games or ratings directly; every action is a `security definer` RPC that checks turn order and keeps the clocks on server time. Moves and results go out over private Realtime broadcast topics. The `verify-game` edge function replays games with chess.js to settle checkmate, draws by rule and illegal moves. `pg_cron` sweeps flagged games, runs tournaments and refreshes the leaderboard.
- **Hosting:** Cloudflare Pages (static).

### Free-tier limits

On Supabase's free plan the practical ceilings are Realtime connections and monthly messages, 500 MB of database, and monthly edge function calls (about one call per decisive game). The project also pauses after a week without activity. Moving past those is a plan upgrade; nothing in the code assumes the free tier.

## Credits and licences

Kilnmate is released under the **GNU GPL v3** (see `LICENSE`) because it ships Stockfish.

- [Stockfish](https://stockfishchess.org), GPL v3, via the [stockfish.js](https://github.com/nmrugg/stockfish.js) WASM build.
- Puzzles from the [Lichess puzzle database](https://database.lichess.org/#puzzles), CC0.
- Opening names from [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings), CC0.
- [chess.js](https://github.com/jhlywa/chess.js) (BSD-2-Clause), [Three.js](https://threejs.org) (MIT), [Preact](https://preactjs.com) (MIT), [Rive runtime](https://rive.app) (MIT), [lottie-web](https://github.com/airbnb/lottie-web) (MIT), [Lucide](https://lucide.dev) icons (ISC).
- Fonts: Oswald, Hanken Grotesk and Fragment Mono, all under the SIL Open Font License.
- The Opera Game (Morphy, Paris 1858) replays on the home screen.
