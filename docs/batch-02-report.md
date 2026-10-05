# Batch 02 report: options with stock and vertical spreads

All ten steps of `docs/batch-02-options-with-stock-and-verticals.md` are done (A, B, C1 to C7, D). Nothing was blocked. Nothing was pushed.

- **Tests:** `node tests/bs.test.mjs`: **7055 checks passed, 0 failed** (2560 before the batch).
- **Live strategies:** 11 (the four single options, plus Covered Call, Protective Put, Collar, Long and Short Call Spread, Long and Short Put Spread).
- **Engine:** strategy objects with stock, one strike slider per distinct strike, plots centred on the strikes. No strategy-specific code.

## Files changed per commit

| Commit | Step | Files |
|---|---|---|
| `2871bb8` | spec and runner | `docs/batch-02-options-with-stock-and-verticals.md`, `scripts/overnight.sh` |
| `fff5cb2` | A Map of the Greeks braces, Basics notation | `basics/index.html`, `assets/css/greeklab.css`, `docs/batch-01-single-options.md` → `docs/history/`, `docs/batch-02-progress.md` |
| `76ca5da` | B Engine: stock legs, strike controls, plot centre | `assets/js/legs.js`, `assets/js/charts.js`, `assets/js/strategy.js`, `assets/js/greek-page.js`, `assets/js/ui.js`, `explore/index.html`, `tests/bs.test.mjs`, `docs/batch-02-progress.md` |
| `88c4217` | C1 Covered Call | `explore/covered-call.html`, `assets/js/legs.js`, `assets/js/charts.js` (label bands), `tests/bs.test.mjs`, `docs/batch-02-progress.md` |
| `8420934` | C2 Protective Put | `explore/protective-put.html`, `assets/js/legs.js`, `tests/bs.test.mjs`, `docs/batch-02-progress.md` |
| `8e35a54` | C3 Collar | `explore/collar.html`, `assets/js/legs.js`, `assets/css/greeklab.css` (aligned formulas), `tests/bs.test.mjs`, `docs/batch-02-progress.md` |
| `13a7cf1` | C4 Long Call Spread | `explore/long-call-spread.html`, `assets/js/legs.js`, `assets/js/charts.js` (strike labels), `tests/bs.test.mjs`, `docs/batch-02-progress.md` |
| `9598081` | C5 Short Call Spread | `explore/short-call-spread.html`, `assets/js/legs.js`, `tests/bs.test.mjs`, `docs/batch-02-progress.md` |
| `bfbc4f3` | C6 Long Put Spread | `explore/long-put-spread.html`, `assets/js/legs.js`, `tests/bs.test.mjs`, `docs/batch-02-progress.md` |
| `d731961` | C7 Short Put Spread | `explore/short-put-spread.html`, `assets/js/legs.js`, `tests/bs.test.mjs`, `docs/batch-02-progress.md` |
| this commit | D Screenshots, docs, report | `docs/screenshots/batch-02/` (30 files), `docs/strategy-template.md`, `CLAUDE.md`, `README.md`, `explore/_template.html` (comment only), `tests/bs.test.mjs` (twin tolerance), `docs/batch-02-progress.md`, `docs/batch-02-report.md`, `docs/batch-02.DONE` |

## What the tests cover now

- **B.6:** a stock leg adds its quantity to delta and nothing to the other nine Greeks (test grid, 1 and 3 shares, calls and puts); `withParams` per distinct strike (spread to `[90, 110]`, single to `[120]`, collar keeps stock and leg order, legs on one strike move together); `strikesOf`, `centreOf`, `REF_SPOT`; breakevens, max loss and max gain with a stock leg (covered call, protective put). The batch-01 tags are unchanged (existing tests, untouched apart from the `legs` → `strategy` rename).
- **Per strategy (section 9f, table `B2`):** legs as in C.0; D.1 value, breakevens, max loss, max gain; D.2 the ten Greeks at S = 100; D.3 the parity twin on the test grid (value and all ten Greeks, 1e-12 absolute; the worst error is 3e-14); D.4 the tags for all ten Greeks, plus Sign cells where zones split (`+ far below K₁ / − below K₁ / + above K₁`, `+ · − far above K₂`, `− · + far above K₂`, `+ below K₁ / − above K₂`); the call spread and put spread debits sum to 10e^{-0.01} = 9.900498.

