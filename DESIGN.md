---
name: ESPYRO Ground Viewer
description: High-density matte carbon-graphite aerospace ground control workbench for fixed-wing UAV payload dropping simulation.
colors:
  primary: "#2f81f7"
  primary-hover: "#4c95ff"
  canvas-bg: "#111316"
  surface-rail: "#16181c"
  surface-panel: "#1c1f24"
  surface-input: "#121418"
  surface-hover: "#242830"
  border-subtle: "#272b33"
  border-strong: "#383e4a"
  text-primary: "#eceef2"
  text-secondary: "#98a0ad"
  text-tertiary: "#6b7280"
  status-ok: "#2ea043"
  status-warn: "#d29922"
  status-danger: "#e5534b"
  wind-vector: "#7dd3fc"
typography:
  title:
    fontFamily: "Public Sans, Segoe UI, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "-0.01em"
  body:
    fontFamily: "Public Sans, Segoe UI, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.4
    letterSpacing: "0em"
  label:
    fontFamily: "Public Sans, Segoe UI, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "0.06em"
  mono:
    fontFamily: "JetBrains Mono, Cascadia Mono, Consolas, ui-monospace, monospace"
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "0em"
rounded:
  xs: "4px"
  sm: "5px"
  md: "6px"
spacing:
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "12px"
  xl: "14px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "#ffffff"
    rounded: "{rounded.md}"
    padding: "6px 10px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-secondary:
    backgroundColor: "{colors.surface-panel}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.md}"
    padding: "6px 10px"
  button-secondary-hover:
    backgroundColor: "{colors.surface-hover}"
  input-field:
    backgroundColor: "{colors.surface-input}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.md}"
    padding: "6px 8px"
  metric-card:
    backgroundColor: "{colors.surface-panel}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.md}"
    padding: "7px 9px"
---

# Design System: ESPYRO Ground Viewer

## Overview

**Creative North Star: "Matte Avionics Telemetry Desk"**

ESPYRO Ground Viewer is an **Operate-mode** engineering workstation built for live SITL validation and `.tlog` replay of fixed-wing UAV payload dropping. Operators work across bright satellite maps and live 3D flight trajectories alongside dense numerical telemetry and Mission Planner coordinate workflows. The interface therefore commits to matte carbon-graphite surfaces that recede behind the 3D viewport while reserving saturated color exclusively for primary actions and aviation state semantics.

**Key Characteristics:**
- Unobstructed center 3D WebGL stage flanked by collapsible docked telemetry and mission rails.
- Zero-blur solid surfaces (`backdrop-filter` is never used over the 60–144 FPS WebGL canvas).
- Offline-ready self-hosted typography (**Public Sans** + **JetBrains Mono** with `tabular-nums`) stored in `viewer/public/fonts/`.
- Harmonized 3D scene and HUD palette where cobalt, amber, white-silver, and crimson each carry a single unambiguous telemetry meaning.

## Colors

The palette uses cool carbon-graphite neutrals for structural framing paired with one cobalt action accent and strict aviation state colors.

### Primary
- **Avionics Cobalt** (`colors.primary` / `--accent`): Used solely for the primary `Set Target Drop` action, active focus outlines, active icon toggles, timeline scrubber accent, and the 3D UAV flight trail (`#2f81f7`).
- **Cobalt Bright** (`colors.primary-hover` / `--accent-hover`): Hover state for the primary submit action.

### Neutral
- **Canvas Obsidian** (`colors.canvas-bg` / `--bg-canvas`): Viewport background and grid mode canvas floor (`#111316`).
- **Rail Carbon** (`colors.surface-rail` / `--surface-rail`): Top app bar (`48px`), docked side rails, replay transport bar, and viewport corner overlays.
- **Panel Slate** (`colors.surface-panel` / `--surface-panel`): Metric cells, secondary buttons, segmented active buttons, and console log entries.
- **Field Charcoal** (`colors.surface-input` / `--surface-input`): Coordinate inputs, segmented button wells, and compass dial fill.
- **Hairline Steel** (`colors.border-subtle` / `--border-subtle`) & **Steel Active** (`colors.border-strong` / `--border-strong`): `1px` structural borders dividing docked rails and interactive controls.
- **Telemetry White / Muted Pewter / Slate Ash** (`colors.text-primary`, `colors.text-secondary`, `colors.text-tertiary`): Three-step text hierarchy maintaining ≥ 4.5:1 contrast on dark rails.

### Semantic State Roles
- **Nominal Green** (`colors.status-ok` / `--ok`): `CONNECTED` link status, `RELEASED!` drop state, and positive target submission feedback.
- **Advisory Amber** (`colors.status-warn` / `--warn`): `RECONNECTING`, `NOT READY` / `GATES BLOCKED`, `RELEASE!` console alert highlight, timeline release-event markers, predicted impact ring, and falling payload trajectory.
- **Hazard / Armed Red** (`colors.status-danger` / `--danger`): `ARMED` flight warning, `TARGET DROP` bullseye and miss-distance vector, and validation errors. Never used on routine submit buttons.
- **Vector Cyan** (`colors.wind-vector`): Wind-from vector arrow on both the 2D SVG compass and 3D UAV wind indicator.

### Named Rules
**The Unambiguous Telemetry Rule.** Never introduce decorative neon colors or duplicate state meanings across the 2D HUD and 3D viewport.

## Typography

**Body & UI Font:** Public Sans (`viewer/public/fonts/public-sans-latin*.woff2`), falling back to `"Segoe UI", -apple-system, BlinkMacSystemFont, sans-serif`.
**Data & Coordinate Font:** JetBrains Mono (`viewer/public/fonts/jetbrains-mono-latin*.woff2`), falling back to `"Cascadia Mono", Consolas, ui-monospace, monospace`.

