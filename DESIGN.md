---
name: ESPYRO Ground Viewer
description: Sunlight-readable ESPYRO Ground Control Workspace (Light) built with Tailwind CSS v4 for fixed-wing UAV real-time monitoring, payload dropping simulation, and .tlog replay.
colors:
  canvas: "#f5f7fa"
  surface: "#ffffff"
  surface-muted: "#edf2f7"
  surface-hover: "#e2eaf2"
  hangar: "#0a1e33"
  marine: "#16497b"
  marine-hover: "#1d5c9a"
  signal: "#f2c900"
  mist: "#b9cde0"
  border: "#d8e2ec"
  border-strong: "#b9cde0"
  ink: "#0a1e33"
  ink-muted: "#4b6077"
  ink-subtle: "#64798f"
  ok: "#15803d"
  ok-bg: "#dcfce7"
  ok-border: "#86efac"
  warn: "#92400e"
  warn-bg: "#fef3c7"
  warn-border: "#fcd34d"
  danger: "#b91c1c"
  danger-bg: "#fee2e2"
  danger-border: "#fca5a5"
  info: "#16497b"
  info-bg: "#e0eefb"
  info-border: "#93c5fd"
  wind-vector: "#0284c7"
typography:
  display:
    fontFamily: "Sora, Inter, Segoe UI, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: "-0.02em"
  body:
    fontFamily: "Inter, Segoe UI, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.4
    letterSpacing: "0em"
  label:
    fontFamily: "Sora, Inter, Segoe UI, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "0.06em"
  mono:
    fontFamily: "IBM Plex Mono, Cascadia Mono, Consolas, ui-monospace, monospace"
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "0em"
rounded:
  field: "8px"
  card: "12px"
  floating: "14px"
  pill: "9999px"
spacing:
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "12px"
components:
  button-primary:
    backgroundColor: "{colors.marine}"
    textColor: "#ffffff"
    rounded: "{rounded.pill}"
    padding: "6px 12px"
  button-primary-hover:
    backgroundColor: "{colors.marine-hover}"
  button-secondary:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.hangar}"
    borderColor: "{colors.border}"
    rounded: "{rounded.pill}"
    padding: "6px 12px"
  seg-active:
    backgroundColor: "{colors.hangar}"
    textColor: "#ffffff"
    rounded: "{rounded.pill}"
  input-field:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.hangar}"
    borderColor: "{colors.border}"
    rounded: "{rounded.field}"
    padding: "6px 8px"
  metric-card:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.hangar}"
    borderColor: "{colors.border}"
    rounded: "{rounded.card}"
    padding: "6px 10px"
---

# Design System: ESPYRO Ground Viewer

## Overview

**Creative North Star: "ESPYRO Ground Control Workspace (Light)"**

ESPYRO Ground Viewer is an **Operate-mode** engineering workstation aligned visually with **ESPYRO Base** so the two applications can merge seamlessly later. It combines the ESPYRO Base light palette, rounded pill controls, and `Sora` / `Inter` / `IBM Plex Mono` typography with the compact, unobstructed 3-region layout required for real-time UAV telemetry monitoring (Mission Planner-style) and `.tlog` evaluation.

**Key Characteristics:**
- Tailwind CSS v4 (`@tailwindcss/vite`) with centralized `@theme` tokens in `viewer/style.css`.
- Sunlight-readable light surfaces (`#f5f7fa` canvas, `#ffffff` docked rails and topbar) with **Hangar `#0a1e33`**, **Marine `#16497b`**, **Signal `#f2c900`**, and **Mist `#b9cde0`**.
- Dark inner PFD/Live Cam stage (`bg-hangar`) so the artificial horizon and live camera feed remain high contrast.
- Zero-blur solid surfaces (`backdrop-filter` is never used over the 60–144 FPS WebGL canvas).
- Offline-ready self-hosted typography (**Sora** + **Inter** + **IBM Plex Mono** with `tabular-nums`) stored in `viewer/public/fonts/`.

## Colors

Defined as Tailwind CSS v4 `@theme` variables in `viewer/style.css`:

### Brand & Surface
- **Canvas** (`--color-canvas`: `#f5f7fa`): App background, metric cells, and secondary button fill.
- **Surface** (`--color-surface`: `#ffffff`): Top app bar, docked side rails, inputs, legend, attribution, and floating HUD card.
- **Surface Muted / Hover** (`#edf2f7` / `#e2eaf2`): Segmented pill tracks, muted badges, and hover states.
- **Hangar** (`--color-hangar`: `#0a1e33`): Primary ink, active segmented pills, compass aircraft silhouette, and PFD/Live Cam stage background.
- **Marine** (`--color-marine`: `#16497b`, hover `#1d5c9a`): Primary CTA (`Set Target Drop`), active rail/toggle accents, focus rings, caret, and throttle bar normal fill.
- **Signal** (`--color-signal`: `#f2c900`): Brand star accent, text selection tint, and full-perimeter `RELEASE!` alert highlight (paired with `#0a1e33` ink — never used as text on white).
- **Mist / Border** (`#b9cde0` / `#d8e2ec`): Hairline dividers, control borders, scrollbars, and hover borders.

