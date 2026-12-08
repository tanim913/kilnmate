---
name: Kilnmate
description: Online 3D chess platform on a full-bleed WebGL stage, pairing wet obsidian rain-caustics with switchable Kiln & Charred Cedar ceramics via a live Headless CMS.
colors:
  amber-transit: "#f09c38"
  amber-ink: "#0d121d"
  cobalt-key-light: "#7ea8f8"
  kiln-ember: "#d45d31"
  kiln-celadon: "#a9c5b4"
  kiln-key-warm: "#ffb978"
  charred-cedar: "#1a1715"
  check-crimson: "#e25343"
  cobalt-obsidian: "#0c1324"
  surface-rail: "rgba(11, 17, 32, 0.86)"
  surface-elevated: "#111a2e"
  surface-drawer: "rgba(12, 18, 34, 0.96)"
  hairline-mist: "rgba(203, 214, 230, 0.16)"
  silver-ivory: "#cbd6e6"
  slate-mist: "#98abc4"
  light-slate-tile: "#354b6e"
  dark-slate-tile: "#121a2d"
  porcelain-ivory: "#bcc7d5"
  porcelain-glaze: "#d9e1eb"
  basalt-charcoal: "#1b1f27"
typography:
  display:
    fontFamily: "Oswald, sans-serif"
    fontSize: "clamp(2rem, 3.6vw, 3.35rem)"
    fontWeight: 700
    lineHeight: 0.92
    letterSpacing: "-0.025em"
  headline:
    fontFamily: "Oswald, sans-serif"
    fontSize: "1.35rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "0.01em"
  title:
    fontFamily: "Hanken Grotesk, system-ui, -apple-system, sans-serif"
    fontSize: "0.88rem"
    fontWeight: 600
    lineHeight: 1.45
    letterSpacing: "0em"
  body:
    fontFamily: "Hanken Grotesk, system-ui, -apple-system, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.45
    letterSpacing: "0em"
  label:
    fontFamily: "Hanken Grotesk, system-ui, -apple-system, sans-serif"
    fontSize: "0.8rem"
    fontWeight: 600
    lineHeight: 1.45
    letterSpacing: "0.06em"
  mono:
    fontFamily: "Fragment Mono, monospace"
    fontSize: "0.82rem"
    fontWeight: 400
    lineHeight: 1.45
    letterSpacing: "0em"
    fontFeature: "\"tnum\" 1"
rounded:
  sm: "4px"
  md: "6px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "28px"
components:
  button-cms-trigger:
    backgroundColor: "rgba(255, 255, 255, 0.04)"
    textColor: "{colors.slate-mist}"
    rounded: "{rounded.sm}"
    padding: "6px 14px"
  button-cms-trigger-hover:
    backgroundColor: "rgba(255, 255, 255, 0.09)"
    textColor: "{colors.silver-ivory}"
  button-primary:
    backgroundColor: "{colors.porcelain-glaze}"
    textColor: "{colors.amber-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "7px 12px"
  button-utility:
    backgroundColor: "transparent"
    textColor: "{colors.slate-mist}"
    rounded: "{rounded.sm}"
    padding: "5px 10px"
  button-utility-active:
    backgroundColor: "rgba(203, 214, 230, 0.13)"
    textColor: "{colors.silver-ivory}"
  pill-status:
    backgroundColor: "{colors.surface-rail}"
    textColor: "{colors.silver-ivory}"
    rounded: "{rounded.pill}"
    padding: "6px 14px"
  rail-bottom:
    backgroundColor: "{colors.surface-rail}"
    textColor: "{colors.silver-ivory}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
  card-cms-item:
    backgroundColor: "rgba(255, 255, 255, 0.03)"
    textColor: "{colors.silver-ivory}"
    rounded: "{rounded.sm}"
    padding: "10px 12px"
  input-cms:
    backgroundColor: "rgba(0, 0, 0, 0.28)"
    textColor: "{colors.silver-ivory}"
    rounded: "{rounded.sm}"
    padding: "7px 9px"
  drawer-cms:
    backgroundColor: "{colors.surface-drawer}"
    textColor: "{colors.silver-ivory}"
    rounded: "{rounded.md}"
    width: "410px"
