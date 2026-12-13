---
name: Precision Radiometry & Signal Telemetry
colors:
  surface: '#0f131c'
  surface-dim: '#0f131c'
  surface-bright: '#353942'
  surface-container-lowest: '#0a0e16'
  surface-container-low: '#181c24'
  surface-container: '#1c2028'
  surface-container-high: '#262a33'
  surface-container-highest: '#31353e'
  on-surface: '#dfe2ee'
  on-surface-variant: '#c3c6d7'
  inverse-surface: '#dfe2ee'
  inverse-on-surface: '#2c3039'
  outline: '#8d90a0'
  outline-variant: '#434655'
  surface-tint: '#b4c5ff'
  primary: '#b4c5ff'
  on-primary: '#002a78'
  primary-container: '#2563eb'
  on-primary-container: '#eeefff'
  inverse-primary: '#0053db'
  secondary: '#4edea3'
  on-secondary: '#003824'
  secondary-container: '#00a572'
  on-secondary-container: '#00311f'
  tertiary: '#ffb2b7'
  on-tertiary: '#67001b'
  tertiary-container: '#d22348'
  on-tertiary-container: '#ffecec'
  error: '#ffb4ab'
  on-error: '#690005'
  error-container: '#93000a'
  on-error-container: '#ffdad6'
  primary-fixed: '#dbe1ff'
  primary-fixed-dim: '#b4c5ff'
  on-primary-fixed: '#00174b'
  on-primary-fixed-variant: '#003ea8'
  secondary-fixed: '#6ffbbe'
  secondary-fixed-dim: '#4edea3'
  on-secondary-fixed: '#002113'
  on-secondary-fixed-variant: '#005236'
  tertiary-fixed: '#ffdadb'
  tertiary-fixed-dim: '#ffb2b7'
  on-tertiary-fixed: '#40000d'
  on-tertiary-fixed-variant: '#92002a'
  background: '#0f131c'
  on-background: '#dfe2ee'
  surface-variant: '#31353e'
typography:
  display-lg:
    fontFamily: Space Grotesk
    fontSize: 48px
    fontWeight: '600'
    lineHeight: 56px
    letterSpacing: -0.03em
  display-lg-mobile:
    fontFamily: Space Grotesk
    fontSize: 32px
    fontWeight: '600'
    lineHeight: 40px
    letterSpacing: -0.02em
  headline-lg:
    fontFamily: Space Grotesk
    fontSize: 32px
    fontWeight: '500'
    lineHeight: 40px
    letterSpacing: -0.02em
  headline-lg-mobile:
    fontFamily: Space Grotesk
    fontSize: 24px
    fontWeight: '500'
    lineHeight: 32px
    letterSpacing: -0.01em
  headline-md:
    fontFamily: Space Grotesk
    fontSize: 24px
    fontWeight: '500'
    lineHeight: 32px
    letterSpacing: -0.01em
  headline-sm:
    fontFamily: Space Grotesk
    fontSize: 18px
    fontWeight: '500'
    lineHeight: 26px
    letterSpacing: 0em
  body-lg:
    fontFamily: Geist
    fontSize: 16px
    fontWeight: '400'
    lineHeight: 24px
    letterSpacing: -0.01em
  body-md:
    fontFamily: Geist
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
    letterSpacing: 0em
  body-sm:
    fontFamily: Geist
    fontSize: 12px
    fontWeight: '400'
    lineHeight: 16px
    letterSpacing: 0.01em
  label-lg:
    fontFamily: JetBrains Mono
    fontSize: 14px
    fontWeight: '500'
    lineHeight: 18px
    letterSpacing: 0.02em
  label-md:
    fontFamily: JetBrains Mono
    fontSize: 12px
    fontWeight: '400'
    lineHeight: 16px
    letterSpacing: 0.04em
  label-sm:
    fontFamily: JetBrains Mono
    fontSize: 10px
    fontWeight: '500'
    lineHeight: 14px
    letterSpacing: 0.06em
