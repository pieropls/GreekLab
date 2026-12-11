# GreekLab: standing rules

## Stack
- Static site: HTML + CSS + vanilla JS ES modules; no framework, no build step. D3 and
  KaTeX vendored in vendor/, JetBrains Mono self-hosted in assets/fonts/.
- Desktop only: reference width 1280px and up, sanity check at 1440px. No phone-specific
  work; existing responsive CSS stays only where it costs nothing.
- Keep the codebase small: few files, no unused code, no unnecessary abstraction.
- Serve locally with python3 scripts/serve.py (no-store, so no stale modules). A page whose data loads
  late shows a static [data-loading] line and loads assets/js/stall.js (a classic script: a reload
  hint after 12 s, even when the page's module failed). Check pages in Chromium and WebKit (Safari).

## Content
- Educational content (text, formulas, derivations) is authored by the team. Never add,
  rewrite or remove it; flag suspected errors. A team spec may override this. Specs,
  progress files and reports live outside the repo, in ../greeklab-specs; never commit them.
- Definitions (notation, conventions, moneyness, Black-Scholes, parity, the identity, the
  Greeks) live once, in basics/index.html; strategy pages never redefine them.
- Derivations are complete, step by step, never "it can be shown"; authored as
  <details class="derivation">, shown collapsed.

## Data
- No raw market data in the repo or on the site: no file of quotes (bid, ask, sizes) from Databento. Derived results are fine (implied vols, fits, grids, statistics). At most 10 rows of real quotes may appear as an example; one exception, set by the batch-14 spec: _gen/notes/box-daily-paths.json, one call and put's daily bid and ask at one strike over one month (20 rows), the first figure of the box-spread note.

## Sections
- Two kinds of section landing. Catalogue sections (Vanillas, Exotics): cards. Chapter sections (Price,
  Volatility, Trade): page head (number, title, one sentence, tag), "Chapters", then each chapter linked
  with its sub-sections linked to their anchors, one per row (ol.chapters, .steps in greeklab.css).
- Chapters: Price 01 Theory and vanillas (price/vanillas.html), 02 Exotics (price/exotics.html); Volatility
  01 box spreads, 02 the surface; Trade 01 The guide (trade/guide.html), 02 Kernel density estimation of
  option PnL (trade/pnl-distribution.html). Every chapter page: breadcrumb Section / Chapter, and the
  chapter navigation at the bottom (prev · 01 02 · next, Back to Section).
- Header (ui.js injectHeader, every page): a home link (house + wordmark, relative to the page) and the
  six sections, each opening a menu of its parts (MENUS: Basics' sections, the catalogue families, the
  chapters), keyboard reachable; its height is reserved in CSS. Tab titles: Page · Section · GreekLab.
  404.html serves any missing address on GitHub Pages (and from scripts/serve.py).
- Order: 00 Basics, 01 Vanillas, 02 Exotics, 03 Price, 04 Volatility, 05 Trade (folders unchanged). The last
  page of each section ends with "Next section: … →" (ui.js nextSection); Trade's leads back to the landing.

## Strategy pages
- Sections: 00 Basics, 01 Vanillas (40 pages: calls, puts and the strategies built from
  them), 02 Exotics (24 pages: four digitals, four Asians, twelve barriers, four structured
  notes, plus the explainer exotics/barriers.html), then 03 Price, 04 Volatility, 05 Trade. Each
  page is <section>/<slug>.html; CATALOGUE entries carry their section.
- assets/js/strategy.js renders every page from the content slots of <section>/<slug>.html
  (contract: docs/strategy-template.md). No per-strategy layout or chart code.
- One layout for every page, vanilla or exotic, one code path: breadcrumb (Vanillas / Name
  or Exotics / Name) · title, tags · 01 Introduction (Definition, Term sheet on structured
  notes only, Payoff, Black-Scholes price or Monte Carlo price on an autocall, Plot) · 02
  Tradability (When to use it, Greek exposure) · 03 Greeks (tiles) · 04 Replication (only
  with a replication slot) · then Practical notes, numbered in the order shown. Pages
  differ only by their slots and strategy object. Sticky TOC; header = name and tags from
  CATALOGUE.
- Definition: the format of docs/strategy-template.md (lead, list of legs, prose, optional Same as line).
- LIVE (legs.js): all 64 pages, as objects {legs, stock?}; legs may have their own T
  (near expiry = earliest) and a style (digital Q, barrier dir/knock/H, asian); bond legs;
  option legs with a notional (qty 100/K); notes (notional 100, coupon); autocalls (a
  Monte Carlo contract, five Greeks); chips per page. Consumers use entry.strategy. One
  slider per distinct strike (K, or K₁…K₄, order kept), plus H for a barrier (50-99 down,
  101-150 up); T shifts every leg. Plots centred on the strikes' midpoint m (payoff 0.5m to
  1.5m, Greek charts and tiles 0.6m to 1.4m); several expiries: value at the near expiry.