---

# Design System: Kilnmate

## Overview

**Creative North Star: "The Wet Obsidian & Kiln Sanctuary"**

Kilnmate frames a full-bleed 3D WebGL stage (`100vw × 100vh`) where custom GLSL shaders turn the board and surrounding table into reactive nocturnal slate or kiln-fired ceramic. Its primary world, **Blue-Hour Caustics Nocturne**, bathes brushed obsidian tiles and glazed porcelain pieces in cobalt raindrop ripples, directional key light, and localized amber transit reflections. Through the live Headless CMS (`KilnCmsClient`), the same stage morphs smoothly into **Kiln Celadon & Charred Cedar** and three sibling atmospheres (`Dawn`, `Storm`, `Clear`), keeping every HUD surface razor-slim around the perimeter so the 3D match never surrenders center stage. The same stage persists behind every screen of the platform (lobby, play, review, analysis, puzzles, lessons, tournaments, profiles): screens change the panels around the board, never the board's world.

HUD chrome rejects frosted glassmorphism (`backdrop-filter` is absent by design) and generic SaaS card stacks in favor of dense, high-alpha dark slate rails framed by crisp `1px` mist hairlines. Condensed architectural uppercase typography anchors spatial orientation, tabular monospace tracks algebraic move history and GLSL shader uniforms, and Rive (`Main State Machine` rated/casual toggle) plus Lottie (`TurnBeacon` loop and `CaptureBurst` shockwave) reserve continuous motion strictly for live game telemetry.

**Key Characteristics:**
- Edge-to-edge Three.js WebGL stage (`ACESFilmicToneMapping`, on-demand `PCFShadowMap` sized by quality tier, `FogExp2` horizon) occupying 100% of the viewport with perimeter-pinned HUD rails.
- Dual-world GLSL material system: concentric rain-caustic water ripples and falling mist droplets (`uShaderMode = 0.0`) smoothly interpolating (`dt * 4.5`) into shou-sugi-ban cedar grain, thermal shimmer, and rising embers (`uShaderMode = 1.0`).
- Porcelain and stoneware chess pieces augmented via `onBeforeCompile` with Voronoi ceramic glaze crazing (`cracklePattern`, baked once into a texture by `bakeCrackleTexture`), Fresnel rim separation (`uFresnelPower`) and form shading on pale glaze (`uFormStrength`).
- Self-hosted variable and monospace typography (`Oswald`, `Hanken Grotesk`, `Fragment Mono`) paired with live-rebound CSS custom properties (`--bg-ground`, `--accent`) and opaque-leaning slate chrome.

## Colors

A nocturnal cobalt-obsidian palette anchored by restrained warm amber signals, paired with a switchable terracotta-and-celadon kiln world authored in the Headless CMS.

### Primary
- **Amber Transit** (`amber-transit`): Warm signal amber driving active square selection, legal-move rings, camera active pills, slider thumbs, focus outlines, and the `CMS Studio` trigger.
- **Amber Ink** (`amber-ink`): Deep nocturnal charcoal ink paired exclusively with filled Amber Transit surfaces (`#f09c38` backgrounds and text selection) to preserve high contrast.
- **Cobalt Key Light** (`cobalt-key-light`): Cool blue-hour directional and Fresnel rim light (`uKeyLightColor`), separating dark basalt pieces from dark tiles and tinting rain-ripple specular crests.

### Secondary
- **Kiln Ember** (`kiln-ember`): Terracotta-orange accent replacing `--accent` when the user switches to **Kiln Celadon & Charred Cedar** (`kiln-celadon`), warming legal-move glows and HUD highlights.
- **Kiln Celadon** (`kiln-celadon`): Glazed jade-celadon finish applied to White ceramic pieces in the Kiln world, contrasting against matte charcoal stoneware (`#2b2826`).
- **Kiln Key Warm** (`kiln-key-warm`): Warm raking kiln key light illuminating fluted porcelain rims and concentric thermal caustics around the active square.
- **Charred Cedar** (`charred-cedar`): Shou-sugi-ban charred wood ground (`tableBase`) for the Kiln world, textured procedurally in the table fragment shader.