## Checks beyond the test suite

- **D.1, D.2, D.4:** every value and every tag in Part D matches what the engine computes (D.2 to all six printed decimals). No disagreement.
- **Explicit forms:** the 70 explicit forms of the Greek-article tables, transcribed by hand into code, agree with the engine at 42 points each (S 60 to 150, τ 0.02 to 1, σ 10% and 30%): worst relative error 4e-15.
- **Range cells:** every bounded Range cell (delta, rho, and theta of the covered call and protective put) holds on 182,700 samples (S 1 to 400, τ 0.005 to 3 years, σ 5% to 80%, r 0 to 10%).
- **Verbatim:** the pages are generated from the spec text. An audit finds all 285 authored units (definitions, bullets, notes, exposure cells, Greek-article cells) word for word on the pages.
- **Browser (headless Chrome, 1440px):** on the 7 strategy pages and their 70 Greek pages there are no console errors, no KaTeX errors and no horizontal overflow. Greek-page URLs: `K1`/`K2` persist through the navigation; out-of-order values load in order (`K1=120&K2=100` → 120/121); an old `K=` link still works on single-strike pages and is ignored on two-strike pages.
- **B.5:** at the end of step B, 47 existing pages (catalogue, Basics, the 4 single-option pages, their 40 Greek pages and an old `K=` link) were pixel-identical to the commit before B. After the chart fixes of C1, C3 and C4, the four single-option strategy pages and their Greek pages are still pixel-identical at their defaults.

## Screenshots (`docs/screenshots/batch-02/`, 1440px)

- `basics-map.png`: the Basics map with its two brackets.
- `explore-catalogue.png`: the catalogue with the new sparklines.
- For each of the seven strategies: `<slug>.png` (full page), plus `<slug>-delta.png`, `<slug>-theta.png` and `<slug>-vanna.png` with the derivation open.

I checked each against the Long Call and batch-01 pages: same layout and spacing, K₁/K₂ sliders and markers, and breakeven, max-loss and max-gain markers where they fall inside the plotted range. The covered call's max loss (at S_T = 0) and the protective put's unlimited gain have no marker, as specified.

## Decisions (from `docs/batch-02-progress.md`)

- **A.2:** the instruction says to "replace the row `$C_0$ | premium paid at inception` with the rows below, in this order, and add the other rows at the end". I read it as follows: the `$C_0$, $P_0$` row (same symbol) takes the place of the old `$C_0$` row, and the other six rows follow at the end of the table, in the given order.
- **A.3:** the share-and-bond sentences are a new paragraph right after the paragraph ending "The Greeks of a strategy are the sum of the Greeks of its legs."
- **A.1:** the header row height is fixed at 38px (`--map-head`). The left bracket starts 1px lower, on the border between the header and the Value V row. Labels sit 2px clear of the centre ticks.
- **B.1:** `CATALOGUE` `strategy` is `{ name, ...LIVE[slug] }`, so `stock` is present only when the strategy holds shares.
- **B.2:** the chart components take the strategy object (`payoffChart(mount, { strategy })`, `greekChart(mount, greek, { strategy, state, onChange })`, `greekTiles(mount, GREEKS, { strategy, href })`) and build the re-struck legs themselves. This replaces the `build`/`greeksAt` callbacks in each page script.
- **B.2, range ends:** the order rule needs room at the ends of the range, so each strike is held back by one per neighbour (with two strikes, K₁ ≤ 199 and K₂ ≥ 41). A Greek-page URL with K1 ≥ K2 is put back in order on load.
- **B.2, typing (`ui.js`, every control row):** a typed value applies while typing only when it is inside the range, so typing "1" on the way to "105" no longer clamps to 40 and pushes the other strike. On Enter or blur the value is clamped as before.
- **B.2, labels:** strike labels use subscripts on sliders and markers (`K₁ 95`, `K₂ 105`; markers previously read `K1`/`K2`). One strike is unchanged (`K 100`).
- **C, generator:** pages are built from the spec text by a verbatim generator, as in batch 01. In the patterns, `[Greek]` is lower case in sentences and capitalised in link text, `X` becomes the Greek's symbol (`\text{vanna}` etc. for second-order Greeks), and `*[formula above]*` is the right-hand side of the table formula.
- **C1, label bands (shared Plot, payoff chart only):** where a curve or a max-loss/max-gain line would cross a vertical marker's label (breakeven at the top, strike at the bottom), the y-range widens until it clears. Without this, the covered call's breakeven label sat on its max-gain line and expiry curve. Batch-01 pages are unchanged at their defaults.
- **C3, d-line:** the C.0 d-line is a second display equation under the price: `$$d_{1,2}^{(i)} = \dfrac{…}{\sigma\sqrt{\tau}}, \qquad i = 1, 2.$$`. This matches the one-strike price line and closes the sentence that the price line opens with its comma.
- **C3, aligned formulas:** KaTeX draws a two-line `aligned` formula 2px past its measured width, which gave the formula box a horizontal scroll range. The fix is `.formula-main .katex-display:has(.mtable) { padding: 2px 4px; }`; one-line formulas are untouched.
- **C4, strike labels:** with several strikes, the highest strike's payoff label sits right of its line. Strike labels then spread outward and never overlap, even with strikes 1 apart, and the breakeven line between the strikes no longer runs through `K₂ 105`.
- **D:** the D.3 twin test uses an absolute tolerance of 1e-12, as specified (first written as 1e-12 relative).

