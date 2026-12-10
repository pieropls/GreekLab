# GreekLab · Price, page 1: execution plan for Claude Code

> **Temporary file.** This file and `price-spec.md` sit at the repo root of the branch `romain` only so that they reach the VM. Do not edit, move or delete them unless Romain asks. Romain removes them before anything is merged into `main`.

Read `price-spec.md` first, in full. This file says in which order to build page 1 and how to know that each batch is done. It is written for unattended runs on a VM: every batch has checks you can run yourself.

---

## 1. Ground rules

1. **Branch**: work only on the branch `romain`. Never commit to `main`, never merge, never rebase `main`.
   At the start of the first session: `git fetch`, then `git checkout romain` if it exists, otherwise `git checkout -b romain origin/main`.
2. **Commits**: at least one commit per batch, when its checks pass. Message format:
   ```
   price-NN: <short summary>

   Done: <what was built, file by file>
   Checks: <the commands run and their result, e.g. "tests/price.test.mjs 214 passed, 0 failed">
   Deviations: <anything that differs from price-spec.md, and why>
   Flags: <questions for Romain, failed tolerances with measured values, needed changes to existing files>
   Todo keys added: <data-todo keys created in this batch, page batches only>
   ```
   The commit message is the batch report: Romain and his assistant follow the progress through `git log` only. No progress or report files in the repo (CLAUDE.md: specs and reports stay outside; the two temporary spec files at the root are the only exception, and you never add to them).
3. **Push**: after each committed batch, `git push origin romain`. Never push any other branch.
4. **Before every commit**, all three suites pass:
   ```sh
   node tests/bs.test.mjs
   node tests/backtest.test.mjs
   node tests/price.test.mjs
   ```
5. **Never write Romain's content** (explanations, formulas shown to the reader, derivations): placeholders only (`price-spec.md`, 6.3).
6. **Never modify** the existing modules listed in `price-spec.md`, section 2.2. If you believe one must change, stop that part, write it under *Flags*, and continue with the rest.
7. **When stuck** on a check after three honest attempts: do not loosen the tolerance and do not special-case the test. Commit what passes (with the failing test marked `SKIP` and printed as such, never silently removed), explain under *Flags*, and move to the next batch if it does not depend on the failing part.
8. **No em dashes** anywhere (code, comments, UI strings, commit messages).

## 2. Order and dependencies

```
price-01 PDE engine ─┐
price-02 tree engine ├─> price-05 surface3d ─> price-06 page shell + 01-03 ─> price-07 04-05 ─> price-08 06-07 ─> price-09 08 ─> price-10 checks
price-03 MC engine  ─┤
price-04 Fourier    ─┘
```

Batches 01 to 04 are pure engines and can be done in any order; 05 needs nothing; 06 needs 01 and 05; 07 needs 02 and 06; 08 needs 03 and 06; 09 needs 03, 04 and 06.

If time runs short, the priority order is: 01, 02, 03, 05, 06, 07, 08, 04, 09, 10. Never skip 10 entirely: at least run the suites, take the screenshots and list the todo keys.

## 3. Batches

### price-01 · PDE engine

**Build**
- `assets/js/price-pde.js` as in `price-spec.md` 5.1: grid with the strike on a node, θ-scheme with boundary vector, Thomas, Rannacher, payoff smoothing, American put (Brennan-Schwartz and projection), exercise boundary, node Greeks, stability diagnostics, cubic interpolation at S, resampling to a display grid.
- `tests/price.test.mjs` created with the test harness (same style as `tests/bs.test.mjs`) and the **PDE** group of `price-spec.md` 8.
- `scripts/price/build_reference.mjs`, American part only (the LR cross-check is added in price-02), and `_gen/price/american-put-reference.json` generated (temporarily without the LR value).

