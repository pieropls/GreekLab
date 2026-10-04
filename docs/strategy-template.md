# Adding a strategy page

Every strategy page is rendered by `assets/js/strategy.js` from content slots, and every Greek page by `assets/js/greek-page.js` from the same file. A new strategy needs **no layout or chart code**: a catalogue entry with legs, and a filled copy of the template.

## 1. Legs

All 45 strategies are already listed in `CATALOGUE` (`assets/js/legs.js`, array `GROUPS`: name, direction tag, vol tag). To make one live, add its legs to `LIVE`, keyed by its slug:

```js
const LIVE = {
  'long-call': LONG_CALL.legs,
  'short-put': [{ type: 'put', side: -1, K: 100, T: 0.25, qty: 1 }],
};
```

Write legs at the reference strike `K = 100` and maturity `T = 0.25`. The page's `K` and `T` controls rescale every leg in proportion to the first one. Stock legs go in `stock` on the strategy (see `legs.js`).

Header, tags, plot, breakevens, max loss, the ten Greek tiles, the ten Greek pages and their exposure tags (`long vanna · S < K`, ...) are all computed from these legs. Never write exposure tags by hand.

## 2. Page

Copy `explore/_template.html` to `explore/<slug>.html`, then set `data-slug="<slug>"`, the `<title>` and the meta description. The catalogue links to `<slug>.html` automatically once the legs exist.

## 3. Slots

Fill the slots with content only. Do not add headings, wrappers or scripts: section titles, numbering, subsection headings, the TOC, the plot and its controls, the exposure table and the Greek tiles are generated.

| Slot | Rendered under | Content |
|---|---|---|
| `definition` | 01 Introduction · Definition | One or two paragraphs. |
| `payoff` | Payoff | Display equation(s) `$$...$$`. |
| `price` | Black-Scholes price | Display equation(s), then a collapsed derivation. |
| `after-plot` | Plot, under the chart | Optional, usually a collapsed derivation. |
| `when` | 02 Tradability · When to use it | `<ul>` of short bullets. |
| `exposure` (JSON) | Greek exposure table | `[{"greek", "sign", "range", "effect"}]` for delta, gamma, vega, theta, rho. `sign` is `+` or `−`. |
| `<article data-greek="key">` | Greek page `explore/greek.html?s=<slug>&g=<key>`, opened from the tile in 03 Greeks | `<div class="formula">$$...$$</div>`, a short `<p>`, a collapsed derivation. One article per key in `GREEKS` (`assets/js/greeks.js`). Empty parts are skipped, so a Greek without a derivation shows none. |
| `notes` | 04 Practical notes | `<ul>`, each bullet led by an *italic* phrase. |

Conventions:

- Math: `$...$` inline, `$$...$$` display (KaTeX). Write `&amp;` for `&` inside HTML.
- Emphasis in body text is italic (`<em>`); bold is for headings and table headers only.
- Derivations: `<details class="derivation"><summary>Derivation</summary> ... </details>`, complete and step by step. Content goes straight after `<summary>`.
- Definitions (Greeks, notation, conventions) live in `basics/index.html`; never redefine them on a strategy page.
- Any new formula in `bs.js` needs tests in `tests/bs.test.mjs`.

## 4. Check

```sh
node tests/bs.test.mjs
python3 -m http.server 8000   # open http://localhost:8000/explore/<slug>.html
```

A wrong or missing slug shows a red message on the page instead of the layout. `node tests/bs.test.mjs` also checks that every live strategy file has one `<article>` per Greek, in `GREEKS` order.
