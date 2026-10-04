# GreekLab

**The options desk, explained.**

GreekLab is an interactive options manual, built as a static HTML site. It explains every option strategy from first principles: what it is, how it is priced, what each Greek does and why, with interactive charts and complete, step-by-step derivations behind expandable boxes.

| # | Section | What it covers | Status |
|---|---|---|---|
| 00 | Basics | Conventions, notation and the Greeks, in one place. Start here. | live |
| 01 | Explore | Every strategy a desk trades, explained: payoff, pricing, Greeks, derivations. | Catalogue (45 strategies) + Long Call live |
| 02 | Price | One option, every method: closed form, trees, PDEs, Monte Carlo, Fourier. | in progress |
| 03 | Trade | Build a position, set the rules, and see when it pays and when it doesn't. | in progress |
| 04 | Volatility | Build an implied volatility surface and trade it against the market's. | in progress |

Built by Piero Pelosi, Romain Almeida and Isabella Lai (UC Berkeley MFE '27), under the supervision of Prof. Dmitry Livdan.

GreekLab is a **desktop-only** product: target width 1280px and above. There is no mobile layout and no phone testing; narrower windows only wrap naturally.

## Run locally

No build step, no dependencies. From the repo root:

```sh
python3 -m http.server 8000
```

then open <http://localhost:8000>. (ES modules do not load from `file://`, so a local server is required.)

## Test

```sh
node tests/bs.test.mjs
```

Plain Node, no dependencies. The suite checks the normal cdf to 1e-14, reference values, desk-unit conversions, all ten closed-form Greeks (delta to speed, calls and puts) against central finite differences on a grid of spot, maturity and volatility, put-call parity, the put formula, the identity $S N'(d_1) = K e^{-r\tau} N'(d_2)$, the Black-Scholes PDE, no-arbitrage bounds, expiry limits, strategy aggregation, breakevens and max loss/gain, and the catalogue data.

## Layout

```
index.html                 landing page
basics/index.html          conventions, notation, Black-Scholes, the Greeks (defined once)
explore/index.html         strategy catalogue, rendered from CATALOGUE in legs.js
explore/long-call.html     Long Call: content slots only, rendered by strategy.js
explore/_template.html     empty strategy page: copy it to add a strategy
explore/greek.html         one Greek of one strategy: greek.html?s=<slug>&g=<greek>
price/ trade/ volatility/  placeholders with the chapter plan
assets/css/greeklab.css    design tokens and styles
assets/js/bs.js            Black-Scholes prices and Greeks (pure functions)
assets/js/greeks.js        the ten Greeks shown on strategy pages: order, symbols, desk units
assets/js/legs.js          strategies as legs; price, Greeks, payoff, breakevens, max loss; CATALOGUE
assets/js/strategy.js      renders every strategy page from its content slots
assets/js/greek-page.js    renders every Greek page from the strategy file's <article> slot
assets/js/charts.js        D3 charts: payoff and P&L, Greek tiles, Greek chart, sparkline
assets/js/ui.js            header, control rows, table of contents, tags, KaTeX rendering
vendor/                    D3 v7.9.0, KaTeX 0.16.22 (vendored, with licenses)
assets/fonts/              JetBrains Mono (SIL OFL 1.1)
tests/bs.test.mjs          math test suite
docs/build-brief.md        Phase 1 specification
docs/fix-01.md             fix 01: Basics, catalogue, Long Call restructure, layout
docs/fix-02.md             fix 02: scalable strategy template, Greeks grid, complete Basics
docs/fix-03.md             fix 03: Greek tiles and Greek pages, Basics tables, review items
docs/fix-04.md             fix 04: exposure tags, cleaner charts, no background fills
docs/fix-05.md             fix 05: chart repair, Greek page structure, moneyness tags
docs/fix-06.md             fix 06: Greek page subtitles, closed form box, readout headers
docs/fix-07.md             fix 07: centered derivation toggle, desktop-only
docs/strategy-template.md  how to add a strategy page, and the exposure classifier
docs/screenshots/          visual checks per fix, at 1440px (fixes 05 and 06 also include 375px)
CLAUDE.md                  standing rules for contributors and coding agents
```

## Conventions

- Conventions and notation are defined once, on the Basics page.
- Time in years, 365 days per year: a `T` in days is divided by 365.
- Every element has the page background; the only fills are filled tags, Map of the Greeks cells and slider thumbs. Charts have no background or border; axis titles are the Greek's symbol and `S`, units appear in the hover readout.
- Maturity curves: 3M `#7490E8` dashed, 1M `#2F5BEA` dotted, 1W `#1E3FA8` solid, 1D `#0B1F66` solid; every line at least 3:1 contrast on white.
- Desk units in charts (from `GREEKS`): vega per vol point, theta per calendar day, rho per 1% rate, vanna as change in delta per vol point, volga as change in vega (per vol point) per vol point, charm as change in delta per day, veta as change in vega (per vol point) per day, speed per 1 of spot.
- Strategy pages: Introduction, Tradability, Greeks (ten tiles), Practical notes, all rendered by `strategy.js`. Each tile opens `explore/greek.html?s=<slug>&g=<greek>`, which reads its content from the strategy file, shows exposure tags computed from the legs (`long`, `short`, `long OTM`... from `exposureTags` in `legs.js`), and keeps chart parameters in the URL across the bottom navigation and arrow keys. The exposure table's Sign column comes from the same classifier. To add a strategy, see `docs/strategy-template.md`.
- Educational content is authored by the team. See `CLAUDE.md` before editing any explanation, formula or derivation.