**Done when**
- The PDE test group passes, including order of convergence, stability flags, American bounds and parity.
- `solvePDE(R, {M: 200, N: 100, display: 41×31})` runs in < 15 ms in Node (print the timing in the commit message).
- The three suites pass.

### price-02 · Tree engine

**Build**
- `assets/js/price-tree.js` (5.2): CRR, extended CRR Greeks, Leisen-Reimer (odd N), American put, exercise boundary, nodes, resampling of the cone, `treeConvergence`.
- The **Trees** test group.
- `build_reference.mjs`: add the LR N = 10001 cross-check (exit 1 if PDE and LR differ by more than 2e−4); regenerate the JSON.

**Done when**
- The Trees group passes, the reference script exits 0 and writes both values.
- CRR N = 1000 < 20 ms in Node.
- The three suites pass.

### price-03 · Monte Carlo engine (Black-Scholes)

**Build**
- `assets/js/price-mc.js` (5.3), everything except `mcHeston`: European (call, put, straddle, digital), antithetic with se on pair averages, control variate on the stock, `mcConvergence`, `mcSurface` with common random numbers, `lsm` with two path sets and the scatter output, `mcGreeks` (fd-crn, fd-indep, pathwise, lr).
- The **Monte Carlo** test group, without the Heston tests.

**Done when**
- The group passes, including the se calibration test (200 seeds) and the pathwise digital delta exactly 0.
- `lsm` with 5·10⁴ paths and 50 dates < 3 s; `mcSurface` 15 × 15 at N = 2·10⁴ < 100 ms.
- The three suites pass.

### price-04 · Fourier engine and Heston paths

**Build**
- `assets/js/price-fourier.js` (5.4): complex helpers, `cfBS`, `cfHeston` in both forms, cumulants, `cos`, `cosGrid`, `hestonP1P2`, `impliedVol`, `sigmaEff`.
- `mcHeston` in `price-mc.js` (QE and Euler full truncation).
- The **Fourier** test group and the Heston tests of the Monte Carlo group.
- **Trap preset**: search parameters (long T up to 10 years, high ξ, κ and ρ varied) where the original form deviates from the corrected one by more than 1% of the price at some T; write them, with the price curves of both forms over T, into `_gen/price/heston-reference.json` (with the COS N = 1024 reference grid of 5.5).

**Done when**
- The Fourier group passes, the trap preset exists and its test passes, QE and Euler pass their Monte Carlo checks.
- `cosGrid` Heston 25 × 20 with implied vols < 50 ms.
- The three suites pass.

### price-05 · 3D surface component

**Build**
- `assets/js/surface3d.js` (6.5): pure helpers `project` and `sortQuads` (exported), SVG rendering, drag rotation, reset, value and diverging color modes, NaN cells, overlay lines, axes, hover readout, `update` fast path.
- The **3D helpers** test group.
- A temporary local check page is allowed **outside the repo** (or deleted before commit) to look at the component; nothing like it is committed.

**Done when**
- The 3D helpers group passes.
- Visual check in a headless browser if one is available on the VM (Chromium or Chrome with Playwright or Puppeteer already installed; do not install new tools without saying so under *Flags*): a 41 × 41 BS price surface renders, rotates, shows the readout, and renders in < 30 ms (log `performance.now()`). If no browser is available, write it under *Flags* so Romain checks it by eye.
- The three suites pass.

### price-06 · Page shell, model bar, sections 01 to 03

**Build**
- `price/index.html` (6.1): the full shell with all eight sections, all subsections, every placeholder (`data-todo`) and every `data-mount`, TOC, KaTeX and D3 loading. Links to `basics/index.html#greeks` and `vanillas/long-call.html` where the spec asks for them.
- `assets/js/price.js`: model bar (product chips, case chips, sliders with definitions), section control rows, the tier system (6.4), worker plumbing, the shared surface defaults, the 2D line chart if `charts.js` has nothing reusable.
- `assets/js/price-worker.js` with the protocol of 6.4 (jobs needed so far: American reference off the reference parameters).
- Section 01 figure, section 02 Explore, section 03 complete (status line, price and error surfaces, exercise boundary, gamma slice, convergence chart).
- CSS for the page, the bar, the placeholders and the surfaces, in a `/* Price */` block at the end of `greeklab.css`.

