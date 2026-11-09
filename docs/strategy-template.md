# Adding a strategy

Every strategy page is rendered by `assets/js/strategy.js` from the content slots of `vanillas/<slug>.html`, and every Greek page by `assets/js/greek-page.js` from the same file. A new strategy needs **no layout or chart code**: a strategy object in `LIVE`, a filled copy of the template, and its tests. If something would need strategy-specific code, flag it instead of writing it.

## 1. Strategy object

All 45 strategies of `CATALOGUE` (`assets/js/legs.js`, array `GROUPS`: name, direction tag, vol tag) are live. A new strategy goes into `GROUPS`, and its strategy object into `LIVE`, keyed by its slug:

```js
const LIVE = {
  'long-call': { legs: LONG_CALL.legs },
  'covered-call': { legs: [{ type: 'call', side: -1, K: 105, T: 0.25, qty: 1 }], stock: 1 },
  'long-call-spread': { legs: [{ type: 'call', side: +1, K: 95, T: 0.25, qty: 1 }, { type: 'call', side: -1, K: 105, T: 0.25, qty: 1 }] },
};
```

- `legs`: `type` is `call` or `put`; `side` is `+1` (bought) or `-1` (sold); `qty` is the number of options (2 for the leg sold twice in a 1×2 ratio spread). Several legs may share a strike (a straddle). Write them at the reference strikes (around 100) and maturity `T = 0.25`.
- `T` may differ between legs (calendars, diagonals): the earliest is the near expiry $T_1$. Write near legs at `T = 0.25` and far legs at `T = 0.5`.
- `style` (optional, default `'vanilla'`): `'digital'` (with `Q`, the cash paid in the money), `'barrier'` (with `H`; a call is down-and-out with $H < K$, a put up-and-out with $H > K$) or `'asian'` (geometric average over the remaining life; call only). The leg keeps its `type`, so moneyness and tags work as for vanilla legs. Prices and Greeks are the closed forms of `bs.js` (`digitalPrice`, `barrierPrice`, `asianPrice` and their `…Greeks`).
- `stock` (optional): the number of shares held. A share adds 1 to delta and nothing to the other Greeks; price, payoff, breakevens, max loss and max gain include it.
- `CATALOGUE` entries expose `strategy`, `{ name, legs, stock? }` (or `null` when not live). Every consumer (strategy page, Greek pages, tiles, catalogue sparkline, tests) uses `entry.strategy` and never rebuilds it from the legs.

## 2. Page

Copy `vanillas/_template.html` to `vanillas/<slug>.html`, then set `data-slug="<slug>"`, the `<title>` (`<Name> · GreekLab`) and the meta description. The catalogue links to `<slug>.html` as soon as the strategy is in `LIVE`.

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
| `<article data-greek>` | The Greek page, opened from its tile | `<div class="formula">` with the closed form (display math; no subscripts naming the position, such as `_put` or `_short`: the page title says what the position is), one short `<p>`, one collapsed derivation. Empty parts are skipped. |
| `notes` | 04 Practical notes | `<ul>`, each bullet led by an *italic* phrase. |

## 4. Computed automatically (never authored)