### Semantic State Roles (≥ 4.5:1 Contrast on Light Surfaces)
- **Nominal Green** (`#15803d` on `#dcfce7`, border `#86efac`): `CONNECTED`, `RELEASED!`, and success feedback.
- **Info Marine** (`#16497b` on `#e0eefb`, border `#93c5fd`): `FINAL ARMED` and active icon/scale toggles.
- **Advisory Amber** (`#92400e` on `#fef3c7`, border `#fcd34d`): `RECONNECTING`, `NOT READY` / `GATES BLOCKED`, and `Sim Impact Miss`.
- **Hazard / Armed Red** (`#b91c1c` on `#fee2e2`, border `#fca5a5`): `ARMED` flight warning, camera stop button (`btn-danger-outline`), and validation errors.
- **Wind Vector** (`#0284c7`): Wind-from arrow on the light SVG compass dial.

### Named Rules
**The Contrast & Telemetry Rule.** Never use `#f2c900` as text on white/light surfaces; use it as a fill/accent paired with `#0a1e33` ink. Keep 3D viewport legend swatches aligned with the actual WebGL marker colors (`#2f81f7`, `#38bdf8`, `#eceef2` with Mist ring, `#d29922`, `#e5534b`).

## Typography

**Display & Headings:** Sora (`viewer/public/fonts/sora-*.woff2`, variable `500–700`).
**Body & UI:** Inter (`viewer/public/fonts/inter-*.woff2`, variable `400–700`).
**Telemetry & Coordinates:** IBM Plex Mono (`viewer/public/fonts/ibm-plex-mono-{400,600,700}-*.woff2`).

### Named Rules
**The Tabular Lock Rule.** Every numeric telemetry readout, countdown, PWM value, coordinate field, and GCS console line must use `font-variant-numeric: tabular-nums`.

## Layout

The application locks to `100vw × 100vh` (`overflow: hidden` on desktop) as a persistent 3-region workbench:
- **Top App Bar (`48px` fixed height on desktop)**: Navy borderless brand mark (`viewer/public/logo-espyro-navy.svg` + `ESPYRO Ground Viewer` + `#f2c900` star + payload metadata), pill segmented groups for Camera (`Follow`/`Chase`/`Target`/`Top`) and Map Layer (`Satelit`/`OSM`/`Grid`), `Skala 1:1` / `Focus UAV` buttons, and right status cluster (`FPS`, `WP`, `CONNECTED` pill, rail collapse toggles).
- **Main Grid (`1fr` vertical)**: `grid-template-columns: 308px minmax(0, 1fr) 316px`, collapsing cleanly to `0px` when either rail is toggled off.
- **Responsive Breakpoint (`<= 1120px`)**: Topbar wraps cleanly and the 3-column grid stacks vertically (`minmax(280px, 1fr)` 3D viewport above scrollable panels).

## Components & CSS Architecture

- **Tailwind v4 + Stateful Component Classes**: Structural layout and static surfaces use Tailwind utilities in `viewer/index.html`. Dynamic classes toggled by `viewer/src/main.js` and `viewer/src/hud.js` (`.workbench`, `.seg-btn`, `.btn`, `.btn-danger-outline`, `.status-chip`, `.chip-*`, `.state-pill`, `.pill-*`, `.target-feedback`, `.hud-cam-status`, `.log-item`, `.log-release`, `.hud-float-host`) live in `@layer components` inside `viewer/style.css` without conflicting utility color classes on those HTML elements.
- **Unlayered `.hidden`**: `.hidden { display: none !important; }` stays unlayered so JS `classList.toggle("hidden", ...)` always overrides Tailwind `flex`/`grid`/`block` utilities.
- **Root Custom Properties**: `--accent` (`#16497b`) and `--warn` (`#b45309`) remain on `:root` because `main.js` assigns `hud.throttleBar.style.background` inline.
- **Original White Brand Asset Preserved**: `assets/logo-espyro-putih.svg` remains untouched for backend/test compatibility; the light topbar serves `viewer/public/logo-espyro-navy.svg`.

## Do's and Don'ts

### Do:
- **Do** keep all routine numeric DOM telemetry updates throttled (`~12 Hz`) and diff-checked so the WebGL loop runs unimpeded at `60–144 FPS`.
- **Do** keep `Sora`, `Inter`, and `IBM Plex Mono` self-hosted in `viewer/public/fonts/` so the viewer operates 100% offline in the field.
- **Do** write complete Tailwind class strings (never dynamically concatenate partial class names) when updating `main.js` or `hud.js`.
- **Do** respect `prefers-reduced-motion`.

### Don't:
- **Don't** add `backdrop-filter: blur`, glowing neon dots, gradient text, eyebrow labels over headings, section numbers, or single-side accent borders.
- **Don't** modify `assets/logo-espyro-putih.svg` (asserted by `tests/verify_stage3_e2e.py`).
- **Don't** overwrite focused or user-edited `#tgt-lat` / `#tgt-lon` inputs when periodic WebSocket `metadata` frames arrive.