- Plot: controls above the chart; strike, breakeven, max-loss and max-gain markers from the
  legs, only inside the plotted range. Exposure table: Sign computed, Range, Effect authored.
- Tiles: 5 × 2 in GREEKS order; name + symbol, definition, thumbnail (first chip, reference
  strikes, σ 20%, r 4%); each links to greek.html?s=<slug>&g=<key> in the page's own folder.
- Barriers: one rule for the 16 cases, V_out = f(S) − (H/S)^α f(H²/S) with
  α = 2r/σ² − 1 (never 2r/σ²), f the live-side payoff's price; knock-in = vanilla −
  knock-out. tests/barrier-mc.mjs checks them against a Brownian-bridge Monte Carlo.
- Autocalls: assets/js/mc.js in a Web Worker (seed 7, 50,000 paths, common random
  numbers); the Price section may replace it with a general engine.

## Greek pages
- assets/js/greek-page.js renders every strategy and Greek from the <article data-greek>
  slot fetched from <section>/<slug>.html (the page file is the only source).
  exotics/greek.html is a thin copy of vanillas/greek.html.
- Breadcrumb · title · chips (exposure tags + definition chip to Basics) · Introduction ·
  Closed form · Plot · bottom nav (prev · ten Greeks · next, Back to the strategy).
  Unnumbered h3 subtitles. Arrow keys navigate; K (or K1…K4), H, σ, r, maturities in URL.
- Closed form: formulaBox (ui.js). Formula centered (24px padding); "Derivation ↓/↑"
  toggle out of the flow, 12px from right and bottom; derivation below a 1px divider,
  left-aligned. No derivation: formula only.
- Exposure tags: "long"/"short", or a grey "zero" for a Greek identically zero; if the sign changes, one tag per zone in increasing spot,
  ITM/OTM for single-option strategies, strike zones (below K₁, K₁ to K₂, above K₂; below K /
  above K for several legs on one strike) otherwise. Classifier in legs.js (reference legs), never authored: area share above 1%
  per zone, the page's first and third chips (3M and 1W); mixed at one maturity takes the other's sign; an outer zone mixed at
  both splits at the 3M zero crossing (deep ITM/OTM, far below/above): 'long deep ITM'.

## Charts
- Custom D3 SVG; no chart background or border; gridlines and axes in --line. Marker
  labels sit above all marker lines with a halo in the page colour; colliding labels flip.
- Axis titles: y = Greek symbol or name (P&L on payoffs), x = S (S_T on payoffs); never
  over a tick label.
