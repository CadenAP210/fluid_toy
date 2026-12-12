# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Portfolio viewers: college admissions readers, internship and job recruiters, and other engineers who open the link from Caden's GitHub or résumé, mostly on a laptop or desktop. They give it a few minutes to judge whether the work is real, interesting and well made.

## Product Purpose
Ink on water: a marbling tray on a real incompressible fluid solver. Visitors drop ink and pull it with a stylus or comb, the way paper marblers do, then open the solver's workings: switch between conjugate gradient, SOR and Jacobi, and view speed, swirl and pressure instead of ink. Success is a visitor who makes a marbled pattern within a minute and then notices the solver panel and what it says about the numerics.

## Positioning
Plain JavaScript, no libraries: a MAC-grid Navier–Stokes solver with a MIC(0)-preconditioned conjugate gradient pressure solve, vorticity confinement and buoyancy, with measured experiments in the README.

## Operating Context
Opened from the GitHub repo (and from GitHub Pages if Caden enables it) next to the README. Desktop browsers with mouse and keyboard first; touch should still work.

## Capabilities and Constraints
- Tools: Stylus, Comb, Drop, Ink brush, Heat, Wall, Erase wall, each with a key; per-tool size, comb tines and spacing.
- Four inks (1–4), scenes (Marbling tray, Wind tunnel, Warm plume, Still water), bath thickness and swirl boost, views (ink, speed, swirl, pressure), pressure solver and iteration cap with live iterations, residual and step time.
- Static site, no build step; `npm test` must keep passing.

## Brand Commitments
Author: Caden Pitcher (CadenAP210). Copy is plain and honest; no hype, no invented claims.

Standing preference (chosen 2026-12-12): the category standard, executed with full craft. Quality bar: Observable / Distill and Chrome DevTools. Conventional treatment across all of Caden's project front ends ("Conventional for all"), each tuned to its own subject; no themed visual worlds.

## Evidence on Hand
README results and figures in results/, including the honest limiter finding. Real measured numbers only.

## Product Principles
- The tray is the hero; the inks supply the colour.
- The solver is inspectable, not hidden.
- Every tool reachable from the keyboard, with keys shown.

## Accessibility & Inclusion
Keyboard reachable controls with visible focus, readable contrast, respect prefers-reduced-motion. No formal standard set.
