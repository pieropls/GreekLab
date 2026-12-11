# GreekLab

**The options desk, explained.**

**Live site:** <https://pieropls.github.io/GreekLab/>

GreekLab is an interactive options manual, built as a static HTML site. It explains every option strategy from first principles: what it is, how it is priced, what each Greek does and why, with interactive charts and complete, step-by-step derivations behind expandable boxes.

| # | Section | What it covers | Status |
|---|---|---|---|
| 00 | Basics | Conventions, notation and the Greeks, in one place. Start here. | live |
| 01 | Vanillas | Calls and puts, and the strategies built from them. Forty pages, ten Greeks each. | 40 pages, all live |
| 02 | Exotics | Digitals, barriers, averages and structured notes: how each is priced, and how a desk replicates it. | 24 pages and an explainer, all live |
| 03 | Price | One option, every method: closed form, trees, PDEs, Monte Carlo, Fourier. | in progress |
| 04 | Trade | Set up a systematic option strategy one step at a time, the way a desk does, and test it on real option prices. | live: SPX, NDX and RUT, April 2013 to November 2026 |
| 05 | Volatility | Recover rates from box spreads, then build the implied volatility surface from raw option quotes, step by step. | live: build the S&P 500 surface from scratch, on a calm day and on 16 Mar 2020 |