### Tertiary
- **Check Crimson** (`check-crimson`): High-urgency crimson applied to `.turn-status-pill.is-check` borders and echoed in the WebGL radial check pulse on both the king's square and underlying table caustics.

### Neutral
- **Cobalt Obsidian** (`cobalt-obsidian`): Deep blue-hour base ground (`--bg-ground`) backing `html, body`, `THREE.Scene.background`, and exponential distance fog.
- **Surface Rail** (`surface-rail`): High-alpha dark slate (`86%` opacity) grounding the top pills, lore whisper, and anchored bottom rail without blur filters.
- **Surface Elevated** (`surface-elevated`): Solid nocturnal panel surface for modal overlays such as the pawn promotion dialog.
- **Surface Drawer** (`surface-drawer`): Near-opaque (`96%` opacity) slide-over ground for `Headless CMS Studio`, ensuring high legibility for sliders and JSON schema blocks over live shaders.
- **Hairline Mist** (`hairline-mist`): Translucent silver-slate `1px` border (`16%` opacity) separating HUD containers, rail dividers, and CMS cards.
- **Silver Ivory** (`silver-ivory`): Primary UI text, display title, algebraic notation, and active CMS titles.
- **Slate Mist** (`slate-mist`): Muted cool slate for inactive buttons, form labels, API status lines, and piece lore descriptions.
- **Light & Dark Slate Tiles** (`light-slate-tile`, `dark-slate-tile`): Brushed wet-slate checkerboard surfaces shaded procedurally with mitered bevel seams in `BOARD_TILE_FRAGMENT`.
- **Piece glazes** (`src/app/pieceSets.ts`, Settings → Pieces, and the atmosphere menu): `Atmosphere` (each world's own pair), `Porcelain & Basalt`, `Ivory & Walnut`, `Celadon & Iron`, `Bone & Oxblood`, `Amber & Smoke`. Pale glazes stay at or below `#c2ccd8` luminance. `pieceColors` lifts a pale glaze (or deepens it) until it stands 1.6:1 clear of the light squares, and deepens a dark glaze against a light-ish dark square, so every pair reads on every board; the swatches show the adjusted colours.
- **Piece sculpts** (`src/webgl/pieceGeometry.ts`): `Classic` turned Staunton, `Faceted` (the same profiles cut in 12 flat facets), and `Modern` (plain forms). Every sculpt keeps the identifying cues: pawn ball, rook battlements, horse head, queen coronet, king cross, and the bishop's mitre cut, a thin slit entering high on one side and running steeply to the middle, shaded dark through vertex colours so the bishop never reads as a pawn, even from above. The knight is a true horse head in every sculpt: an arched Staunton profile (ear, forehead, long face, open throat, full chest) whose sides are pillowed and taper toward the muzzle, a raised mane crest along the neck, and a jaw, eyes and nostrils set into the surface; Modern cuts the same head in broad chamfered planes with a fin mane.
- **Porcelain Ivory & Basalt Charcoal** (`porcelain-ivory`, `basalt-charcoal`): Default Blue-Hour piece finishes enhanced with dark or light Voronoi glaze veining and Fresnel rim highlights. Porcelain is a cool, slightly greyed ivory rather than paper white, so the key light can still model it.

### Clean Studio
- **Clean Studio** (`clean-studio`, `shaderMode: clean`): the plain board for players who want readability over atmosphere: warm stone `#b9b09d` and charcoal `#454950` squares (stone, not paper white, so white pieces stand clear of their squares instead of glaring with them), porcelain `#f2f1ed` and near-black `#17191d` pieces, a neutral `#2a2d32` table with a soft pool of light, neutral graphite panels (`html[data-world="clean"]`), no grain, rain, embers or crackle, and even white light. White pieces get a dark silhouette contour (`uInkEdge`) so they keep their outline on pale squares.

### Named Rules
- **Porcelain Glaze** (`porcelain-glaze`, `--porcelain`): The fill of the one primary action per panel (Play, Start game, Next puzzle). It is the white pieces' glaze carried into the interface, so the strongest button belongs to the same material as the board instead of competing with it.

**The Perimeter Amber Rule.** Warm amber (`--accent`) is reserved strictly for live state: the side to move, selection and legal-move telemetry, the current nav section's underline, the chosen tile or bot, and focus rings. It is never a button fill. Calls to action are porcelain, passive chrome and board surfaces stay cool obsidian or charred cedar, and so every amber signal reads as "this is happening now".

**The Dual-World Material Rule.** Switching CMS themes (`Blue Hour`, `Dawn`, `Storm`, `Clear`, `Kiln`, `Clean`) updates `--bg-ground` and `--accent` on `:root` simultaneously with 3D lighting, fog, and GLSL shader uniforms, keeping 2D controls and 3D materials locked to one atmosphere.

## Typography

**Display Font:** `Oswald` (self-hosted WOFF2, weights `500–700`, fallback `sans-serif`)
**Body Font:** `Hanken Grotesk` (self-hosted WOFF2, weights `400–700`, fallback `system-ui, -apple-system, sans-serif`)
**Label/Mono Font:** `Fragment Mono` (self-hosted WOFF2, weight `400`, fallback `monospace`)

**Character:** Condensed architectural `Oswald` gives the stage title and drawer headers vertical monumentality without consuming horizontal board width, while clean neo-grotesque `Hanken Grotesk` keeps dense rail controls legible at `12px–14px` and `Fragment Mono` aligns move numbers, coordinates, and live uniform readouts in tabular columns.

### Hierarchy
- **Display** (`700`, `clamp(2rem, 3.6vw, 3.35rem)`, `0.92` line-height, `-0.025em` tracking, uppercase): Top-left `KILNMATE` wordmark with ambient legibility shadow; also ledger page titles and the result-modal headline.
- **Headline** (`600`, `1.25rem–1.35rem`, `1.2` line-height, `0.01em–0.02em` tracking, uppercase `Oswald`): `Headless CMS Studio` drawer heading and `Promote Pawn` modal title.
- **Title** (`600`, `0.88rem`, `1.45` line-height): CMS collection item titles (themes, shader presets, curated scenarios, piece monographs).
- **Body** (`400`, `14px` base / `0.78rem–0.82rem` compact UI, `1.45` line-height): UI controls, theme chips, descriptions, and transient piece lore whispers.
- **Label** (`600`, `0.8rem`, `1.45` line-height, `0.06em` tracking, uppercase `Hanken Grotesk`): CMS collection group headings (`.cms-group-heading`) and utility button labels.
- **Mono** (`400`, `0.72rem–0.82rem`, `tabular-nums`, `Fragment Mono`): Bottom-rail algebraic move pairs (`1. e4 c5`), AI depth (`Lv.2`), CMS tags (`A00`, `amp 1.00`), uniform slider readouts, and REST endpoint reference blocks; also rendered onto `64×64` canvas textures for the 3D board's `a–h` and `1–8` coordinates.

### Named Rules
**The Tabular Telemetry Rule.** Every numeric readout that mutates during play or shader editing—move pairs, AI depth badges, and GLSL slider values—must render in `Fragment Mono` with `font-variant-numeric: tabular-nums` so numbers never jitter horizontally.

## Layout

The viewport is a locked, non-scrolling `100vw × 100vh` stage. The Three.js canvas sits at `z-index: 1` and persists across routes; HTML panels float along the margins. Each route tells the stage (`useStage`) how much width to leave on the left or right, and the camera's view offset re-centres the board in the remaining space.

- **Top Chrome (`--chrome-h: 84px`):** `.brand-cluster` (left) groups the `KILNMATE` wordmark, `.atmosphere-pill` and `.turn-status-pill` (shown only on board routes). `.chrome-right` holds the primary nav (`Play / Puzzles / Learn / Watch / Compete`, `.util-btn` with `aria-current`) and the user chip (avatar, username, blitz rating, menu).
- **Bottom Rail (`--rail-h: 76px`):** atmosphere chips, a flexible centre strip that each route fills (opening name, lesson hint, featured game caption), the settings icon and, for admins only (and in local dev), the `CMS Studio` trigger.
- **Right Dock (`--dock-w: 368px`, inset `--edge: 16px`):** the working surface for Home (lobby: time-control grid, rated/casual, play online, bots, challenge link, train and compete lists) and every board screen (game, analysis, review, puzzles, lessons). `.dock-body` scrolls; `.dock-foot` pins the primary action (`.is-cta`) or the live counts so they can never scroll away.
- **Player Cards:** `.player-card.is-top` / `.is-bottom` pinned to the left edge at the chrome and rail lines: avatar, name, rating, captured material, and the clock (`.clock.is-running`, `.is-low` under 20 s). The card to move gains an `--accent-line` border.
- **Camera Cluster:** sits just left of the dock under the chrome: view presets (`Player / Studio / Top / Low / Flat`), flip, and the view lock. The default is **Player** (straight behind your side, high enough that no piece hides another), locked; the lock can be released from the cluster or Settings.
- **Eval Bar (`18px`):** left edge between the player cards on analysis and review.
- **Ledger Panel (`--ledger-w: min(820px, 60vw)`):** left-anchored reading surface for non-board screens (lessons index, leaderboard, profile, archive, tournaments, watch list, settings). The stage keeps rendering on the right in attract mode, non-interactive.
- **Result Modal:** the only centred surface besides pawn promotion: headline, both players, score, rating deltas, and actions (review, rematch or back to tournament, new game).
- **Lore Whisper:** bottom-left above the rail; appears when a piece is inspected.
- **CMS Drawer (`z-index: 25`):** right slide-over above the rail, `min(410px, 100vw - 32px)`.
- **Mobile (`max-width: 920px`):** the chrome grows to `108px`: the wordmark and the account button share the first row, and the five sections split the second row evenly (`38px` tall touch targets). The rail hides, the dock becomes a bottom sheet at `--sheet-h: 42vh`, and the ledger goes full width. The stage is told about the header and the sheet; `ChessScene.fitToStage` pulls the camera back along its view line and offsets the view vertically until the whole board, frame included, sits between them. Wide screens skip the fit and keep their composed framing.
- **Legal pages (`/privacy`, `/terms`):** static reading pages outside the app shell (`public/legal.css`), `68ch` column on Cobalt Obsidian with the Oswald wordmark underlined in Amber Transit.

### Named Rules
**The Center-Cleared Stage Rule.** Interactive 2D overlays never sit over the board during normal play: the dock, ledger and player cards reserve their width and the camera re-centres the board in what is left. Only pawn promotion and the result modal claim the center.

## Elevation & Depth

Depth in the 2D HUD relies on **tonal surface stepping paired with `1px` mist hairlines and soft ambient drop shadows**—never `backdrop-filter` blur or hard offset shadows. Meanwhile, depth in the 3D WebGL stage relies on directional `PCFShadowMap` shadows (`2048²` on High, `1024²` on Medium and Low, redrawn only while pieces move) caught on an invisible `ShadowMaterial` (`opacity: 0.42`) plane atop GLSL tiles, exponential fog (`FogExp2`, density `0.022`), Voronoi/Fresnel rim lighting, and form shading on pale pieces.

### Shadow Vocabulary
- **Title Legibility Halo** (`text-shadow: 0 2px 16px rgba(0, 0, 0, 0.55)`): Soft atmospheric contrast behind the `KILNMATE` wordmark over bright caustic glints.
- **Rail Float** (`box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45)`): Separates the anchored bottom telemetry rail from animated table caustics below it.
- **Drawer Overlay** (`box-shadow: -8px 18px 48px rgba(0, 0, 0, 0.62)`): Anchors the `Headless CMS Studio` panel over the right side of the 3D scene.
- **Modal Elevation** (`box-shadow: 0 20px 50px rgba(0, 0, 0, 0.65)`): Grounds the `Promote Pawn` dialog over its `rgba(7, 11, 20, 0.65)` backdrop scrim.

### Named Rules
**The Clear Board Rule.** Rain mist and kiln embers (`atmosphericMotes`) belong to the table, never the board: a mote whose line of sight from the camera lands on the board or its trays fades out, so nothing drifts across the pieces in any view.

**The Readable Glaze Rule.** White pieces are never lit flat. On pale glaze, fill light (sky hemisphere, back fill, rim) falls to about a third on the side facing away from the key light, and the foot darkens toward the board (`uFormStrength = 1`), so every silhouette reads in every atmosphere. Pale piece colours stay at or below `#c2ccd8`; brighter bases push the lit side into the tone curve's shoulder and erase the shape.

**The No-Glassmorphism Rule.** HUD rails and drawers use high-alpha tinted slate (`rgba(11, 17, 32, 0.86)` and `rgba(12, 18, 34, 0.96)`) and `1px` `rgba(203, 214, 230, 0.16)` borders instead of `backdrop-filter: blur()`, preserving crisp WebGL shader caustics and zero compositing haze.

## Shapes

The system contrasts **architectural, tight-radius rectangular containers** against **full-pill telemetry readouts**:
- **Compact Controls & Cards (`4px` / `--radius-sm`):** Buttons, theme chips, mode toggles, Rive switch frame, CMS cards, inputs, and code blocks use crisp `4px` corners that echo the mitered bevel seams of the `0.985`-scale board tiles.
- **Structural Containers (`6px` / `--radius-md`):** Top control groups, `.lore-whisper`, `.bottom-rail`, `.promotion-panel`, and `.cms-drawer` step up subtly to `6px` for cohesive framing without softening into rounded cards.
- **Live Telemetry Pills (`999px` / `--radius-pill`):** Only `.atmosphere-pill` and `.turn-status-pill` adopt full-pill geometry (`50%` inner turn swatch, circular `18px` Lottie beacon), visually separating passive/reactive match status from clickable rectangular controls.

## Components

Every interactive component shares a hairline `1px` border grammar, `140ms–150ms` color/background transitions, and a `2px solid var(--accent)` (`outline-offset: 2px`) `:focus-visible` ring.

### Buttons
- **Shape:** Compact architectural rectangle (`4px` radius, `--radius-sm`).
- **Primary Action (`.btn-primary`):** Solid `--porcelain` (`#d9e1eb`) fill and border, `--accent-ink` label set in `Oswald` 500 uppercase, `0.86rem`, `0.06em` tracking: the heading voice at button size. Hover lifts to `--porcelain-hover` (`#edf1f6`), press settles to `#c4cfdc`. One per panel.
- **CMS Studio Trigger (`.cms-trigger-btn`):** Shown only to admins and in local dev; players never see the content editor. Quiet hairline: `1px solid var(--surface-border)`, `rgba(255, 255, 255, 0.04)` fill, `--ink-secondary` label (`0.82rem`, weight `600`), `6px 14px` padding; hover brightens to `rgba(255, 255, 255, 0.09)` with `--ink-primary`.
- **Primary CMS Action (`.cms-primary-btn`):** Solid porcelain `#d9e1eb` background and border, `--accent-ink` text (`0.8rem`, weight `600`), `7px 12px` padding.
- **Secondary CMS Action (`.cms-secondary-btn`):** `rgba(255, 255, 255, 0.05)` fill, `1px solid var(--surface-border)`, `--ink-primary` text, `7px 12px` padding.
- **Camera & Utility Controls (`.util-btn`, `.icon-btn`):** Transparent default with `--ink-secondary` text (`0.8rem`, `5px 10px` padding; `30px × 28px` for Lucide SVG icon buttons); brightens to `rgba(255, 255, 255, 0.06)` on hover. `.is-active` (including the current primary-nav section) takes a slate wash `rgba(203, 214, 230, 0.13)`, `--ink-primary` weight `600` and a `2px` amber underline (`inset 0 -2px 0 var(--accent)`).

### Chips
- **Atmosphere Theme Chips (`.theme-chip`):** `5px 9px` padding, `4px` radius, transparent at rest with `--ink-secondary`; `.is-active` shifts text to `--accent` (`600`) over `rgba(240, 156, 56, 0.12)`.
- **Segmented Control (`.seg` / `.seg-btn`):** grouped inside a `1px solid var(--surface-border)` `4px`-radius track (`Rated | Casual`, colour choice, puzzle modes); the active segment uses `rgba(255, 255, 255, 0.12)` with `--ink-primary`.
- **Time-Control Tiles (`.tc-btn`):** `Fragment Mono` label (`3+2`) over a small category word (`blitz`); the selected tile takes `--accent-wash` and an `--accent-line` border.
- **Move-Class Badges (`.class-badge`):** small round glyphs for review classes (brilliant, great, best, inaccuracy, mistake, blunder…). Their colours are the only non-theme hues on the HUD, alongside `--win` / `--loss` / `--draw` result colours.

### Cards / Containers
- **Corner Style:** `4px` radius for CMS item cards (`.cms-item-btn`); `6px` radius for `.bottom-rail`, `.cms-drawer`, `.lore-whisper`, and `.promotion-panel`.
- **Background:** `rgba(255, 255, 255, 0.03)` for collection cards (`rgba(240, 156, 56, 0.1)` when `.is-active`), `--surface-rail` for floating HUD bars, `--surface-elevated` for dialogs, and `rgba(12, 18, 34, 0.96)` for the CMS drawer.
- **Shadow Strategy:** Flat on internal CMS cards; soft ambient elevation shadows exclusively on floating HUD containers (`Rail Float`, `Drawer Overlay`, `Modal Elevation`).
- **Border:** `1px solid var(--surface-border)` (`1px solid var(--accent)` on `.is-active` CMS items and `.promotion-panel`).
- **Internal Padding:** `10px 12px` inside CMS cards; `16px 18px 20px` inside the CMS drawer body.

### Tournaments
- **Host form (`.t-form`):** three `.format-card` radios (Arena, Swiss, Round robin), each with a one-line rule and who it suits. The selected card gets a `--ink-primary` border, not amber. Below them, in order: the clock grid (`.tc-grid`), `.seg` choices for length, start and visibility, `.switch` toggles, and a closed `<details>` holding description and entry limits. A sticky `.t-submit` bar repeats the whole event in one line, including the estimated length.
- **Event page:**
  - `.t-status` is a recessed well holding the countdown, the arena clock or the round pips. It gets an amber border and label only while the event is live (Perimeter Amber).
  - `.t-announcement` shows the host's pinned note in a hairline amber frame with an amber megaphone.
  - `.host-tools` is the host's dashed-border panel.
  - `.pairing-row` lists the current round, with live games in amber.
- **Result chips (`.result-chip`):** `20px` squares in `--win` / `--loss` / `--draw` reading `1` / `0` / `½`, with a darker bottom inset when the player had Black. Each chip links to the game.

### Inputs / Fields
- **Text & Textarea (`.cms-input`, `.cms-textarea`):** `rgba(0, 0, 0, 0.28)` recessed well, `1px solid var(--surface-border)`, `4px` radius, `7px 9px` padding, `0.82rem` `--ink-primary` text.
- **Range Sliders (`.cms-range`):** Full-width native range styled with `accent-color: var(--accent)`, paired with a two-column `.cms-field-label` header displaying the uniform name (`--ink-secondary`) and live `Fragment Mono` value (`--ink-primary`).
- **Focus:** `2px solid var(--accent)` outline with `2px` offset across all inputs and buttons.

### Navigation
- **Primary Nav (`.primary-nav`):** five top-level sections as `.util-btn` links; the active one fills with `--accent` and carries `aria-current="page"`.
- **Dock Tabs (`.dock-tabs`):** `Moves / Info` on bot games, `Moves / Chat / Info` online; the same `2px` bottom-indicator grammar as the CMS tabs.
- **Camera Cluster (`.camera-cluster`):** compact capsules for view presets (`Studio`, `Top`, `Flat`, `Low`), flip and lock.
- **CMS Collection Tabs (`.cms-tabs`):** 4-column equal grid (`Themes`, `GLSL Shaders`, `Scenarios`, `Lore & API`) with `10px 6px` padding and a `2px solid transparent` bottom indicator that turns `--accent` over `rgba(240, 156, 56, 0.07)` when `.is-active`.

### Motion & 3D Telemetry Widgets
- **Rive State Machine Switch (`.rive-mode-wrap`):** Self-hosted `@rive-app/canvas` (`52px × 28px` CSS box over `104×56` canvas, `4px` radius, `1px solid var(--surface-border)`), bound bidirectionally to `Main State Machine` boolean inputs to toggle rated / casual in the lobby, beside a plain segmented control that works without it. Loaded lazily after first paint (`data-ready="false"` hides it until then).
- **Lottie Telemetry Badges (`LottieMotionLayer`):** SVG-rendered `TurnBeacon` (`18px × 18px` dashed amber loop accelerating from `0.95×` idle to `1.65×` AI thinking and `2.2×` check) inside `.atmosphere-pill`, plus a `48px × 48px` `CaptureBurst` one-shot shockwave anchored on the right edge of `.turn-status-pill` on captures, checks, and checkmate.
- **Piece & Camera Motion (`ChessScene`):** Captured/moved pieces travel along a `sin(t * π) * 0.65` cubic-eased parabolic arc (`dt * 3.8`), selected pieces float at `+0.16` Y with subtle `4.0 rad/s` breathing, tile shader states (`uSelected`, `uLegalMove`, `uCaptureTarget`, `uLastMove`, `uInCheck`, `uHover`) lerp at `dt * 12`, and camera presets interpolate at `dt * 5.0` until manual orbit interrupts.

## Do's and Don'ts

### Do:
- **Do** keep the 3D WebGL board full-bleed (`100vw × 100vh`) and confine persistent controls to the top chrome, the bottom rail, the right dock and the left ledger; tell the stage how much width a panel takes so the board re-centres.
- **Do** resolve theme colors (`--bg-ground`, `--accent`) and shader uniforms (`uTableBase`, `uAccentColor`, `uKeyLightColor`, `uCrackleIntensity`, `uRoughness`) through the Headless CMS schema rather than hardcoding parallel visual states.
- **Do** use `Fragment Mono` with `tabular-nums` for algebraic move pairs, clocks, ratings and rating deltas, engine evaluations, and shader parameter readouts, and `Oswald` uppercase (`-0.025em` to `0.02em`) for stage and dialog headings.
- **Do** preserve high-alpha dark slate surfaces (`rgba(11, 17, 32, 0.86)` and `rgba(12, 18, 34, 0.96)`) with `1px` `rgba(203, 214, 230, 0.16)` hairlines for crisp contrast over animated GLSL caustics.
- **Do** maintain piece-vs-tile luminance separation via directional key lights, back-rim `SpotLight`, and Voronoi/Fresnel ceramic shader rims (`uFresnelPower`).
- **Do** check a new atmosphere's white pieces for shape, not just brightness: keep the pale glaze at or below `#c2ccd8` and form shading on, and compare the lit and shaded sides of a rook before shipping the theme.
- **Do** fill the single primary action per panel with porcelain and set its label in `Oswald` capitals; let amber mark what is live, not what is clickable.

### Don't:
- **Don't** introduce `backdrop-filter: blur()`, glassmorphism panels, or bright opaque sidebars that wash out the wet obsidian rain caustics or charred cedar grain.
- **Don't** apply continuous bounce or idle motion to interactive buttons, cards, or typography; reserve continuous animation for GLSL shaders, piece parabolic arcs, Lottie telemetry (`TurnBeacon`, `CaptureBurst`), and the Rive mode switch.
- **Don't** spread warm amber (`--accent`) across passive borders, body copy, or inactive backgrounds where it competes with active square selection and capture reticles.
- **Don't** ship external CDN font links, icon-font glyphs, or hard neobrutalist offset shadows on any HUD surface.