- One control row everywhere: chips, then sliders (min 160px, 32px gap, 2px #D2D2CC).
- Readout: header = Greek name + readoutUnit, once; 3-column rows (swatch, maturity,
  value); no KaTeX; at most 40% of the plot width.
- Maturities: 3M #7490E8 dashed, 1M #2F5BEA dotted, 1W #1E3FA8 solid, 1D #0B1F66 solid
  2.5px; default 3M + 1W; chips are the legend; every line at least 3:1 on white. Pages
  with other chips (1Y 6M 3M 1M) take the same styles in order.
- GREEKS (greeks.js): order, definitions, readout units, desk scales (vega per vol point,
  theta per day, rho per 1% rate).

## Style
- Minimal, monochrome, one accent color, generous whitespace, no chart junk.
- Page background everywhere; fills only on filled tags, Map of the Greeks cells and
  slider thumbs; borders 1px --line. One 1000px column, one left edge. The map's two
  brackets ("with respect to", "derivative of") are CSS, in --muted, in the left margin.
- Headings never end with a dot. Body emphasis italic, never bold. No em dashes.
- Tags: direction filled (bullish green, bearish red, neutral gray), vol outlined; exposure filled (long green, short red); catalogue labels filled (Long green, Short red, Open gray).
- Tables: fixed layout, shared widths per kind; math-only columns centered.
- One scale for figures: a title above (15px bold), the caption below (13px muted); big readouts 32px bold.
  Greys only from the tokens (--grey, --dot, --num, --skel, --faint); one keyboard focus ring.

## Trade page
- trade/guide.html is the guide (trade-guide.js, trade-guide.css): six steps, one decision each (underlying,
  period, goal and structure, expiry, strike, how it is run), every choice with its Sharpe bar computed live
  (★ on the best, with hindsight), then the result. Its twelve structures are templates in
  trade-strategies.js (guideStrategy, guideOf); every run in a Web Worker (backtest-worker.js) with a cache.
- trade/ holds the Trade landing (index.html), the guide (chapter 01) and Isabella Lai's KDE note
  (trade/pnl-distribution.html, chapter 02), also linked from the guide's header. Engine assets/js/backtest.js (pure, no DOM); the goals, templates, search grid and rulebook in
  assets/js/trade-strategies.js (pure).
- A vanilla page shows "Backtest on SPX →" only when a guide template runs its strategy: the slug-to-query
  map BACKTEST in strategy.js (11 pages, links to ../trade/guide.html?<query>), checked in tests/bs.test.mjs against CATALOGUE and TEMPLATES.
- Data: one implied-vol surface per day (scripts/trade/build_surface.py) in _gen/trade/, with
  the implied dividend yield q in its meta; T-bills from FRED DTB3 (_gen/trade/tbill.json);
  the search outputs (scripts/trade/search.mjs). Raw OPRA quotes stay in ../greeklab-data,
  never in the repo; the key lives in .env (ignored). Nothing names SPX in code: underlyings
  are data (scripts/trade/config.py and assets/js/trade-underlyings.js); American exercise
  is refused.
- A strategy is data: legs (side, call/put/index, expiry in days or listed monthly/Friday or
  the next roll date, strike % of spot or delta, quantity or 'pays'), schedule (one position
  rolled at expiry, N days before, every N trading days, on chosen Fridays or every Friday;
  or a ladder of slices every N trading days), notional (% of the value), daily delta hedge,
  period. Every input has a visible one-line definition.
- Like an index: NAV starts at 100, entries sized on notional x NAV (compounding), cash in
  T-bills, the index and the hedge with dividends reinvested; costs = vega x half-spread on
  every open and close. Five metrics only (annual return, volatility, Sharpe ratio, max
  drawdown, beta), each with its definition. P&L by Greek in % of the day's value: delta,
  gamma, vega, theta (with interest and dividends), costs, residual, adding up exactly.
- Formats: returns in % with one decimal and a sign (daily averages two), dates 12 Mar 2026,
  missing values n/a with the reason on hover, numeric columns right-aligned (rN classes).

## Notes
- Isabella Lai's notes: volatility/box-spreads.html and trade/pnl-distribution.html, her LaTeX converted
  verbatim (math between \( \) and \[ \] only, rendered by notes.js); no bylines. Each ends with GreekLab's
  own section "On GreekLab's data". Methods in kde.js and box.js (pure).
- Her ten data figures are native (note-figures.js, charts.js Plot): a title above, her caption below,
  then our numbers next to hers. Data: scripts/notes/build_figures.py (SPX 15:45 snapshot of 29 Aug 2025,
  then kde_inputs.mjs, the Trade engine) writes _gen/notes/; every density is kde.js's.

## Volatility page
- volatility/surface.html builds the SPX surface live (vol-page.js; pipeline vol.js in vol-worker.js, bit for bit with scripts/vol/surface.py on _gen/vol/; 3D vol-surface3d.js; vol.css: the only page with colour: viridis, --call, --put).
- Its day files (_gen/vol/spx-<date>-vols.json, from scripts/vol/build_days.py) hold no prices: per quote the mid's implied vol and the relative spread, per expiry F and D; vol.js and surface.py rebuild bid and ask from them. References: spx-<date>-vols-ref.json. days.json names both files.

## Tests
- node tests/bs.test.mjs, tests/barrier-mc.mjs, tests/backtest.test.mjs, tests/notes.test.mjs and tests/vol.test.mjs pass. Every formula in code is covered (finite differences,
  parity, reference values, PDE, bounds). Each live strategy has its exposure tags for all
  ten Greeks, its breakevens, and one <article> per Greek in GREEKS order.

## Adding a strategy
- Follow docs/strategy-template.md (strategy object in LIVE, copy _template.html, fill
  slots, add tests). Anything needing strategy-specific code is flagged, not written.