**Character:** Compact, tabular, high-legibility technical sans paired with zero-ambiguity monospaced figures so rapid telemetry updates and 7-decimal coordinates (`-7.6181431`) never jitter horizontally.

### Hierarchy
- **Brand Title** (`600`, `13px`, `-0.01em` tracking): Header identifier (`ESPYRO Ground Viewer`).
- **Section Heading** (`600`, `11px`, uppercase, `0.06em` tracking, secondary color): Docked rail section headers without eyebrows or numeric prefixes.
- **Primary Kinematic Figures** (`600`, `15px`, JetBrains Mono, `tabular-nums`): Airspeed, Groundspeed, Alt AGL, Heading, and Drop Guidance values.
- **Secondary KV Values & Inputs** (`600`, `12px`, JetBrains Mono, `tabular-nums`): Mode, Waypoint, Servo PWM, Lat/Lon fields, and GCS console lines.
- **Field Labels & Captions** (`400`/`500`, `10px–11px`, secondary color): Metric labels, legend items, and attribution.

### Named Rules
**The Tabular Lock Rule.** Every numeric telemetry readout, countdown, PWM value, coordinate field, and timeline timestamp must declare `font-variant-numeric: tabular-nums`.

## Layout

The application locks to `100vw × 100vh` (`overflow: hidden` on desktop) as a persistent 3-region workbench:
- **Top App Bar (`48px` fixed height)**: Brand mark (`28px` borderless SVG emblem `assets/logo-espyro-putih.svg` + title + payload metadata) on the left; Mode (`LIVE`/`REPLAY`), conditional `.tlog` selector, Camera (`Orbit`/`Follow`/`Chase`/`Target`/`Top`), Map Layer (`Satelit`/`OSM`/`Grid`), and `Skala 1:1` / `Focus UAV` actions in the center; `FPS`, `WP` count, `CONNECTED` chip, and Left/Right rail collapse toggles on the right.
- **Main Grid (`1fr` vertical)**: `grid-template-columns: 278px minmax(0, 1fr) 312px`, collapsing cleanly to `0px` when either rail is toggled off.
- **Bottom Replay Transport (`50px`, visible only in `REPLAY`)**: Play/Pause button (`Space` shortcut), full-width timeline scrubber with amber release-event ticks, timestamp readout, and segmented speed selector (`0.25x`–`4x`).
- **Responsive Breakpoint (`<= 1120px`)**: Topbar wraps gracefully and the 3-column grid stacks vertically (`min 280px` 3D viewport above scrollable panels).

## Elevation & Depth

**Flat-By-Default Tonal Layering.** Surfaces do not use drop shadows, colored neon halos, or glassmorphic `backdrop-filter: blur()`. Structural hierarchy comes from discrete surface stepping (`#111316` canvas -> `#16181c` rails -> `#1c1f24` metric cells) separated by `1px` `#272b33` hairlines. In the 3D scene, WebGL shadow maps are disabled in favor of a lightweight ground projection disc and vertical drop stem so rendering sustains `60–144+ FPS`.

## Shapes

- **Subtle Instrument Corners**: Segmented wells, buttons, chips, inputs, and metric cells share a uniform `6px` border radius (`4px` for nested segmented tabs, `5px` for dense console rows).
- **Borderless Brand Emblem**: The white vector ESPYRO emblem sits directly in the topbar at `height: 28px` with no surrounding box, card, or border.
- **Full-Perimeter State Highlighting**: Alert states (such as `RELEASE!` log items) use a complete `1px` perimeter border with a translucent tinted fill (`rgba(210, 153, 34, 0.14)`), never a single left-edge accent stripe.

## Components

### Buttons & Segmented Controls
- **Shape:** `6px` radius (`4px` active inner segment).
- **Primary (`Set Target Drop`):** Solid Avionics Cobalt fill (`#2f81f7`), `#ffffff` label, `6px 10px` padding, `140ms` color transition.
- **Secondary (`Sync Misi`, `Reset Servo`, `Skala 1:1`):** Panel Slate fill (`#1c1f24`), `1px` `#272b33` border, uniform `1.75px`-stroke inline SVG icons.
- **Focus Ring:** Crisp `2px solid #2f81f7` with `1px` offset on `:focus-visible`.

### Inputs & Coordinate Fields
- **Style:** Field Charcoal fill (`#121418`), `#272b33` border (`#383e4a` on hover), `2px` cobalt focus ring, `#2f81f7` caret. Supports decimal dots, Indonesian commas, DMS, and pasted `Lat, Lon` pairs.

### Compass & Timeline Scrubber
- **Live Vector Compass:** `92×92` SVG dial displaying N/E/S/W ticks, rotating aircraft heading silhouette, and cyan wind-from vector arrow.
- **Replay Markers:** Vertical `3px × 10px` amber ticks overlaid along the scrubber track at exact payload release timestamps.

## Do's and Don'ts

### Do:
- **Do** keep all routine numeric DOM telemetry updates throttled (`~12 Hz`) and diff-checked so the WebGL loop runs unimpeded at `60–144 FPS`.
- **Do** render all 3D map tiles with `depthWrite: false, depthTest: false` at `y = 0` and foreground telemetry markers at `renderOrder >= 25`.
- **Do** use self-hosted font assets in `viewer/public/fonts/` so the viewer operates 100% offline in the field.

### Don't:
- **Don't** add `backdrop-filter: blur`, glowing neon dots, gradient text, eyebrow labels over headings, or single-side accent borders.
- **Don't** overwrite focused or user-edited `#tgt-lat` / `#tgt-lon` inputs when periodic WebSocket `metadata` frames arrive.
- **Don't** wrap the ESPYRO SVG brand logo in a bordered box or switch it back to the uncropped raster PNG.
