# GreekLab · Price, page 2: execution plan for Claude Code

> **Temporary file.** This file sits at the repo root of the branch `romain` only so that it reaches the VM. Do not edit, move or delete it unless Romain asks. Romain removes it before anything is merged into `main`.

Read `price-exotics-spec.md` first, in full, then the parts of `price-spec.md` it points to. Start only after `price-10` is committed (or after Romain says so).

**All ground rules of `price-batches.md` section 1 apply unchanged**: branch `romain` only, one commit per batch with the same message format (Done, Checks, Deviations, Flags, Todo keys added), push `origin romain` after each batch, the three test suites pass before every commit, no content written for Romain, no edits to existing modules beyond what this plan allows, honest SKIPs, no em dashes.

Allowed edits to page 1 files in this plan: `price.js` (refactor of price-11), `price-pde.js`, `price-tree.js`, `price-mc.js`, `price-worker.js` (additions only), `price/index.html` (the "Next: Exotics" link only), `greeklab.css` (Price block only), `build_reference.mjs` and `bench.mjs` (additions).

## Order

```
price-11 shared infra + page 2 shell ─┬─> price-14 barrier section ─┐
price-12 barrier engines ─────────────┤                              ├─> price-16 table ─> price-17 checks
price-13 Asian engines + references ──┴─> price-15 Asian section ───┘
```

If time runs short: 12, 13, 11, 14, 15, 16, 17.

## price-11 · Shared infrastructure and page 2 shell

**Build**
- Refactor `price.js`: export the model bar (with an option to hide the product chips), case chips, tier scheduler, worker client, `lineChart` and surface defaults. Page 1 must look and behave exactly as before.
- `price/exotics.html` with the four sections, every placeholder (`data-todo`), every `data-mount`, breadcrumb, TOC, and the navigation links between page 1 and page 2.
- `assets/js/price-exotics.js` wiring the bar and empty mounts.

**Done when**
- Page 1 unchanged (compare its screenshots with `docs/screenshots/price-01/` if a headless browser is available; otherwise check sections 03 and 05 by hand: same controls, same charts, no console error).
- `/price/exotics.html` loads with no console error; the link check of `tests/bs.test.mjs` passes.
- The three suites pass.

## price-12 · Barrier engines

**Build**
- Barriers in `price-pde.js` (continuous with ln H and ln K on nodes, discrete with monitoring at time levels, smoothing of the barrier cell, knock-in by parity), `price-tree.js` (continuous and discrete, Boyle-Lau `alignN`), `price-mc.js` (`mcBarrier` plain and bridge, `bgkPrice`).
- The **Barriers** test group.
- `build_reference.mjs`: discrete barrier references with their Monte Carlo cross-check.

**Done when**
- The Barriers group passes; the reference script exits 0.
- Barrier timings of `price-exotics-spec.md` 8 printed in the commit message.
- The three suites pass.

## price-13 · Asian engines and references

**Build**
- In `price-mc.js`: `mcAsian` (arithmetic and geometric, antithetic, geometric control), `geometricAsianDiscrete`, `turnbullWakeman`, `distinctAverages`.
- The **Asians** test group.
- `build_reference.mjs`: arithmetic Asian reference, Turnbull-Wakeman error surface, distinct averages.

**Done when**
- The Asians group passes; `_gen/price/exotics-reference.json` holds every reference of the spec, section 6.
- Asian timings printed in the commit message.
- The three suites pass.

## price-14 · Barrier section

**Build**: section 02 with its controls and the five panels of `price-exotics-spec.md` 5.3, and the worker jobs they need.

**Done when**
- Every panel works for both barrier types and both monitoring modes, no console error.
- The barrier zigzag shows the aligned points clearly below the non-aligned curve; the bridge removes the Monte Carlo bias; the reverse gamma spike is visible near H.
- The three suites pass.

## price-15 · Asian section

**Build**: section 03 with its controls and the four panels of 5.4.

**Done when**
- The control variate shows a variance reduction of at least 20 times at the reference case in the efficiency table; the Turnbull-Wakeman surface and the distinct averages chart load from the references; no console error.
- The three suites pass.

## price-16 · What works where

**Build**
- Budget calibration in `bench.mjs` (parameters of each method for about 50 ms at the reference case), stored as a constant table in `price-exotics.js`.
- Section 01: the table, its worker job, colors, n.a. and "breaks" cells, click to scroll to the demonstrating panel, the legend line with the thresholds.

**Done when**
- Every applicable cell is finite at every case chip; n.a. and "breaks" cells are styled as specified; the table recomputes on release of the bar's sliders in < 3 s.
- The calibration table is printed in the commit message.
- The three suites pass.

## price-17 · Final checks

Same as `price-10`, for page 2: suites and `tests/barrier-mc.mjs`, `bench.mjs` with every target of both specs, screenshots of page 2 at 1440px in `docs/screenshots/price-02/`, every page of the site loads without a console error, README *Structure* updated with the new files (status of Price unchanged), the list of remaining `data-todo` keys of page 2, no em dash and no leftover `console.log`. The four temporary spec files stay where they are.
