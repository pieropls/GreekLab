# GreekLab

**The options desk, explained.** <https://pieropls.github.io/GreekLab/>

GreekLab is an interactive manual of options: what each product is, how it is priced, what every Greek does and why, with live charts and complete derivations. It then prices one option by every method, tests systematic strategies on real option prices, and builds the volatility surface from market quotes.

## The six sections

| | Section | What it covers |
|---|---|---|
| 00 | Basics | Conventions, notation and the Greeks, in one place. Start here. |
| 01 | Vanillas | Calls and puts, and the strategies built from them. Forty pages, ten Greeks each. |
| 02 | Exotics | Digitals, barriers, averages and structured notes: how each is priced, and how a desk replicates it. |
| 03 | Price | One option, every method: closed form, trees, PDEs, Monte Carlo and Fourier, then barriers and Asians. |
| 04 | Volatility | Recover rates from box spreads, then build the implied volatility surface from raw option quotes, step by step. |
| 05 | Trade | Set up a systematic option strategy one step at a time, the way a desk does, test it on real option prices, and read its P&L as a distribution. |

Vanillas and Exotics are catalogues: one page per product, each with its Greek pages. Price, Volatility and Trade are made of chapters, listed on each section's landing page.

## Run it locally

No build step and no dependency. From the repository root:

```sh
python3 scripts/serve.py          # then open http://localhost:8000
python3 scripts/serve.py 8002     # another port
```

The pages are ES modules, which do not load from `file://`, so a local server is needed. `serve.py` binds to 127.0.0.1 and sends no-store headers, so the browser never mixes old and new modules. The site is written for desktop browsers, 1280 px wide and up, and is checked in Chrome and Safari.

## Data and licences

The repository holds derived data only: no file of raw market quotes.

- **Option prices:** Databento OPRA quotes, one snapshot a day at 15:45 New York, for SPX, NDX and RUT from April 2013. They are reduced, outside the repository, to one implied-volatility surface a day (`_gen/trade/`), to implied volatilities and relative spreads for the two days of the volatility tutorial (`_gen/vol/`), and to the derived values behind the figures of the two notes (`_gen/notes/`). The one exception is a 20-row example: one call and one put at one strike over one month, the first figure of the box-spread note.
- **Rates and index levels:** FRED (the 3-month T-bill, the Treasury constant-maturity yields, the S&P 500 close, the VIX close).
- **The VIX example:** Cboe's published sample computation, reproduced by the tests.
- **Code from others:** D3 7.9.0 (ISC licence) and KaTeX 0.16.22 (MIT licence) in `vendor/`, JetBrains Mono (SIL Open Font Licence 1.1) in `assets/fonts/`, each with its licence file.

## How it is built

A static site: HTML, CSS and vanilla JavaScript modules, D3 for the charts and KaTeX for the mathematics, both vendored. There is no framework and no build step; GitHub Pages serves the `main` branch as it is.

- Every strategy page is rendered by one script (`assets/js/strategy.js`) from the content slots of its HTML file, so all 64 pages share one layout.
- The engines are pure functions with no DOM: Black-Scholes (`bs.js`), the strategy legs (`legs.js`), the pricing methods (`price-*.js`), the backtest (`backtest.js`), the surface pipeline (`vol.js`), the KDE (`kde.js`).
- Heavy work runs in Web Workers: the Monte Carlo of the autocalls, the Price chapters, every backtest and the volatility pipeline.
- Data builders (Python and Node) live in `scripts/`; they read the raw data from a folder outside the repository and write `_gen/`.

## Tests

Plain Node, no dependency; each exits with code 1 on a failure.

```sh
node tests/bs.test.mjs         # Black-Scholes and the ten Greeks against finite differences, parity and the PDE; every strategy, its markers and exposure tags; the catalogue; every link and anchor; the header menus
node tests/barrier-mc.mjs      # the 16 barrier formulas against a Brownian-bridge Monte Carlo
node tests/price.test.mjs      # the Price engines (finite differences, trees, Monte Carlo, Fourier) against closed forms and references
node tests/backtest.test.mjs   # the Trade engine on synthetic surfaces and the guide's twelve structures on the SPX history
node tests/notes.test.mjs      # the KDE and the box-spread example of the two notes; the data of their ten figures
node tests/vol.test.mjs        # the volatility pipeline, bit for bit against scripts/vol/surface.py; Cboe's VIX example
```

## Repository layout

```
index.html              the landing page
basics/                 conventions, notation, moneyness, Black-Scholes and the Greeks, defined once
vanillas/, exotics/     the catalogues, one HTML file per product, greek.html for its Greek pages,
                        _template.html for a new one; exotics/barriers.html explains the barriers
price/                  the Price landing and its two chapters (vanillas.html, exotics.html)
volatility/             the Volatility landing, the note on box spreads and the surface tutorial
trade/                  the Trade landing, the guide (guide.html) and the note on P&L distributions
assets/css/             greeklab.css (the design system), and one sheet per larger page
assets/js/              the engines, the charts and the page scripts
assets/fonts/, vendor/  JetBrains Mono, D3 and KaTeX
_gen/                   derived data: trade/ (surfaces), vol/ (the tutorial's days), notes/ (the
                        notes' figures), price/ (reference prices)
scripts/                serve.py, and the data builders (trade/, vol/, notes/, price/)
tests/                  the six test files above
docs/                   strategy-template.md
CLAUDE.md               the standing rules for contributors
trash/                  files no page uses, kept briefly before deletion
```

## Add a strategy

Follow [`docs/strategy-template.md`](docs/strategy-template.md): add the strategy object, copy `_template.html`, fill its slots and add its tests. The rules for content, charts and style are in [`CLAUDE.md`](CLAUDE.md).
