# GreekLab

**The options desk, explained.**

**Live site:** <https://pieropls.github.io/GreekLab/>

GreekLab is an interactive options manual, built as a static HTML site. It explains every option strategy from first principles: what it is, how it is priced, what each Greek does and why, with interactive charts and complete, step-by-step derivations behind expandable boxes.

| # | Section | What it covers | Status |
|---|---|---|---|
| 00 | Basics | Conventions, notation and the Greeks, in one place. Start here. | live |
| 01 | Explore | Every strategy a desk trades, explained: payoff, pricing, Greeks, derivations. | Catalogue (45 strategies); single options, options with stock, vertical spreads, ratio spreads and backspreads, straddles and strangles live (21) |
| 02 | Price | One option, every method: closed form, trees, PDEs, Monte Carlo, Fourier. | in progress |
| 03 | Trade | Build a position, set the rules, and see when it pays and when it doesn't. | in progress |
| 04 | Volatility | Build an implied volatility surface and trade it against the market's. | in progress |

Built by Piero Pelosi, Romain Almeida and Isabella Lai (UC Berkeley MFE '27), under the supervision of Prof. Dmitry Livdan.

## Run locally

No build step, no dependencies. From the repo root:

```sh
python3 -m http.server 8000
```

then open `http://localhost:8000` in your browser (ES modules do not load from `file://`, so a local server is required). The link works only while the server above is running on your machine; to browse without it, use the live site. Check pages at 1440px.

## Publish

The site is served by GitHub Pages from `main` (root). Every push to `main` updates it within a minute or two.

## Test

```sh
node tests/bs.test.mjs
```

Plain Node, no dependencies; exits with code 1 on any failure. It covers:

- **Math:** the normal cdf to 1e-14; reference values; desk units; all ten closed-form Greeks (calls and puts) against central finite differences on a grid of spot, maturity and volatility; put-call parity; the identity $S N'(d_1) = K e^{-r\tau} N'(d_2)$; the Black-Scholes PDE; no-arbitrage bounds; expiry limits.
- **Strategies:** aggregation over legs and stock, strikes re-set per distinct strike, breakevens and max loss/gain, exposure tags (expected tags per live strategy, long/short mirror), readout headers; per live strategy of batches 02 and 03, its value, markers, Greeks at S = 100, parity twin or mirror.
- **Content:** the catalogue data; Basics rows agree with `GREEKS`; every live strategy file and the template have one `<article>` per Greek, in order.
- **Links:** every internal `href` and `src` of every page, and the header's section links, resolve relative to the page (so the site works under the Pages subpath).

## Structure

```
index.html                 landing page
basics/index.html          conventions, notation, moneyness, Black-Scholes, the Greeks (defined once)
explore/index.html         strategy catalogue, rendered from CATALOGUE
explore/<slug>.html        one file per live strategy: content slots only
explore/_template.html     empty strategy page: copy it to add a strategy
explore/greek.html         one Greek of one strategy: greek.html?s=<slug>&g=<greek>
price/ trade/ volatility/  placeholders with the chapter plan
assets/css/greeklab.css    design tokens and styles
assets/js/bs.js            Black-Scholes prices and Greeks (pure functions)
assets/js/greeks.js        the ten Greeks: order, symbols, definitions, readout units, desk scales
assets/js/legs.js          CATALOGUE and LIVE strategy objects (legs, stock); price, Greeks, payoff, markers, exposure classifier
assets/js/strategy.js      renders every strategy page from its content slots
assets/js/greek-page.js    renders every Greek page from the strategy file's <article> slot
assets/js/charts.js        D3 charts: payoff and P&L, Greek tiles, Greek chart, sparkline; strike controls
assets/js/ui.js            header, control rows, table of contents, tags, closed-form box, KaTeX
assets/fonts/              JetBrains Mono (SIL OFL 1.1)
vendor/                    D3 v7.9.0, KaTeX 0.16.22 (vendored, with licenses)
tests/bs.test.mjs          test suite
docs/strategy-template.md  how to add a strategy (the authoritative guide)
docs/batch-*.md            current batch specs from the team
docs/history/              build brief, fixes 01 to 08 and past batch specs: how the pages were built
docs/screenshots/<batch>/  visual checks per batch, at 1440px
CLAUDE.md                  standing rules for contributors and coding agents
```

## Conventions

GreekLab is desktop-only (1280px and up). Rules for code, content, charts and style are in `CLAUDE.md`; adding a strategy is described in `docs/strategy-template.md`. Educational content is authored by the team: read `CLAUDE.md` before editing any explanation, formula or derivation.