**Done when**
- `python3 -m http.server 8000` from the repo root, then `http://localhost:8000/price/`: no console error; sections 01 to 03 work for the three products and the six case chips.
- Section 03 shows, by hand: explicit unstable above the limit (status "unstable", no crash), Crank-Nicolson gamma oscillations at 1 week with Rannacher off and N = 10, gone with Rannacher on.
- Screenshot of sections 02 and 03 at 1440px in `docs/screenshots/price-01/` if a headless browser is available.
- `tests/bs.test.mjs` link check passes with the new page.
- The three suites pass.

### price-07 · Sections 04 and 05

**Build**
- Section 04: paths under ℙ and ℚ with the μ slider and the constant price label; density of S_T with the shaded area and the ℚ / ℚ^S chip.
- Section 05: the N = 4 tree, price and error surfaces on the cone with the exercise boundary, the zigzag chart with its log |error| chip, the readout line, the q warning.

**Done when**
- Both sections work for every product and case chip, no console error.
- The zigzag is visible for CRR and flat for LR at the reference case.
- The three suites pass.

### price-08 · Sections 06 and 07

**Build**
- Section 06: log N slider, seed, antithetic and control chips, the local Straddle chip, convergence chart with band, variance reduction table, price and error surfaces, the Longstaff-Schwartz panel (worker) with scatter, date slider and boundaries.
- Section 07: error vs h chart and digital delta chart (worker).
- Worker jobs: `lsm`, `mcGreeksSweep`, MC surfaces when tier 2 exceeds its budget.

**Done when**
- The pages stay responsive while tier 3 jobs run (sliders still move); stale results never overwrite newer ones (check by moving a slider during an LSM run).
- The straddle shows antithetic efficiency ≈ 1 or below; the control variate shows a clear gain on the call.
- The three suites pass.

### price-09 · Section 08

**Build**
- Heston controls with the Feller indicator, implied volatility surface with the BS contrast chip, Heston price surface with the difference chip, COS convergence charts, the trap chart with its preset chip, the Monte Carlo validation button (worker).

**Done when**
- Moving ρ visibly tilts the implied volatility surface (skew) and ξ visibly curves it (smile); no console error.
- The trap chart shows the jump of the original form on the preset.
- The Monte Carlo validation agrees with COS within its band at the default parameters.
- The three suites pass.

### price-10 · Final checks

**Do**
- Run the three suites and `node tests/barrier-mc.mjs`.
- `node scripts/price/bench.mjs`: print every target of `price-spec.md` 7 with the measured time; any miss goes under *Flags*.
- Screenshots at 1440px of every section of page 1 in `docs/screenshots/price-01/` (if a headless browser is available).
- Check every page of the site still loads without a console error (at least: `/`, `/basics/`, `/vanillas/long-call.html`, `/exotics/barriers.html`, `/trade/`, `/price/`).
- README: add the new files to *Structure* and `node tests/price.test.mjs` to *Test*. Do **not** change the status of Price in the sections table (Romain decides when it goes live).
- List every remaining `data-todo` key, grouped by section, in the commit message.
- Grep the new files for em dashes and for `console.log` left over; remove them.
- Leave `price-spec.md` and `price-batches.md` where they are: Romain deletes them himself before merging.

**Done when**
- Everything above is done or listed under *Flags*, the three suites pass, the branch is pushed.

## 4. What Romain checks after each push

- `git log --oneline romain` and the last commit message (Done, Checks, Deviations, Flags).
- `node tests/price.test.mjs` locally.
- From batch 06 on: the page locally (`python3 -m http.server 8000`, then `/price/`).
