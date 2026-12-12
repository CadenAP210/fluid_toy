---
name: Ink on water
description: A clean dark fluid workbench where the inks supply the colour.
colors:
  bg: "#0d1117"
  panel: "#151b23"
  raised: "#1c232d"
  line: "#262e39"
  line-strong: "#353f4c"
  text: "#e6edf3"
  muted: "#8b96a3"
  faint: "#808b99"
  water-teal: "#3bb8a8"
  water-teal-strong: "#55cfbf"
  teal-ink: "#02231f"
  teal-selected-ground: "#18322f"
  focus-blue: "#6ca4f8"
typography:
  title:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, sans-serif"
    fontSize: "17px"
    fontWeight: 600
    letterSpacing: "-0.01em"
  body:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.45
  pane-heading:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, sans-serif"
    fontSize: "13px"
    fontWeight: 600
  tile-label:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, sans-serif"
    fontSize: "12px"
    fontWeight: 500
rounded:
  control: "6px"
  key: "3px"
spacing:
  pane-x: "16px"
  pane-y: "14px"
  tile-gap: "6px"
components:
  button-primary:
    backgroundColor: "{colors.water-teal}"
    textColor: "{colors.teal-ink}"
    rounded: "{rounded.control}"
    padding: "9px 18px"
  button-primary-running:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.text}"
  button-quiet:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
    padding: "6px 12px"
  tool-row:
    backgroundColor: "transparent"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
    padding: "7px 10px"
  tool-row-selected:
    backgroundColor: "{colors.teal-selected-ground}"
    textColor: "{colors.text}"
---

# Design System: Ink on water

## Overview
**Creative North Star: "The Instrument Bench"**

A three-column workbench around one tray. The tool rail sits left, the 16:9 tray centre is the largest thing on the page, and the inspector on the right holds scenes, the view switch, the bath settings and the pressure solver with its live numbers. The tray's light paper ground and the inks are the only real colour. The craft bar is Chrome DevTools and Observable. The earlier paper-marbler's-studio look (Alegreya serif, paper tones) was replaced by this category standard, shared with Caden's other project pages.

**Key Characteristics:**
- Colour belongs to the inks; the UI is neutral.
- Teal marks the selected tool and scene, an echo of water.
- The solver is inspectable: iterations, divergence left and step time update live.

## Colors
Neutral blue-greys with one teal selection colour.

### Primary
- **Water Teal** (#3bb8a8): the selected tool and scene, the Play button when paused, sliders and the active view.

### Neutral
- **Stage Black** (#0d1117), **Panel** (#151b23), **Raised** (#1c232d): ground, rail and inspector, buttons.
- **Hairline** (#262e39), **Strong Hairline** (#353f4c): dividers and control borders.
- **Text** (#e6edf3), **Muted** (#8b96a3), **Faint** (#808b99).

### Named Rules
**The Inks Own the Colour Rule.** No UI surface uses a saturated colour except teal for selection and blue for focus; ink pots show their ink as a 16px well.

## Typography
**UI font:** the system stack throughout, tabular figures for slider values and solver readouts.

### Hierarchy
- **Title** (600, 17px): the project name.
- **Body** (400, 14px, 1.45): controls, scenes, tools.
- **Pane heading** (600, 13px).
- **Hint** (400, 12px, Faint) under the bath and view controls.
- **Readout** (600, 15px, tabular) for solver numbers.

## Layout
Top bar, then a 200px rail, the fluid stage and a 320px inspector (170 / 280 under 1200px). The tray keeps 16:9 and grows to whichever of width or height runs out first. Under 1000px it stacks: tray, rail, inspector.

## Elevation & Depth
Flat, tonal layering only. The selected ink pot gets a 2px gap ring in Text.

## Shapes
6px radius on controls, 3px on key caps, round ink wells, 2px on the tray border.

## Components
- **Tool row:** name left, key cap right; selected: teal-tinted ground and hairline, key cap in teal.
- **Ink pot:** a 16px well of the ink and its name; selected: raised ground and ring.
- **Show segmented control:** Ink, Speed, Swirl, Pressure; V cycles it.
- **Solver readouts:** three label/value pairs under the solver select.

## Do's and Don'ts
### Do:
- **Do** keep the tray the largest surface at 16:9.
- **Do** show each tool's keyboard key.
- **Do** keep solver numbers in tabular figures with units.

### Don't:
- **Don't** give UI chrome saturated colour; the inks need the contrast.
- **Don't** wrap panes in cards or shadows.