## Blocked

None.

## Where the spec and what I computed or saw disagree (not changed)

- **Classifier, reference values, parity twins:** no disagreement. All 70 tags of D.4, all values of D.1 and D.2, and all five twins of D.3 match.
- **Marker values on the payoff plot vs D.1:** the plot opens at T = 91 days (0.2493 years, the existing default from the Long Call), not τ = 0.25. Its markers therefore differ from D.1 in the second decimal (covered call: breakeven 97.62 and max gain 7.38 on the plot, against 97.6091 and 7.3909 in D.1). The tests use τ = 0.25 and match D.1.
- **Breakeven labels crossed by a strike line:** on the collar and the four spreads, the breakeven sits between the strikes. Its label at the top of the plot is crossed by the dashed K₂ line, and on either side it would cross K₁ or K₂. The Long Put and Short Put pages already have this (their breakeven label is crossed by the K line). No two labels overlap, and labels no longer collide with curves or max-loss/max-gain lines. If wanted, a text halo in the page colour behind marker labels would fix it everywhere, but it would also change the reference pages.

## Content I think is worth a second look (reproduced as written)

1. **Theta Check lines of the Collar, Long Put Spread and Short Put Spread** equate only the rate terms. Example (collar): "Θ is the long call spread's plus rK₁e^{−rτ}: −re^{−rτ}[K₁N(d₂⁽¹⁾) − K₂N(d₂⁽²⁾)] + rK₁e^{−rτ} = re^{−rτ}[K₁N(−d₂⁽¹⁾) + K₂N(d₂⁽²⁾)]". The term −Sσ/(2√τ)[N′(d₁⁽¹⁾) − N′(d₁⁽²⁾)], common to both sides, is left out, so the displayed equality is between parts of the thetas, not the thetas themselves. It is correct, but a reader may expect the full expression. Suggestion: "the rate terms: …", or the full theta on both sides. The Covered Call and Protective Put theta checks write the full expression.
2. **A.2 wording:** "replace the row … with the rows below, in this order, and add the other rows at the end of the table" does not say which rows replace the `$C_0$` row and which go at the end. See Decisions for my reading. Moving `$D_0$`, `$S_0$` next to `$C_0$, $P_0$` would be a one-line change if you meant otherwise.
3. **Vega range convention (low priority):** the vega ranges `$(-\infty,\,0)$` (covered call) and `$(0,\,+\infty)$` (protective put) are not reached. |ν| = Ke^{−rτ}√τ N′(d₂) ≤ K√τ e^{−rτ}/√(2π), which stays finite at every τ when r > 0. The infinite gamma bounds are right (τ → 0 at the strike). The Long Call and Short Call pages use the same vega convention, so I left it.

I found no formula error: every explicit form, Check line, bound, breakeven and Range cell that I could evaluate agrees with the engine.
