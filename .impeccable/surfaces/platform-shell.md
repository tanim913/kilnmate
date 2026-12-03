---
version: 1
slug: "platform-shell"
primary_target: "src/app/App.tsx"
related_targets: ["src/views/*", "src/styles/*"]
---

# Surface Brief — Visual Chess platform shell

- **Mode:** Experience on board screens (Play, Review, Analysis, Puzzles, Learn, Watch); Operate on ledger pages (Profile, Leaderboard, Tournaments, Settings).
- **Visual authority:** the established world in DESIGN.md (Blue-Hour Caustics Nocturne + Kiln & Charred Cedar). This is an extension, not a redesign.

## Brief (confirmed 2026-12-04)
1. **Job:** players arrive to play rated or casual chess online, vs bots or friends, then review, train (puzzles, lessons) and compete (tournaments). Success means you're seated at a game within two clicks of landing.
2. **Topology:** one persistent full-bleed 3D stage; every surface docks to the perimeter.
   - **Home:** the board is the hero, slowly orbiting with a featured game. A right-hand **lobby dock** holds Play, time-control grid, Bots, Friend, Puzzles, Learn and Tournaments.
   - **Game:** player cards with clocks are anchored at the board edge (opponent top-left, you bottom-left; the eval bar on the left edge in analysis). The right-hand dock holds tabs for Moves, Chat and Info, plus the action row.
   - **Ledger pages:** a near-opaque slate panel enters from the left, covering about 60% of the width. The stage stays visible on the right, throttled to a lower frame rate.
3. **Keep:** the Perimeter Amber, No-Glassmorphism, Center-Cleared Stage and Tabular Telemetry rules; the 4px/6px/pill shape grammar; Oswald display, Hanken UI and Fragment Mono numerals.
4. **States:** engine loading, signed out, searching for an opponent (with a cancel), reconnecting, opponent disconnected, empty archive or lists, low time (under 20 s), game over (result modal with the rating change).
5. **Responsive (under 920px):** docks become a bottom sheet, the ledger goes full-screen, and player cards collapse into a compact clock bar.
6. **Anti-goals:** card-grid SaaS dashboards; a flat chess.com clone look; blur; amber on passive chrome.