Built by Piero Pelosi, Romain Almeida and Isabella Lai (UC Berkeley MFE '27), under the supervision of Prof. Dmitry Livdan.

## Run locally

No build step, no dependencies. From the repo root:

```sh
python3 scripts/serve.py
```

then open `http://localhost:8000` in your browser (ES modules do not load from `file://`, so a local server is required; a port can follow, as in `python3 scripts/serve.py 8002`). The link works only while the server above is running on your machine; to browse without it, use the live site. Check pages at 1440px.

A page that stays on "Loading…" after an update is a stale cache; in Safari, Option-Cmd-R reloads from the server. The live site caches for 10 minutes after a push.

## Publish

The site is served by GitHub Pages from `main` (root). Every push to `main` updates it within a minute or two.

## Test

```sh
node tests/bs.test.mjs
```

Plain Node, no dependencies; exits with code 1 on any failure. It covers:

- **Math:** the normal cdf to 1e-14; reference values; desk units; all ten closed-form Greeks (calls and puts) against central finite differences on a grid of spot, maturity and volatility; put-call parity; the identity $S N'(d_1) = K e^{-r\tau} N'(d_2)$; the Black-Scholes PDE; no-arbitrage bounds; expiry limits.
- **Strategies:** aggregation over legs and stock, strikes re-set per distinct strike, breakevens and max loss/gain, exposure tags (expected tags per live strategy, long/short mirror), readout headers; per live strategy of batches 02 to 05, its value, markers, Greeks at S = 100, parity twin or mirror; several expiries; digital, barrier and Asian Greeks against finite differences.
- **Exotics:** the 16 barrier cases (reflection exponent $\alpha = 2r/\sigma^2 - 1$) against finite differences, in-out parity, degenerate cases and large exponents; bond legs and the reverse convertibles; the autocall Monte Carlo against reference values, outcome statistics and Greeks (within standard errors); the replica expressions and each page's replication (exact ones to 1e-8).
- **Content:** the catalogue data; Basics rows agree with `GREEKS`; every live strategy file and the template have one `<article>` per Greek, in order.
- **Links:** every internal `href` and `src` of every page, and the header's section links, resolve relative to the page (so the site works under the Pages subpath).

`node tests/barrier-mc.mjs` (not in the suite, about a second) checks the 16 barrier cases against a Brownian-bridge Monte Carlo, 300,000 paths, seed 7.

`node tests/price.test.mjs` checks the four engines of the Price page against the closed forms of `bs.js` and the references in `_gen/price/`: finite differences (accuracy, orders of convergence of Crank-Nicolson with Rannacher and of the implicit scheme, Greeks, parity, explicit stability, every θ, the American put by Brennan-Schwartz and projection, the exercise boundary); binomial trees (CRR, Leisen-Reimer and its order, CRR averaged over N and N + 1, the extended tree's Greeks, the American put, q outside (0, 1)); Monte Carlo (the standard error checked on 200 seeds, antithetic and control variates, surfaces, Longstaff-Schwartz, Greeks by bumping, pathwise and likelihood ratio, Heston paths by QE and Euler); Fourier (COS against Black-Scholes and against Heston P1/P2, the small vol-of-vol limit, the Heston cumulants, the two forms of the characteristic function, implied volatility); and the projection of the 3D surfaces. `node scripts/price/bench.mjs` times every engine call the page makes against its target.

`node tests/backtest.test.mjs` checks the Trade engine on synthetic surfaces and calendars: a call held to expiry, the synthetic forward, lines that pay for the others, the P&L by Greek adding up, the roll rules, a delta-hedged straddle at the surface's vol, delta strikes; cash alone against the T-bill index, the index alone against the total-return index, listed expiries and roll calendars around holidays, the next roll date, ladders, compounding, the five metrics against hand computations; and the JavaScript interpolation against the Python one on each underlying's `_gen/trade/<key>-fixture.json`.

`node tests/notes.test.mjs` checks the notes' methods: the KDE's properties and the box-spread example's printed values. `node tests/vol.test.mjs` checks the volatility tutorial's pipeline against `scripts/vol/surface.py` on both days, bit for bit, and reproduces Cboe's VIX example.

## Trade data

The Trade page prices every option from a daily implied-volatility surface fitted to Databento OPRA quotes (one snapshot a day at 15:45 ET). Raw quotes never enter the repo: they live in `../greeklab-data/` (outside it), and only the derived files in `_gen/trade/` are committed. To rebuild (the API key goes in `.env` as `DATABENTO_API_KEY=…`, ignored by git):

```sh
python3 -m venv ../greeklab-data/.venv
../greeklab-data/.venv/bin/pip install databento pandas numpy scipy pyarrow
../greeklab-data/.venv/bin/python scripts/trade/pull_opra.py --underlying spx pull     # hours; newest day first, resumable
../greeklab-data/.venv/bin/python scripts/trade/pull_opra.py tbill                       # FRED DTB3, the 3-month T-bill
../greeklab-data/.venv/bin/python scripts/trade/build_surface.py --underlying spx
node scripts/trade/search.mjs --underlying spx                                         # the search behind the guide's Best on this period
```

The period is `PERIOD_MONTHS` in `scripts/trade/config.py` (`None`: the whole history, from April 2013; while a pull runs, the build takes the newest contiguous span pulled). Another underlying is one entry of `UNDERLYINGS` there and in `assets/js/trade-underlyings.js`, with `live` set, and the same commands. The T-bill file (`_gen/trade/tbill.json`) is public data and committed.

## Structure

```
index.html                 landing page
basics/index.html          conventions, notation, moneyness, Black-Scholes, the Greeks (defined once)
vanillas/index.html        vanilla catalogue: one card per structure, from sectionCards()
vanillas/<slug>.html       one file per vanilla page: content slots only
vanillas/_template.html    empty strategy page: copy it to add a strategy
vanillas/greek.html        one Greek of one page: greek.html?s=<slug>&g=<greek>
exotics/                   the same for the exotic products (index, pages, _template.html, greek.html)
exotics/barriers.html      How barriers work: the eight barriers, the pricing rule, regular and reverse
trade/index.html           Trade landing: its two chapters
trade/guide.html           Trade, the guide: six steps from the underlying to the result (trade-guide.js)
trade/pnl-distribution.html  Isabella Lai's note: kernel density estimation of option P&L (notes.js, kde.js)
volatility/box-spreads.html  Isabella Lai's note: recovering many objects from box spreads (notes.js, box.js)
volatility/surface.html    Build a volatility surface from scratch (vol-page.js; pipeline vol.js in vol-worker.js, 3D view vol-surface3d.js, vol.css); vol.js matches scripts/vol/surface.py on _gen/vol/ bit for bit (node tests/vol.test.mjs)
scripts/vol/               build_days.py (the tutorial's two days, reduced to implied vols and spreads from the Trade pipeline's snapshots), surface.py (the reference pipeline)
_gen/vol/                  the two days as implied vols and relative spreads, no raw quotes (spx-<date>-vols.json), the reference results (spx-<date>-vols-ref.json), days.json, Cboe's VIX example
price/index.html           Price landing: its two chapters
price/vanillas.html        Price, chapter 01: one option priced by every method, next to a reference (price.js)
price/exotics.html         Price, chapter 02: barrier and Asian options, what works where (price-exotics.js)
assets/css/greeklab.css    design tokens and styles
assets/js/bs.js            Black-Scholes prices and Greeks (pure functions)
assets/js/greeks.js        the ten Greeks: order, symbols, definitions, readout units, desk scales
assets/js/legs.js          CATALOGUE and LIVE strategy objects (legs, stock, bonds, notes, autocalls); price, Greeks, payoff, markers, exposure classifier
assets/js/replica.js       replicating portfolios of the exotic pages (expressions, instruments, chart state)
assets/js/mc.js            autocall Monte Carlo (seeded, common random numbers); mc-worker.js runs it off the main thread
assets/js/autocall.js      autocall pages: payoff panel, Greek charts
assets/js/strategy.js      renders every page, vanilla or exotic, from its content slots, in one layout
assets/js/greek-page.js    renders every Greek page from the strategy file's <article> slot
assets/js/charts.js        D3 charts: payoff and P&L, replication, Greek tiles, Greek chart, sparkline; strike controls
assets/js/ui.js            header, control rows, table of contents, tags, closed-form box, KaTeX
assets/js/stall.js         a reload hint under a loading message still shown after 12 s (a classic script)
assets/js/backtest.js      Trade engine: the surface, Black on the forward, the calendar, the run, the metrics (pure functions)
assets/js/trade-guide.js   the Trade guide: the summary strip, the six steps, the result; backtest-worker.js runs the engine off the main thread, with a cache
assets/js/trade-ui.js      shared by the Trade guide and the notes: formats, date axes, tables, controls, metrics, the timeline
assets/js/notes.js         the two notes: math with their own delimiters, their figures, "On GreekLab's data", the trade P&L panel
assets/js/kde.js, box.js   the notes' methods (pure): the Gaussian KDE and expected shortfall; the box-spread worked example
assets/js/trade-strategies.js  the guide's goals and twelve templates, the search grid, the rulebook (pure)
assets/js/trade-underlyings.js  the underlyings of the Trade page (data only, mirrors scripts/trade/config.py)
assets/js/price.js         the Price page 1, and the parts page 2 shares: model bar, compute tiers, worker jobs, line charts
assets/js/price-exotics.js the Price page 2: what works where, the barrier and Asian sections
assets/js/price-pde.js     finite differences: θ-scheme, Rannacher, cell-averaged payoff, American put, barrier options (pure)
assets/js/price-tree.js    binomial trees: CRR, extended CRR Greeks, Leisen-Reimer, American put, barriers with Boyle-Lau (pure)
assets/js/price-mc.js      Monte Carlo: European, variance reduction, surfaces, Longstaff-Schwartz, Greeks, Heston paths; barriers (bridge, BGK), Asians (geometric control, Turnbull-Wakeman) (pure)
assets/js/price-fourier.js characteristic functions (Black-Scholes, Heston in two forms), COS, Heston P1/P2, implied volatility (pure)
assets/js/surface3d.js     3D surface component (D3 and SVG, painter's algorithm, rotation, readout)
assets/js/price-worker.js  Web Worker for the Price pages' heavy jobs, and the what-works-where table
scripts/serve.py           the local server (no-store, repo root, 127.0.0.1)
scripts/trade/             Databento pull, T-bills, surface build (Python), search.mjs (Node); config.py holds every setting
_gen/trade/                the built surfaces (<key>-meta.json, -surface.bin, -validation.json, -fixture.json), the search (<key>-search.json, -search.bin), tbill.json
scripts/price/             build_reference.mjs (the files of _gen/price; thread.mjs, its worker threads), bench.mjs (timings, the table's budget)
_gen/price/                american-put-reference.json (PDE 8000 x 8000, LR cross-check), heston-reference.json (COS 1024, the trap preset), exotics-reference.json (discrete barriers, Asian reference, Turnbull-Wakeman error surface, distinct averages)
assets/fonts/              JetBrains Mono (SIL OFL 1.1)
vendor/                    D3 v7.9.0, KaTeX 0.16.22 (vendored, with licenses)
tests/bs.test.mjs          test suite
tests/barrier-mc.mjs       barrier Monte Carlo check (run by hand)
tests/notes.test.mjs       the notes: the KDE's properties, the box example's printed values
tests/vol.test.mjs         the volatility tutorial: vol.js against the Python reference, Cboe's VIX example
tests/backtest.test.mjs    Trade engine tests
tests/price.test.mjs       Price engine tests
docs/strategy-template.md  how to add a strategy (the authoritative guide)
CLAUDE.md                  standing rules for contributors and coding agents
```

## Conventions

GreekLab is desktop-only (1280px and up). Rules for code, content, charts and style are in `CLAUDE.md`; adding a strategy is described in `docs/strategy-template.md`. Educational content is authored by the team: read `CLAUDE.md` before editing any explanation, formula or derivation. The team's specs, progress files and reports for coding agents live outside the repo, in `../greeklab-specs/`.
