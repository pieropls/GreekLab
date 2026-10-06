# Batch 03 report: ratio spreads and backspreads, straddles and strangles

All twelve steps of `docs/batch-03-ratios-straddles-strangles.md` are done (A, C1 to C10, D). Nothing was blocked.

- **Tests:** `node tests/bs.test.mjs`: **12007 checks passed, 0 failed** (7669 before the batch).
- **Live strategies:** 21. New: Call Ratio Spread, Call Backspread, Put Ratio Spread, Put Backspread, Long and Short Straddle, Long and Short Strangle, Long and Short Guts.
- **Engine:** no engine change was needed. Two shared chart fixes are listed under Decisions; no strategy-specific code.
- **Push:** `main` is pushed to `origin` with this commit, because every test passes and *Blocked* is empty. GitHub Pages is not enabled yet (fix 09: `gh` is not installed and the repo is private), so the live site does not update until Pages is switched on.

## Files changed per commit

| Commit | Step | Files |
|---|---|---|
| `ac26741` | A Batch-02 follow-ups | `docs/batch-02-*.md` → `docs/history/`, `docs/batch-02.DONE` removed, `basics/index.html` ($D_0$ row), `explore/collar.html`, `explore/long-put-spread.html`, `explore/short-put-spread.html` (theta Check lines), `assets/css/greeklab.css` (label halo), `docs/batch-03-progress.md` |
| `8ccadeb` | C1 Call Ratio Spread | `explore/call-ratio-spread.html`, `assets/js/legs.js`, `assets/js/charts.js` (strikes in the payoff grid), `tests/bs.test.mjs` (shared `checkStrategy`, table `B3`), `docs/batch-03-progress.md` |
| `5c9ac76` | C2 Call Backspread | `explore/call-backspread.html`, `assets/js/legs.js`, `tests/bs.test.mjs`, `docs/batch-03-progress.md` |
| `824ab37` | C3 Put Ratio Spread | `explore/put-ratio-spread.html`, `assets/js/legs.js`, `tests/bs.test.mjs`, `docs/batch-03-progress.md` |
| `4a67a38` | C4 Put Backspread | `explore/put-backspread.html`, `assets/js/legs.js`, `tests/bs.test.mjs`, `docs/batch-03-progress.md` |
| `a69adb2` | C5 Long Straddle | `explore/long-straddle.html`, `assets/js/legs.js`, `tests/bs.test.mjs`, `docs/batch-03-progress.md` |
| `eaf6296` | C6 Short Straddle | `explore/short-straddle.html`, `assets/js/legs.js`, `tests/bs.test.mjs`, `docs/batch-03-progress.md` |
| `c17ab65` | C7 Long Strangle | `explore/long-strangle.html`, `assets/js/legs.js`, `tests/bs.test.mjs`, `docs/batch-03-progress.md` |
| `a1c5ff7` | C8 Short Strangle | `explore/short-strangle.html`, `assets/js/legs.js`, `tests/bs.test.mjs`, `docs/batch-03-progress.md` |
| `a722489` | C9 Long Guts | `explore/long-guts.html`, `assets/js/legs.js`, `tests/bs.test.mjs` (guts − strangle), `docs/batch-03-progress.md` |
| `2836329` | C10 Short Guts | `explore/short-guts.html`, `assets/js/legs.js`, `tests/bs.test.mjs`, `docs/batch-03-progress.md` |
| this commit | D Screenshots, docs, report | `docs/screenshots/batch-03/` (42 files), `docs/strategy-template.md`, `CLAUDE.md`, `README.md`, `docs/batch-03-progress.md`, `docs/batch-03-report.md`, `docs/batch-03.DONE` |

## Checks

- **Part D:** every value in D.1 (values, both breakevens, max loss, max gain) and D.2 (the ten Greeks at S = 100) matches the engine, and so does every tag in D.4. The backspreads and short positions are tested as minus their counterparts, with long and short swapped in the tags. D.3 holds to 1e-12 on the test grid: every mirror, the long guts as the long strangle plus a bond paying 10, and the long straddle as two calls minus a share plus a bond paying K. Long guts − long strangle = 10e^{-0.01} = 9.900498.
- **Explicit forms:** the 100 explicit forms of the Greek-article tables were converted from LaTeX to code and evaluated at 84 points each (S 60 to 150, τ 0.02 to 1, σ 10% and 30%, r 4% and 7%). All agree with the engine; worst relative error 7e-15.
- **Range cells:** every bounded Range cell holds on 347,130 samples (S 1 to 400, τ 0.005 to 3 years, σ 5% to 80%, r 0 to 10%).
- **Verbatim:** all 399 authored units (definitions, bullets, notes, exposure cells, Greek-article cells) appear word for word on the pages.
- **Browser (headless Chrome, 1440px):** on the ten strategy pages and their 100 Greek pages there are no console errors, no KaTeX errors and no horizontal overflow. Each payoff chart shows the strikes, both breakevens, and the max loss or max gain whenever it falls inside the plotted range.
- **Screenshots** (`docs/screenshots/batch-03/`): for each strategy, `<slug>.png` plus `-delta`, `-gamma` and `-theta` (derivation open), `long-put-spread.png` with the A.4 halo, and `explore-catalogue.png`. Checked against the reference pages.

