# GreekLab

**The options desk, explained.**

GreekLab is an interactive options manual, built as a static HTML site. It explains every option strategy from first principles: what it is, how it is priced, what each Greek does and why, with interactive charts and complete, step-by-step derivations behind expandable boxes.

| # | Section | What it covers | Status |
|---|---|---|---|
| 01 | Explore | Every strategy a desk trades, explained: payoff, pricing, Greeks, derivations. | Catalogue + Long Call live |
| 02 | Price | One option, every method: closed form, trees, PDEs, Monte Carlo, Fourier. | in progress |
| 03 | Trade | Build a position, set the rules, and see when it pays and when it doesn't. | in progress |
| 04 | Volatility | Build an implied volatility surface and trade it against the market's. | in progress |

Built by Piero Pelosi, Romain Almeida and Isabella Lai (UC Berkeley MFE '27), under the supervision of Prof. Dmitry Livdan.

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

Plain Node, no dependencies. The suite checks the normal cdf to 1e-14, the worked-example reference values, every closed-form Greek (calls and puts) against central finite differences on a grid of spot, maturity and volatility, put-call parity, the identity $S N'(d_1) = K e^{-r\tau} N'(d_2)$, the Black-Scholes PDE, no-arbitrage bounds, expiry limits, and strategy aggregation.

## Layout

```
index.html                 landing page
explore/index.html         strategy catalogue
explore/long-call.html     reference strategy page (template for all others)
price/ trade/ volatility/  placeholders with the chapter plan
assets/css/greeklab.css    design tokens and styles
assets/js/bs.js            Black-Scholes prices and Greeks (pure functions)
assets/js/legs.js          strategies as lists of legs; aggregate price, Greeks, payoff
assets/js/charts.js        D3 charts: payoff and P&L, Greek chart, sparkline
assets/js/ui.js            header, parameter panel, sliders, KaTeX rendering
vendor/                    D3 v7.9.0, KaTeX 0.16.22 (vendored, with licenses)
assets/fonts/              JetBrains Mono (SIL OFL 1.1)
tests/bs.test.mjs          math test suite
docs/build-brief.md        Phase 1 specification
CLAUDE.md                  standing rules for contributors and coding agents
```

## Conventions

- Black-Scholes, European options, non-dividend-paying stock.
- Time in years, ACT/365: the panel's `T` in days is divided by 365. The default `T = 91.25` days is exactly 0.25 years.
- Desk units in readouts: vega per vol point, theta and charm per calendar day, rho per 1% rate. Raw units are shown alongside.
- Educational content is authored by the team. See `CLAUDE.md` before editing any explanation, formula or derivation.
