# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Vite + TypeScript + Three.js (WebGL2 & custom GLSL shaders) + Rive (`@rive-app/canvas`) + Lottie (`lottie-web`) + local Headless CMS REST/JSON API

## Users

Players and creative-coding / interactive-web enthusiasts looking for a playable, tactile 3D chess match paired with experimental WebGL visuals and generative graphics.

## Product Purpose

Deliver a complete, playable 3D chess experience (solo vs. built-in AI and local 2-player) built with Three.js, WebGL, and custom GLSL shaders, enriched with Rive and Lottie motion integrations and powered by a local Headless CMS architecture for themes, shader presets, curated chess scenarios, and piece lore.

## Positioning

Unites genuine legal-move chess gameplay and AI play with real-time GLSL generative shaders, interactive 3D camera/board craft, Rive/Lottie state-driven animations, and a live local Headless CMS content API inside one self-contained web application.

## Operating Context

Modern desktop and responsive web browsers with WebGL2 support, served locally via Vite alongside a local Headless CMS API for reading and authoring content collections.

## Capabilities and Constraints

- Full chess ruleset: legal-move validation, castling, en passant, pawn promotion, check, checkmate, stalemate, move history, undo/reset, vs. AI opponent, and local 2-player pass-and-play.
- Three.js / WebGL 3D board, sculpted geometry, interactive raycast selection, smooth camera orbit/view presets, and custom GLSL vertex/fragment shaders for generative board/atmosphere graphics.
- Rive and Lottie runtime integrations driving interactive HUD badges, turn/check/victory state animations, and animated visual feedback.
- Local Headless CMS architecture: typed schemas, JSON/REST content endpoints, and collection management for shader presets, board/material themes, curated chess scenarios/openings, and piece lore.
- Self-contained local execution: no external SaaS CMS credentials or pre-existing assets required.

## Evidence on Hand

Greenfield project in `/home/tanim/visual_chess`. Initial Headless CMS collections, shader presets, curated scenarios, and bundled Rive/Lottie motion assets are authored as part of the build.

## Product Principles

1. **Board legibility first**: 3D lighting, GLSL shaders, and post-effects must enhance spatial clarity and piece readability rather than obscure moves.
2. **Real integrations, no stubs**: Three.js/WebGL, custom GLSL shaders, Rive, Lottie, and the Headless CMS API each serve active, inspectable roles in the runtime.
3. **CMS-driven variability**: Themes, shader uniforms/presets, scenarios, and piece lore resolve dynamically through the Headless CMS schema and API.
4. **Immediate playability**: The interactive 3D board leads from the first viewport, responsive to direct piece manipulation and camera control.