## Decisions (from `docs/batch-03-progress.md`)

- **A.3:** the three theta Check lines were edited in the pages themselves. The batch-02 spec in `docs/history/` keeps its original text.
- **A.4:** the halo is CSS on `.marker-label`, so it applies to every marker label on payoff charts and Greek charts alike.
- **C, generator:** pages are generated verbatim from the spec, as in batch 02. Quantities stay in the leg form (`2\Delta_C(K_2)`). Short patterns written `$\;X = $ *[explicit form]*` (short straddle, strangle, guts) keep that form, with no leg form in the derivation line.
- **C1, payoff grid:** the payoff chart missed the call ratio spread's max-gain marker. The maximum is a peak at K₂ = 105, which the spot grid (centred on 100) did not contain, so the expiry line was cut just below the peak. Generic fix: the strikes inside the plotted range are added to the payoff grid. Single-strike pages are pixel-identical; the batch-02 two-strike pages change by a pixel or two at their kinks, which are now drawn exactly.
- **Tests:** the per-strategy checks of batch 02 became a shared `checkStrategy`. Legs rows take an optional quantity, twins an optional stock leg, and a `mirror` field checks "minus another page" on the grid.
- **C5, straddle price slot:** the "one-strike $d_{1,2}$ line" is a second display with the exact $d_{1,2}$ expression of the single-option pages. Each *[step]* of the straddle derivations is inserted as its own sentence after the explicit form, where the pattern places it.

## Blocked

None.

## Where the spec and what I computed or saw disagree (not changed)

- **No numerical disagreement:** D.1, D.2, D.3, D.4, the explicit forms and the Range cells all agree with the engine.
- **Payoff plot markers vs D.1 (as in batch 02):** the plot opens at T = 91 days, not τ = 0.25, so its markers differ from D.1 in the second decimal (long straddle: breakevens 92.04 and 107.96 on the plot, against 92.0245 and 107.9755).
- **Max-gain label on the ratio spreads:** the maximum is a single point (the peak at K₂ for the call ratio spread, K₁ for the put ratio spread). The "max gain" label therefore sits at the right end of its dashed line, not next to the peak. The same holds for the backspreads' max loss and the straddle's max loss. This is readable but not ideal.

## Content worth a second look (reproduced as written)

1. **Straddle derivation steps:** the pattern puts *[step]* after the result, so the delta derivation reads "… $= 2N(d_1) - 1$. $N(d_1) + \big(N(d_1) - 1\big) = 2N(d_1) - 1$. The call's and …". It repeats the result, and the theta and rho steps start a sentence with a formula. Writing the step as the middle of the chain, as the "middle step" rule does for the put pages, or opening it with "Indeed," would read better.
2. **Long Straddle after-plot:** "$0.8 \times 100 \times 0.2 \times 0.5 = 8.0$, close to the price on the plot" is correct (exact price 7.9755). With $\sqrt{2/\pi} = 0.7979$ the approximation gives 7.98, which is even closer, if you want the sentence to show it.
3. **The $D_0$ sign convention** (Basics: "a negative $D_0$ is a credit to the buyer") is used consistently by the ratio-spread and backspread pages. At the reference strikes both ratio spreads are debits ($D_0$ = 2.76 and 3.14), so the "credit" branches of those after-plot sentences never show on the default plots.

## Fix 09 (GitHub Pages) status

- **Done in commit `b5dba39`:** `.nojekyll`; a link test (every internal `href`/`src` and the header section links resolve relative to the page); the README live-site line, Run locally wording and Publish section. Pushed with batch 02.
- **Path audit:** no root-relative or hard-coded-host path in any HTML, JS or CSS outside `vendor/`. The header links are built from `ROOT`, which comes from the module URL. KaTeX's CSS uses relative `fonts/` URLs.
- **Subpath check:** served locally under `/GreekLab/`, the landing page, Basics, the catalogue, `explore/collar.html` and `explore/greek.html?s=collar&g=vanna` load with no 404 and no console error. Fonts, KaTeX, charts and header links all work.
- **Pages is not enabled:** `gh` is not installed (`gh not found`), and the repo answers 404 to unauthenticated API calls, so it is private. Pages on a private repo needs GitHub Pro, Team or Enterprise (Pro is free with the Student Developer Pack); the other option is to make the repo public. Either way, the published site is public. To enable it: GitHub → repo → *Settings* → *Pages* → *Build and deployment* → Source *Deploy from a branch*, Branch `main`, folder `/ (root)` → *Save*. The site will then be at <https://pieropls.github.io/GreekLab/>.
