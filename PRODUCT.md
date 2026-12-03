# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Vite + TypeScript + Preact (signals) shell over a persistent Three.js / WebGL2 stage with custom GLSL shaders, Rive (`@rive-app/canvas`) and Lottie (`lottie-web`) motion, Stockfish 19 (WASM, in a Web Worker) for bots, analysis and review, and Supabase (Postgres, Realtime broadcast, Google sign-in, an edge function) for online play. Hosted as a static site on Cloudflare Pages.

## Users

Chess players of every level who want a place to play, train and review that feels like a crafted object rather than a dashboard, and people who come for the 3D atmosphere and stay for the chess.

## Product Purpose

Kilnmate is an online chess platform played on a 3D ceramic board in rain and kiln-fire atmospheres. It covers the core loop of a modern chess site: rated online games with Glicko-2 ratings, bots from 400 to 3000, Game Review with accuracy and move classifications, an analysis board, rated puzzles, Puzzle Rush and a daily puzzle, guided lessons, arena and swiss tournaments, spectating, profiles, friends and leaderboards.

## Positioning

A chess site with a sense of place. The board is never a flat diagram on a white page; every screen sits around the same living 3D stage, and the visual world changes with the time of day. Engine work runs on the player's own device, so review and analysis are free and unlimited.

## Operating Context

Modern desktop and mobile browsers with WebGL2. Cross-origin isolation (COOP/COEP) enables the multi-threaded Stockfish build; other browsers fall back to the single-threaded build. Must hold 60 fps on integrated laptop GPUs (Intel HD 620 class) at the Medium quality tier.

## Capabilities and Constraints

- Full chess rules via chess.js; clocks with increment, premoves, auto-queen, takebacks vs bots, hints, PGN/FEN import and export, opening names.
- Online play: matchmaking with a widening rating window, challenge links, rematches, draw and takeback offers, chat with quick phrases and mute, abort, timeout claims, reconnection. Clocks and results are decided by the server; an edge function replays games to settle rule-based endings and illegal moves.
- Ratings: Glicko-2 per category (bullet, blitz, rapid, daily, puzzles), provisional until RD < 110, with rating history.
- Tournaments: hourly arenas (streak fire, double points) and a nightly swiss, created and paired by pg_cron.
- Content: themes, shader presets, scenarios and piece lore live in a headless CMS (local JSON server in development, `cms_entries` in Supabase when hosted; admins publish). Lessons are validated JSON. Puzzles come from the Lichess CC0 puzzle database.
- Free-tier ceilings: Supabase free plan (Realtime connections and messages, 500 MB database, edge function invocations). Scaling is a plan upgrade, not a rewrite.

## Evidence on Hand

Working app in `/home/tanim/visual_chess`, Supabase migrations validated against a local Postgres, unit tests for Glicko-2 (client and SQL parity), review classification, accuracy and clocks.

## Product Principles

1. **Board legibility first**: lighting, shaders and post-effects serve piece readability; atmosphere never hides a move.
2. **The board is the home screen**: every screen arranges panels around the live stage instead of replacing it.
3. **Fair by construction**: the server owns clocks and results; clients can't write games or ratings directly.
4. **Free to think**: engine analysis runs on the player's device, so review is never rationed.
5. **Calm until it matters**: motion and warm amber are reserved for live game state.