rounded:
  sm: 0.125rem
  DEFAULT: 0.25rem
  md: 0.375rem
  lg: 0.5rem
  xl: 0.75rem
  full: 9999px
spacing:
  gutter: 1rem
  gutter-desktop: 1.5rem
  margin: 1rem
  margin-desktop: 2rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 1rem
  space-lg: 1.5rem
  space-xl: 2.5rem
---

## Brand & Style

This design system establishes an ultra-clean, minimalist scientific instrument aesthetic designed for research scientists, RF field engineers, and lab directors analyzing Line-of-Sight (LOS) and Non-Line-of-Sight (NLOS) optical and radio signal dynamics. 

### Visual Archetype & Principles
- **Architectural Rigor:** Interface structures draw directly from high-precision laboratory test benches and optical breadboards. Layouts align strictly to an immutable baseline and column matrix.
- **Instrumental Restraint:** Visual elements exist purely to convey state or telemetry. All decorative badges, excessive gradients, heavy glows, and soft diffuse blurs are eliminated.
- **Signal-to-Noise Ratio:** Information density is controlled through structural spacing and typographic contrast rather than layered ornamentation. Content hierarchy remains immediate, stark, and quiet until dynamic real-time data commands attention.

## Colors

The palette operates in a controlled dark-mode laboratory spectrum. It prioritizes dark-slate backgrounds that minimize eye fatigue during extended signal observation, punctuated only by precision status and telemetry indicators.

### Background Foundations
- **Base Canvas (`#0B0F17`):** The primary view substrate, representing the deep obsidian field of passive measurement.
- **Surface Elevation 1 (`#111827`):** Structural panels, sidebars, dock fixtures, and persistent telemetry tracks.
- **Surface Elevation 2 (`#1E293B`):** Interactive data cards, modal dialogues, input shells, and isolated table rows.

### Signal State Accents
Functional color is applied in micro-doses—strictly limited to single-pixel borders, pin-head indicators, and active line vectors:
- **LOS Confirmation (Emerald Green `#10B981`):** Clear Line-of-Sight transmission path. Signifies low attenuation, coherent phase, and optimal optical link.
- **NLOS Disruption (Muted Rose/Coral `#F43F5E`):** Non-Line-of-Sight or multipath reflection. Signifies diffraction, structural occlusion, or phase interference.
- **Active Telemetry & Sweeps (Electric Blue `#2563EB`):** Real-time sampling rates, frequency sweep sweeps, carrier waves, and interactive controls.
- **Structural Boundaries (`#334155` at 40–70% opacity):** Hairline precision borders providing planar separation without visual weight.

## Typography

Typography functions as a quantitative readout device. It relies on a three-tier typographic engine:

1. **Headlines (`Space Grotesk`):** Imparts clean, technical modernism for top-level operational modes, test scenarios, and instrumentation view titles.
2. **Body & Prose (`Geist`):** Delivers clean neutral legibility for observation logs, variable explanations, and apparatus documentation.
3. **Data Values & Telemetry (`JetBrains Mono`):** Standardizes all tabular numerical data, coordinates, attenuation dB levels, timestamps, and status labels. Monospacing ensures values line up across vertical refresh cycles without optical jitter.

## Layout & Spacing

The layout is structured around an architectural fixed-gutter multi-column grid:
- **Desktop (>= 1280px):** 12-column layout with 24px (`1.5rem`) gutters and 32px (`2rem`) edge margins. Dedicated docked inspector rails flank the central signal visualizer canvas.
- **Tablet (768px – 1279px):** 8-column layout with 16px (`1rem`) gutters. Telemetry panels reflow into vertically stacked drawers below the primary waveform or link matrix.
- **Mobile (< 768px):** 4-column layout with 16px margins. Complex matrix displays collapse to singular metric reads with linear temporal charts.

### Spacing Philosophy
Negative space is structural, not decorative. Strict metric multiples of 4px govern internal component padding, while macro distances (`space-lg` to `space-xl`) delineate isolated instrumentation bays. Elements must not collide or bleed together; visual separation is achieved through consistent voids.