- **Header and catalogue:** name and direction/vol tags from `CATALOGUE`; the catalogue card with its payoff sparkline (premium paid at `REF_SPOT = 100`, plotted on 0.5m to 1.5m).
- **Strategy page:** section numbering, subsection titles, TOC, the plot and its controls, markers for each strike, each breakeven, and the max loss and max gain when they lie inside the plotted range (all from the strategy object), the exposure table's `Sign` column, and the ten Greek tiles with their thumbnails.
- **Greek pages:** `vanillas/greek.html?s=<slug>&g=<key>` (or `exotics/`) for all ten Greeks: title, exposure tags, definition chip (links to Basics), closed form with its derivation, chart with controls, navigation. Parameters persist in the URL.
- **Strike controls:** one slider per distinct strike of the reference legs (up to four), defaulting to the reference strikes, range 40 to 200, step 1: `K` for one strike; `K₁ … Kₙ` for several, titled `lower strike`, `strike 2`, `strike 3`, `upper strike`. Order is kept: moving a strike onto or past a neighbour pushes the neighbour 1 beyond it. A barrier leg adds an `H` slider (title `barrier`), kept on the knocked-out side of the strike by the same rule, and a dashed `--neg` marker. `withParams(strategy, Ks, T, H)` gives each leg the value of `Ks` at the index of its reference strike, sets barrier levels to `H`, and shifts every maturity by `T − T₀` (`T₀` the earliest reference maturity), so the gap between expiries is kept: the `T` slider and the maturity chips set the near expiry. Greek-page URL parameters: `K` (one strike) or `K1` … `K4`, `H` for a barrier, then `sigma`, `r`, `m`. The payoff plot's `S₀` slider is independent of the strikes (default 100).
- **Several expiries:** the payoff plot shows the value at the near expiry, `valueAtFirstExpiry` (legs expiring at $T_1$ pay their payoff, later legs are priced at their remaining time, σ and r unchanged), labelled `near expiry`, on an $S_{T_1}$ axis. Breakevens, max loss and max gain are then found numerically (20,001 points on $[0, 4\max K]$, bisection to $10^{-8}$, the values at the strikes included); the same numerical method serves digital legs, whose P&L is a step. With one expiry the exact piecewise-linear method is used. An Asian leg puts the expiry curve on a $G_T$ axis.
- **Plot centre:** m is the midpoint of the lowest and the highest strike (the strike itself for one strike). Payoff plot on `spotGrid(m, 0.5m)`, Greek charts on `spotGrid(m, 0.4m)`; tiles and the exposure classifier on `spotGrid(m, 0.4m)` at the reference legs (not the slider values).
- **Marker labels:** strike labels sit at the bottom, left of their line (with several strikes, the highest one's right of it); breakeven labels at the top. In a row, a label that would run into the next one moves to the left of its line. Labels are drawn above every marker line, with a halo in the page colour, so no line runs through text. Where a curve or a max-loss/max-gain line would cross a label, the payoff plot's y-range widens until it clears. The payoff grid includes the strikes, so a peak at a strike (a ratio spread's max gain) is drawn and marked exactly.
- **Exposure tags and Sign column:** one classifier (`exposureTags` and `exposureSign` in `legs.js`):
  0. A Greek identically zero (its largest absolute value over the grid, at both maturities, below $10^{-9}$ times the same Greek's for one long call struck at m, as a synthetic's gamma) is `zero`: a grey outlined tag, Sign `0`, a flat curve on the Greek chart and the tile.
  1. Evaluate the Greek over the plotted spot grid (0.6m to 1.4m) at the reference legs and the default parameters (σ = 20%, r = 4%), for the 3M and 1W maturities.
  2. Split the grid into zones at the strikes.
  3. In each zone, a sign counts if its share of the zone's area under the curve exceeds 1%: `+`, `−`, or `±` if both.
  4. Where one maturity is mixed, use the other maturity's sign.
  5. An outer zone (below the lowest strike or above the highest) mixed at both maturities is split at the outermost zero crossing of its 3M curve: the part next to the strike keeps the zone name, the far part is `deep ITM` / `deep OTM` (strike zones: `far below K₁` / `far above Kₙ`). Each part is classified again; a part, or a middle zone, still mixed gets no tag.
  6. Merge adjacent zones with the same sign.
  7. Wording: one sign everywhere gives `long` or `short`. If every part except the deep one shares one sign, that sign as a plain tag plus the deep part as an exception (`short`, `long deep ITM`). Otherwise one tag per zone, in increasing spot: desk moneyness when the strategy has one option leg, with or without stock (the option's moneyness; call: below K is `OTM`, above K is `ITM`; put: the reverse), strike zones otherwise (`below K₁`, `K₁ to K₂`, `above K₂`; with several legs on one strike, as in a straddle, `below K` and `above K`).
  8. Sign column: `+` or `−` when constant; a plain sign with its deep exception (`− · + deep ITM`); otherwise the zones (`+ OTM / − ITM`, `+ below K₁ / − above K₂`).

## 5. Writing conventions

- Math: `$...$` inline, `$$...$$` display (KaTeX). Write `&amp;` for `&` inside HTML, including the `&` of an `aligned` environment.
- Emphasis in body text is italic (`<em>`); bold is for headings and table headers only. Headings never end with a dot; no em dashes.
- Derivations: `<details class="derivation"><summary>Derivation</summary> ... </details>`, complete and step by step, never "it can be shown". Content goes straight after `<summary>`.
- Definitions (notation, conventions, moneyness, the Greeks, the Greeks of a share and of a bond) live in `basics/index.html`; never redefine them.
- Links to other pages are relative: `long-call.html`, `greek.html?s=long-call&amp;g=delta`. Links to multi-strike Greek pages open at the default strikes.

### Short positions

- The position is worth $V = -C$ (or $V = -P$, or minus a combination): every Greek is minus the long position's.
- Each Greek derivation is short but complete: one line from $V$ to the result, then a link to the full derivation on the long position's Greek page (`greek.html?s=long-call&amp;g=<key>`, `?s=long-put&amp;g=<key>`, `?s=long-call-spread&amp;g=<key>`). Never copy the long derivation.

### Puts

- Put pages derive delta, theta and rho in full, since they differ from the call; vega is derived directly as a check, although it equals the call's. The Greeks identical to the call's are derived from put-call parity.

### Several legs

- Notation (Basics): $K_1 < K_2 < \dots < K_n$, $\tau_1 < \tau_2$ for near and far expiries, $d_{1,2}(K, \tau)$, $C(K)$ and $P(K)$, $C_0(K)$ and $P_0(K)$, the net premium $D_0$, $d_{1,2}^{(i)}$ at the strike $K_i$, and $X_C(K)$, $X_P(K)$ for the Greek $X$ of one long call or put at $K$.
- Price slot: the price, then a second display line `$$d_{1,2}^{(i)} = \dfrac{\ln(S/K_i) + \left(r \pm \tfrac12\sigma^2\right)\tau}{\sigma\sqrt{\tau}}, \qquad i = 1, 2.$$`
- Formula slots: a two-line `aligned` display, line 1 the leg form, line 2 the explicit form, on every page with more than one option leg, including legs on one strike (straddle: $X_C(K) + X_P(K)$, with $d_1$, $d_2$ unindexed). Quantities appear in the leg form: $X_C(K_1) - 2X_C(K_2)$. Second-order Greeks are named in the leg form (`\text{vanna}_C(K_1)`); the subscripts $C$ and $P$ name a leg, so they are allowed. Pages with one option leg (single options, covered call, protective put) stay one line.
- Price slot with one strike and several legs (straddle): the price, then the single-option pages' $d_{1,2}$ expression as a second display line.
- **Explicit forms (line 2), by rule**, and checked against the engine (convert to code, evaluate on a grid of S, τ, σ, r; worst relative error below 1e-10):
  - two legs: the bracket form of the batch-03 pages, legs in the order of the leg form;
  - three or more legs: every put written through parity as a call, a share and a bond, $P(K) = C(K) - S + Ke^{-r\tau}$, so the form is a weighted sum over the calls, the weight vector written after it, plus the constants: $+1$ to delta for each net share, $+\,rBe^{-r\tau}$ to theta and $-\,\tau Be^{-r\tau}$ to rho for the net bond $B$, e.g. $\Gamma = \dfrac{1}{S\sigma\sqrt{\tau}}\sum_i w_i\,N'\big(d_1^{(i)}\big), \quad (w_1, w_2, w_3) = (1, -2, 1)$;
  - legs with different expiries: $d_{1,2}(K, \tau)$ written in full, each leg with its own $\sqrt{\tau_i}$ (sums list $(w_i, K_i, \tau_i)$);
  - the integrands are those of `bs.js` (call: delta $N(d_1)$, theta $-S\sigma N'(d_1)/(2\sqrt\tau) - rKe^{-r\tau}N(d_2)$, …); a formula wider than the formula box is broken in its `aligned` display after a $+$ or $-$, never inside a bracket.
  - The price slot uses the same rule: the leg form, the explicit form, then the $d$ line.

```latex
$$\begin{aligned} \Delta &= \Delta_C(K_1) - \Delta_C(K_2) \\ &= N\big(d_1^{(1)}\big) - N\big(d_1^{(2)}\big) \end{aligned}$$
```

### Combinations (legs, shares, bonds)

- Every Greek derivation is short but complete: the value as a combination of legs, the Greek as the same combination ($X = X_C(K_1) - X_C(K_2)$), the explicit result, and a link to the full derivation of each leg's Greek, with $d_1$ and $d_2$ evaluated at each strike. Never copy a single-option derivation.
- A share contributes 1 to delta and nothing else (say why for each Greek: its value $S$ does not depend on $\sigma$, $t$ or $r$, and it is linear in $S$). A zero-coupon bond paying $B$ contributes $rBe^{-r\tau}$ to theta and $-\tau Be^{-r\tau}$ to rho.
- Parity check: when the position equals another position plus a bond (a covered call is a short put plus a bond paying $K$; a collar is a long call spread plus a bond paying $K_1$), each derivation ends with a *Check* line using that twin: the same Greek, except theta, which adds the bond's $rBe^{-r\tau}$, and rho, which adds $-\tau Be^{-r\tau}$.

## 6. Tests to add (`tests/bs.test.mjs`)

Add an entry to the current batch's table (`B2`, `B3`, …; each entry runs through `checkStrategy`), at $S = S_0 = 100$, $\tau = 0.25$, $\sigma = 0.2$, $r = 0.04$:

- **Legs:** the strategy object, as in `LIVE` (rows `[type, side, K, qty = 1, T = 0.25, extra]`, `extra` holding `style`, `Q`, `H`; plus `stock`).
- **Value and markers:** the value at inception, the breakevens, the max loss and the max gain (`Infinity` when unlimited).
- **Greeks:** the ten Greeks at $S = 100$ in raw units (per unit of spot, $\sigma$, year, $r$), in `GREEKS` order.
- **Parity twin** (if any): its legs (and stock) and the bond $B$, or `bonds: [[B, dt], …]` for bonds paying at the near expiry plus `dt` (a put calendar's bond pair); checked on the test grid to 1e-12 for the value and all ten Greeks.
- **Mirror** (if the page is minus another live page, such as a short position or a backspread): `mirror: '<slug>'`, checked on the grid; `mirrorOf` builds such an entry from its counterpart.
- **Exposure tags:** the expected tags for all ten Greeks, and the Sign cells where zones split.
- **Formulas:** any new formula in `bs.js` with reference values and finite differences.
- **Content contract** (automatic): every live strategy file has exactly one `<article>` per Greek, in `GREEKS` order.

## 7. Check

```sh
node tests/bs.test.mjs
python3 -m http.server 8000   # open http://localhost:8000/vanillas/<slug>.html
```

Check the strategy page and its Greek pages at 1440px against the Long Call reference: same layout and spacing, no overlapping labels, the strike sliders and markers, breakeven, max-loss and max-gain markers where inside the range. Save screenshots to `docs/screenshots/<batch-name>/`. A wrong or missing slug shows a red message on the page instead of the layout.
