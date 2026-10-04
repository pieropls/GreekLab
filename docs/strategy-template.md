# Adding a strategy

Every strategy page is rendered by `assets/js/strategy.js` from the content slots of `explore/<slug>.html`, and every Greek page by `assets/js/greek-page.js` from the same file. A new strategy needs **no layout or chart code**: legs in `LIVE`, a filled copy of the template, and its tests. If something would need strategy-specific code, flag it instead of writing it.

## 1. Legs

All 45 strategies are already listed in `CATALOGUE` (`assets/js/legs.js`, array `GROUPS`: name, direction tag, vol tag). To make one live, add its legs to `LIVE`, keyed by its slug:

```js
const LIVE = {
  'long-call': LONG_CALL.legs,
  'short-put': [{ type: 'put', side: -1, K: 100, T: 0.25, qty: 1 }],
};
```

- `type` is `call` or `put`; `side` is `+1` (bought) or `-1` (sold); `qty` is the number of options.
- Write legs at the reference strike `K = 100` and maturity `T = 0.25`. The page's `K` and `T` controls rescale every leg in proportion to the first one.
- A stock leg goes in `stock` (number of shares) on the strategy object; see `strategyPrice` in `legs.js`.

## 2. Page

Copy `explore/_template.html` to `explore/<slug>.html`, then set `data-slug="<slug>"`, the `<title>` (`<Name> · GreekLab`) and the meta description. The catalogue links to `<slug>.html` as soon as the legs exist.

## 3. Slots (markup contract)

```html
<main class="strategy" data-slug="<slug>">
  <section data-slot="definition"> ... </section>
  <section data-slot="payoff"> $$...$$ </section>
  <section data-slot="price"> $$...$$ <details class="derivation">...</details> </section>
  <section data-slot="after-plot"> <details class="derivation">...</details> </section>
  <section data-slot="when"> <ul>...</ul> </section>
  <script type="application/json" data-slot="exposure">[{"greek": "delta", "range": "...", "effect": "..."}, ...]</script>
  <article data-greek="delta"> <div class="formula">$$...$$</div> <p>...</p> <details class="derivation">...</details> </article>
  ... one <article> per Greek, in GREEKS order (delta, gamma, vega, theta, rho, vanna, volga, charm, veta, speed) ...
  <section data-slot="notes"> <ul>...</ul> </section>
</main>
```

Content only: no headings, wrappers or scripts inside the slots.

| Slot | Rendered under | Content |
|---|---|---|
| `definition` | 01 Introduction · Definition | One or two paragraphs. |
| `payoff` | Payoff | Display equation(s). |
| `price` | Black-Scholes price | Display equation(s), then a collapsed derivation. |
| `after-plot` | Plot, under the chart | Optional; usually a collapsed derivation. |
| `when` | 02 Tradability · When to use it | `<ul>` of short bullets. |
| `exposure` (JSON) | Greek exposure table | `greek`, `range`, `effect` for delta, gamma, vega, theta, rho. No `sign`: it is computed. |
| `<article data-greek>` | The Greek page, opened from its tile | `<div class="formula">` with the closed form (display math, no subscripts such as `_put` or `_short`: the page title says what the position is), one short `<p>`, one collapsed derivation. Empty parts are skipped. |
| `notes` | 04 Practical notes | `<ul>`, each bullet led by an *italic* phrase. |

## 4. Computed automatically (never authored)

- **Header and catalogue:** name and direction/vol tags from `CATALOGUE`; the catalogue card with its payoff sparkline.
- **Strategy page:** section numbering, subsection titles, TOC, the plot and its controls, markers for each strike, each breakeven, and the max loss and max gain when they lie inside the plotted range (all from the legs), the exposure table's `Sign` column, and the ten Greek tiles with their thumbnails.
- **Greek pages:** `explore/greek.html?s=<slug>&g=<key>` for all ten Greeks: title, exposure tags, definition chip (links to Basics), closed form with its derivation, chart with controls, navigation. Parameters persist in the URL.
- **Exposure tags and Sign column:** one classifier (`exposureTags` and `exposureSign` in `legs.js`):
  1. Evaluate the Greek over the plotted spot grid (0.6K to 1.4K) at the default parameters (σ = 20%, r = 4%), for the 3M and 1W maturities.
  2. Split the grid into zones at the strikes.
  3. In each zone, a sign counts if its share of the zone's area under the curve exceeds 1%: `+`, `−`, or `±` if both.
  4. Where one maturity is mixed, use the other maturity's sign.
  5. An outer zone (below the lowest strike or above the highest) mixed at both maturities is split at the outermost zero crossing of its 3M curve: the part next to the strike keeps the zone name, the far part is `deep ITM` / `deep OTM` (strike zones: `far below K₁` / `far above Kₙ`). Each part is classified again; a part, or a middle zone, still mixed gets no tag.
  6. Merge adjacent zones with the same sign.
  7. Wording: one sign everywhere gives `long` or `short`. If every part except the deep one shares one sign, that sign as a plain tag plus the deep part as an exception (`short`, `long deep ITM`). Otherwise one tag per zone, in increasing spot: desk moneyness for single-option strategies (call: below K is `OTM`, above K is `ITM`; put: the reverse), strike zones otherwise (`below K₁`, `K₁ to K₂`, `above K₂`).
  8. Sign column: `+` or `−` when constant; a plain sign with its deep exception (`− · + deep ITM`); otherwise the zones (`+ OTM / − ITM`).

## 5. Writing conventions

- Math: `$...$` inline, `$$...$$` display (KaTeX). Write `&amp;` for `&` inside HTML.
- Emphasis in body text is italic (`<em>`); bold is for headings and table headers only. Headings never end with a dot; no em dashes.
- Derivations: `<details class="derivation"><summary>Derivation</summary> ... </details>`, complete and step by step, never "it can be shown". Content goes straight after `<summary>`.
- Definitions (notation, conventions, moneyness, the Greeks) live in `basics/index.html`; never redefine them.
- Links to other pages are relative: `long-call.html`, `greek.html?s=long-call&g=delta`.

### Short positions

- The position is worth $V = -C$ (or $V = -P$): every Greek is minus the long position's.
- Each Greek derivation is short but complete: one line from $V = -C$ (or $-P$) to the result, then a link to the full derivation on the long position's Greek page (`greek.html?s=long-call&g=<key>` or `?s=long-put&g=<key>`). Never copy the long derivation.

### Puts

- Put pages derive delta, theta and rho in full, since they differ from the call; vega is derived directly as a check, although it equals the call's. The Greeks identical to the call's are derived from put-call parity.

## 6. Tests to add (`tests/bs.test.mjs`)

- **Exposure tags:** the expected tags of the new strategy for all ten Greeks.
- **Plot markers:** its breakevens (and max loss or max gain where finite), at the reference legs (σ = 20%, r = 4%).
- **Formulas:** any new formula in `bs.js` with reference values and finite differences.
- **Content contract** (automatic): every live strategy file has exactly one `<article>` per Greek, in `GREEKS` order.

## 7. Check

```sh
node tests/bs.test.mjs
python3 -m http.server 8000   # open http://localhost:8000/explore/<slug>.html
```

Check the strategy page and its Greek pages at 1440px against the Long Call reference; save screenshots to `docs/screenshots/<batch-name>/`. A wrong or missing slug shows a red message on the page instead of the layout.