## Elevation & Depth

Visual hierarchy is communicated via strictly planar tonal shifts and architectural hairline borders. Diffuse drop shadows, blur washes, and layered card blooms are forbidden.

### Depth Stratification
- **Plane 0 (Canvas):** Pure `#0B0F17`. The root viewport.
- **Plane 1 (Structural Bay):** `#111827` enclosed by a 1px border of `#1E293B`. Houses fixed apparatus controllers, timeline sequences, and status trees.
- **Plane 2 (Focus Module):** `#1E293B` enclosed by a 1px border of `#334155`. Dynamic readouts, spectral monitors, and active interaction targets.
- **Plane 3 (System Overlays & Tooltips):** `#0B0F17` framed by a 1px hairline of `#475569`. Utilizes a hard 1px solid offset or pure dark separation to preserve absolute boundary clarity.

## Shapes

The design system employs a restrained `Soft (1)` corner radius geometry. All panels, cells, and standard buttons utilize a compact 4px (`0.25rem`) border radius, transitioning to 8px (`0.5rem`) for major diagnostic windows and floating monitors. 

Pill shapes and circular controls are restricted entirely to spherical metric readouts and microscopic status indicators (such as 6px carrier locks). Crisp, near-orthogonal corners reflect precision-milled aluminum chassis and hardware lab racks.

## Components

### Buttons & Interactive Triggers
- **Primary Action (Run Sweep / Acquire):** Background of `#2563EB`, text in solid white, 4px border-radius. No box-shadow or ambient glow. Hover transitions to `#1D4ED8` instantaneously (under 100ms linear).
- **Secondary Action (Calibrate / Zero):** Transparent background, 1px solid border of `#334155`, text in `#94A3B8`. Hover states tint background to `#1E293B` and text to `#F8FAFC`.
- **Destructive / Abort:** Border and typography in `#F43F5E`, transparent background, shifting to a 10% `#F43F5E` fill upon interaction.

### Telemetry Status Chips
- Height is constrained to 20px with 6px horizontal padding.
- Typographic style is locked to `label-sm` (`JetBrains Mono`, all-caps).
- Backgrounds are dark and desaturated (e.g., `#10B981` at 10% opacity for LOS; `#F43F5E` at 10% opacity for NLOS).
- The leading edge houses an un-blurred 4px solid status dot representing link integrity.

### Input Fields & Parameter Steppers
- Shells feature a `#0B0F17` background embedded into `#111827` or `#1E293B` panels.
- Hairline perimeter border in `#334155`. Focus shifts border to `#2563EB` with zero glow.
- Numeric inputs pair numeric readouts directly with aligned monospaced physical engineering units (e.g., `GHz`, `dBm`, `ns`).

### Laboratory Data Cards
- Pure `#111827` or `#1E293B` background with a mandatory 1px `#334155` border.
- Cards feature an integrated header band containing a technical coordinate/identifier (e.g., `RX-04 // AZ: 142.8°`) using `label-sm` before rendering internal waveform or scatter data.
- Devoid of external dropshadows.

### Checkboxes & Toggle Switches
- Checkboxes: 14x14px squares with a 2px radius and 1px border. Checked state uses solid `#2563EB` with an ultra-fine white tick.
- Toggles: 28x14px rectangular tracks with 2px corner radius. Toggle thumbs are rigid 10x10px square blocks that step horizontally without elastic bounce.

### Specialized RF Lab Components
- **Scatter/Path Loss Plots:** Pure dark backdrops with a 10% opacity crosshair grid. Signal lines rendered at precisely 1px width with anti-aliasing. LOS rays draw in solid `#10B981`; NLOS reflection paths draw in dashed `#F43F5E`.
- **Link State Indicator:** Micro tabular element displaying instantaneous state: `LOS (OPTICAL LOCK)` or `NLOS (REFLECTED PATH)`.