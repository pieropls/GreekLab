# Adding a strategy

Every strategy page is rendered by `assets/js/strategy.js` from the content slots of `vanillas/<slug>.html` (or `exotics/<slug>.html`, section 4), and every Greek page by `assets/js/greek-page.js` from the same file. A new strategy needs **no layout or chart code**: a strategy object in `LIVE`, a filled copy of the template, and its tests. If something would need strategy-specific code, flag it instead of writing it.

## 1. Strategy object

`CATALOGUE` (`assets/js/legs.js`) has two sections: `VANILLA_GROUPS` (40 pages in 8 groups: name, direction tag, vol tag) and `EXOTIC_GROUPS` (24 pages in 5 groups: name and direction; the vol tag is computed from the sign of the engine's vega at S = 100, σ 20%, r 4%, and barrier and note cards get an outlined grey tag, the barrier's regime or `capital at risk`). Each entry carries its `section`, the folder of its page. A new page goes into its group, and its strategy object into `LIVE`, keyed by its slug:

```js
const LIVE = {
  'long-call': { legs: LONG_CALL.legs },
  'covered-call': { legs: [{ type: 'call', side: -1, K: 105, T: 0.25, qty: 1 }], stock: 1 },
  'long-call-spread': { legs: [{ type: 'call', side: +1, K: 95, T: 0.25, qty: 1 }, { type: 'call', side: -1, K: 105, T: 0.25, qty: 1 }] },
};
```

- `legs`: `type` is `call` or `put`; `side` is `+1` (bought) or `-1` (sold); `qty` is the number of options (2 for the leg sold twice in a 1×2 ratio spread). Several legs may share a strike (a straddle). Write them at the reference strikes (around 100) and maturity `T = 0.25`.
- `T` may differ between legs (calendars, diagonals): the earliest is the near expiry $T_1$. Write near legs at `T = 0.25` and far legs at `T = 0.5`.
- `style` (optional, default `'vanilla'`): `'digital'` (with `Q`, the cash paid in the money), `'barrier'` (with `dir: 'down' | 'up'`, `knock: 'out' | 'in'` and `H`; section 4) or `'asian'` (geometric average over the remaining life; call only). The leg keeps its `type`, so moneyness and tags work as for vanilla legs. Prices and Greeks are the closed forms of `bs.js` (`digitalPrice`, `barrierPrice`, `asianPrice` and their `…Greeks`).
- A leg `{ type: 'bond', side, face, T, qty }` is a zero-coupon bond paying `face` at `T`: value $\text{face}\,e^{-r\tau}$, theta $r\,\text{face}\,e^{-r\tau}$, rho $-\tau\,\text{face}\,e^{-r\tau}$, every other Greek 0. It has no strike and is not an option leg (strikes, zones and the single-option rule ignore it).
- `notional` on an option leg gives it the quantity `notional / K`, also when its strike is moved (structured notes: `100 / K`).
- Notes (`notional: 100`, the price paid, and `coupon`) are quoted in percent of a notional of 100: the payoff plot shows the value (y title `value (% of notional)`) against the price paid, 100, and the markers are those of the P&L, payoff minus 100.
- `chips` (optional): the maturity chips of the Greek pages, default `3M 1M 1W 1D`; the reverse convertibles use `1Y 6M 3M 1M`, the autocalls none. The chips take the four maturity styles in order; the first and third are on by default, the first is the tiles' maturity, and the classifier uses the first and third.
- An autocall has `legs: []`, a contract `autocall` (`assets/js/mc.js`) and `greeks`, the five Greeks of its pages (section 4).
- `stock` (optional): the number of shares held. A share adds 1 to delta and nothing to the other Greeks; price, payoff, breakevens, max loss and max gain include it.
- `CATALOGUE` entries expose `strategy`, `{ name, legs, stock? }` (or `null` when not live). Every consumer (strategy page, Greek pages, tiles, catalogue sparkline, tests) uses `entry.strategy` and never rebuilds it from the legs.

## 2. Page

Copy `vanillas/_template.html` to `vanillas/<slug>.html` (an exotic: `exotics/_template.html` to `exotics/<slug>.html`), then set `data-slug="<slug>"`, the `<title>` (`<Name> · Vanillas · GreekLab`, or `· Exotics ·`) and the meta description. The catalogue links to `<slug>.html` as soon as the strategy is in `LIVE`.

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

**One layout for every page**, vanilla or exotic, rendered by one code path (`strategy.js`): breadcrumb (`Vanillas / <Name>` or `Exotics / <Name>`, linking to the section index), title and tags, then the sections, numbered in the order shown:

1. **Introduction:** Definition · Term sheet (only with a `termsheet` slot) · Payoff · the price heading (*Black-Scholes price*, or *Monte Carlo price* when the strategy is an autocall) with the `price` slot · Plot, then the `after-plot` slot.
2. **Tradability:** When to use it · Greek exposure, then the `exposure-note` slot.
3. **Greeks:** the tiles (ten, or five on an autocall).
4. **Replication:** only on pages with a `replication` slot: its text, then the replication chart.
5. **Practical notes:** the `notes` slot.

A page without Replication numbers its sections 01 to 04. Pages differ only by the slots they have and by their strategy object (an autocall, a barrier), never by their section.

| Slot | Rendered under | Content |
|---|---|---|
| `definition` | 01 Introduction · Definition | `p.def-lead` ("A <name>:"), `ul.def-legs` (what the position is made of: holds, buys, sells, financed by, capped by, then the strike and expiry structure), one `p` on cost and intuition, optional `p.def-same` for a parity equivalent. Single options: one or two paragraphs. |
| `payoff` | Payoff | Display equation(s). |
| `termsheet` (JSON) | Term sheet | Structured notes only. `[[label, value], ...]`: two columns, no header, label muted. `S_T` is written with a subscript, `^+` as a superscript; `{regime}` is a computed value. |
| `price` | Black-Scholes price (Monte Carlo price on an autocall) | Display equation(s), then a collapsed derivation. |
| `after-plot` | Plot, under the chart | Optional; usually a collapsed derivation. |
| `when` | 02 Tradability · When to use it | `<ul>` of short bullets. |
| `exposure` (JSON) | Greek exposure table | `greek`, `range`, `effect` for delta, gamma, vega, theta, rho. No `sign`: it is computed. |
| `exposure-note` | Under the exposure table | Optional muted line. |
| `<article data-greek>` | The Greek page, opened from its tile | `<div class="formula">` with the closed form (display math; no subscripts naming the position, such as `_put` or `_short`: the page title says what the position is), one short `<p>`, one collapsed derivation. Empty parts are skipped. |
| `replication` | Replication | Optional: the replication text; the chart comes from the `replica` JSON (below). |
| `notes` | Practical notes | `<ul>`, each bullet led by an *italic* phrase. |

### Definition format

The Definition of every multi-option or stock page says what the position is made of, as a short list in plain words, then the prose on cost and intuition, then, on a few pages, one muted *Same as* line. The single-option pages define the instrument itself and keep one or two paragraphs. Vocabulary of the list: *holds* the share; *buys* what is bought; *sells* what is sold; *financed by* the legs sold to pay for what is bought; *capped by* the legs bought to cap the loss of what is sold; a last item gives the strike and expiry structure (same expiry, same strike, near and far dates). Example:

```html
<section data-slot="definition">
<p class="def-lead">A seagull:</p>
<ul class="def-legs">
<li>buys a call spread: long a call at $K_2$, short a call at $K_3 &gt; K_2$</li>
<li>financed by a short put at $K_1 &lt; K_2$</li>
<li>same expiry</li>
</ul>
<p>You pay $D_0 = C_0(K_2) - C_0(K_3) - P_0(K_1)$, small or zero, for a capped upside and an open downside below $K_1$.</p>
<p class="def-same">Add a bond paying $K_2$ at expiry and it becomes the <a href="put-spread-collar.html">put spread collar</a> on the same strikes, by put-call parity.</p>
</section>
```

### Catalogue card

Both catalogues (Vanillas and Exotics) show one card per structure, from `sectionCards(section)` in `legs.js`, drawn by `catalogueCards` in `charts.js`. A mirror pair is named `Long X` / `Short X` in the same group and becomes one card `X` automatically, with a Long (green) and a Short (red) button. Any other pair goes in `NAMED_PAIRS`, with its card name and the two labels. Anything else is a single card with an Open (grey) button. A group may carry a note (third element of its `GROUPS` row), shown muted under its heading; an entry may carry `{ rare: true }` (fourth element), which adds the outlined `rarely traded` tag after the card's name and on the page header. No code changes for a new page.

## 4. Exotic pages

Exotic pages use the layout of section 3, like the vanilla pages. The digital, barrier and note pages have a `replication` slot and its `replica` JSON (the Asians have none: their closed form is a pricing shortcut, in the price derivation); the structured notes also have a `termsheet`.

**Replica JSON** (`assets/js/replica.js`, drawn by `replicationChart` in `assets/js/charts.js`). Replication is said in words in the slot (what the product is, why the replica is not perfect, what desks do); the chart under it shows the product and its replica on top of each other, on a fixed market of its own (no σ, r, S or T sliders: those stay in the Plot of section 01):

```json
{
  "title": "Digital call",
  "of": "long-digital-call",
  "market": { "S0": 100, "sigma": 0.2, "r": 0.04 },
  "views": ["payoff", "value"],
  "x": [80, 120],
  "product": { "label": "digital call", "payoff": "..." },
  "replica": { "label": "call spread", "instruments": [{ "type": "call", "K": "K1", "qty": "Q / h" }, { "type": "call", "K": "K2", "qty": "-Q / h" }] },
  "controls": [{ "key": "K1", "label": "K₁", "title": "lower strike of the spread", "min": 80, "max": 120, "step": 0.5, "value": 98 }, { "key": "K2", "...": "..." }],
  "let": { "h": "K2 - K1" },
  "readout": "h = {h}, size Q/h = {Q / h} per leg",
  "presets": [{ "label": "Overhedge", "set": { "K1": "K - h", "K2": "K" } }, { "label": "r = 0", "set": { "r": "0" } }],
  "default": "Overhedge",
  "caption": "..."
}
```

- `market`: the fixed market (`S0`, `sigma`, `r`); `T` is the product's own maturity. A caption line above the chart lists them with the product's terms (`<title> fixed: K = 100, pays Q = 10, 3 months, σ = 20%, r = 4%.`); `caption` replaces that line.
- `of` (optional): the product is that page's strategy instead of the page's own (a short page shows its long twin's chart).
- `views`: `payoff` (at the product's expiry, against S_T) and/or `value` (today, against S, from the engine); with both, a `Payoff | Value` switch, the first one shown. On a barrier product both are drawn on the live side of the barrier, up to the barrier. `x` (optional) is the spot range, by default the payoff plot's.
- `product`: its `label` (legend chip), and optionally `payoff`, an expression in `S` that replaces the engine's payoff (the autocalls' capital redemption).
- `replica`: its `label` and `instruments`: `{type: 'bond', face}`, `{type: 'share'}`, `{type: 'call' | 'put', K, sigma?, q?}` (own volatility and dividend yield), `{type: 'digital', option, K, Q}`, `{type: 'knock-out' | 'knock-in', option, dir, K, H}`, each with `qty`. An instrument with a `label` is also drawn on its own, in `#C9C9C4` (the pieces of a parity identity), at its size `|qty|`.
- `controls` (optional): the replica's own sliders, kept in increasing order at least one step apart; `let` defines names from them; `readout` is a line under the controls, `{expression}` replaced by its value.
- `presets` (optional): chips that set controls or market values (`set`, expressions evaluated before any change, so `h` is kept); a chip is on when the state already is its preset. `default` names the preset applied on load.
- Every parameter is a number or arithmetic in `K` (or `K1`…), `H`, `Q`, `c`, `sigma`, `r`, `T`, the controls and the `let` names, with `+ - * / ^`, parentheses, `sqrt` and the comparisons `< <= > >=` (1 or 0).
- Drawing: the product in `--ink` 2px, the replica in `--accent` 2px, the gap between them green (`--pos`, 0.28) where the replica pays or is worth more, red (`--neg`, 0.28) where less. Legend chips as everywhere. With a value view, a line under the controls gives today's values at `S0` (product, replica, difference in its sign colour).

**Computed text:** an element `<span data-live="<name>">` shows a value computed from the current controls: `regime` (`regular` or `reverse`), `fair-coupon` (a note's coupon that makes it worth 100 at issue, `fair coupon 10.33%`), `mc-price` (an autocall's Monte Carlo value with one standard error).

**Greek articles:** `<p class="formula-note">` is a muted line under the formula box (a barrier page's $X_f$ written out); `<p class="formula-line">` inside `<div class="formula">` is a second line in the box (a knock-in's link to its knock-out's Greek page).

**Barriers.** A barrier leg `{type, style: 'barrier', dir, knock, K, H, T}` is priced by one rule for the 16 cases. Knock-out, on the live side ($S > H$ down, $S < H$ up): $V_{\text{out}}(S) = f(S) - (H/S)^{\alpha} f(H^2/S)$ with $\alpha = 2r/\sigma^2 - 1$ (not $2r/\sigma^2$), $f$ the price of the payoff restricted to the live side at expiry:

| Type | Live side | $H < K$ | $H > K$ |
|---|---|---|---|
| call, down | $S_T > H$ | $C(K)$ | $C(H) + (H-K)D_C(H)$ |
| call, up | $S_T < H$ | 0 (worthless) | $C(K) - C(H) - (H-K)D_C(H)$ |
| put, down | $S_T > H$ | $P(K) - P(H) - (K-H)D_P(H)$ | 0 (worthless) |
| put, up | $S_T < H$ | $P(H) + (K-H)D_P(H)$ | $P(K)$ |

with unit cash digitals $D_C = e^{-r\tau}N(d_2)$, $D_P = e^{-r\tau}N(-d_2)$. On the knocked-out side the knock-out is 0 with every Greek 0. Knock-in: vanilla minus knock-out (in-out parity), the vanilla once touched. Greeks: $X_f(S) - X_R$, the reflection terms with $f^*$ and the Greeks of $f$ at $S^* = H^2/S$; at $S^*$, $f$ is evaluated in the form where nothing cancels (put-call parity for the up-and-out call and the down-and-out put), since $(H/S)^{\alpha}$ can be huge. Controls: `H` (title `barrier`) from 50 to 99 for a down barrier, 101 to 150 for an up one, free to cross the strike (the regime tag follows); marker `barrier 90`, `--neg` for a knock-out, `--pos` for a knock-in. Expiry curve: knock-out, the vanilla payoff on the live side and 0 beyond (legend `expiry, barrier never touched`); knock-in, the vanilla payoff dashed on the live side and solid beyond (`expiry, barrier touched`); a note with a knock-in shows both. `tests/barrier-mc.mjs` (run by hand) checks the 16 cases against a Brownian-bridge Monte Carlo.

**Autocalls** (`assets/js/mc.js`, run in `assets/js/mc-worker.js`). Exact simulation of $\ln S$ on the observation dates (capital barrier observed at maturity only), normals from mulberry32 (seed 7) and the Marsaglia polar method, drawn once and reused for every spot, bump and control; 50,000 paths. The worker returns the value and its standard error on 41 spots (50 to 150), the five Greeks by central bumps on the same normals (S ± 1, σ ± 1 vol point, one day later, r ± 1 bp), the outcome statistics and the pieces of the value, and 40 sample paths. The payoff panel (redemption at maturity and value today with a ±2 SE band, simulated paths, outcome bar) replaces the payoff plot; Greek pages show the five Greeks at issue, with σ and r controls only. The module is deliberately small: the Price section will bring a general Monte Carlo engine, which may replace it.

## 5. Computed automatically (never authored)

- **Header and catalogue:** name and direction/vol tags from `CATALOGUE`; the catalogue card with its payoff sparkline (premium paid at `REF_SPOT = 100`, plotted on 0.5m to 1.5m).
- **Strategy page:** section numbering, subsection titles, TOC, the plot and its controls, markers for each strike, each breakeven, and the max loss and max gain when they lie inside the plotted range (all from the strategy object), the exposure table's `Sign` column, and the ten Greek tiles with their thumbnails.
- **Greek pages:** `vanillas/greek.html?s=<slug>&g=<key>` (or `exotics/`) for all ten Greeks: title, exposure tags, definition chip (links to Basics), closed form with its derivation, chart with controls, navigation. Parameters persist in the URL.
- **Strike controls:** one slider per distinct strike of the reference legs (up to four), defaulting to the reference strikes, range 40 to 200, step 1: `K` for one strike; `K₁ … Kₙ` for several, titled `lower strike`, `strike 2`, `strike 3`, `upper strike`. Order is kept: moving a strike onto or past a neighbour pushes the neighbour 1 beyond it. A barrier leg adds an `H` slider (section 4). `withParams(strategy, Ks, T, H)` gives each leg the value of `Ks` at the index of its reference strike, sets barrier levels to `H`, and shifts every maturity by `T − T₀` (`T₀` the earliest reference maturity), so the gap between expiries is kept: the `T` slider and the maturity chips set the near expiry. Greek-page URL parameters: `K` (one strike) or `K1` … `K4`, `H` for a barrier, then `sigma`, `r`, `m`. The payoff plot's `S₀` slider is independent of the strikes (default 100).
- **Several expiries:** the payoff plot shows the value at the near expiry, `valueAtFirstExpiry` (legs expiring at $T_1$ pay their payoff, later legs are priced at their remaining time, σ and r unchanged), labelled `near expiry`, on an $S_{T_1}$ axis. Breakevens, max loss and max gain are then found numerically (20,001 points on $[0, 4\max K]$, bisection to $10^{-8}$, the values at the strikes included); the same numerical method serves digital legs, whose P&L is a step. With one expiry the exact piecewise-linear method is used. An Asian leg puts the expiry curve on a $G_T$ axis.
- **Plot centre:** m is the midpoint of the lowest and the highest strike (the strike itself for one strike). Payoff plot on `spotGrid(m, 0.5m)`, Greek charts on `spotGrid(m, 0.4m)`; tiles and the exposure classifier on `spotGrid(m, 0.4m)` at the reference legs (not the slider values).
- **Marker labels:** strike labels sit at the bottom, left of their line (with several strikes, the highest one's right of it); breakeven labels at the top. In a row, a label that would run into the next one moves to the left of its line. Labels are drawn above every marker line, with a halo in the page colour, so no line runs through text. Where a curve or a max-loss/max-gain line would cross a label, the payoff plot's y-range widens until it clears. The payoff grid includes the strikes, so a peak at a strike (a ratio spread's max gain) is drawn and marked exactly.
- **Exposure tags and Sign column:** one classifier (`exposureTags` and `exposureSign` in `legs.js`):
  0. A Greek identically zero (its largest absolute value over the grid, at both maturities, below $10^{-9}$ times the same Greek's for one long call struck at m, as a synthetic's gamma) is `zero`: a grey outlined tag, Sign `0`, a flat curve on the Greek chart and the tile.
  1. Evaluate the Greek over the plotted spot grid (0.6m to 1.4m) at the reference legs and the default parameters (σ = 20%, r = 4%), for the 3M and 1W maturities (the page's first and third chips: 1Y and 3M for the reverse convertibles). The autocalls are classified on their 41-point Monte Carlo curves at issue, zones split at the contract's levels (`below 60`, `60 to 100`, `above 100`).
  2. Split the grid into zones at the strikes.
  3. In each zone, a sign counts if its share of the zone's area under the curve exceeds 1%: `+`, `−`, or `±` if both.
  4. Where one maturity is mixed, use the other maturity's sign.
  5. An outer zone (below the lowest strike or above the highest) mixed at both maturities is split at the outermost zero crossing of its 3M curve: the part next to the strike keeps the zone name, the far part is `deep ITM` / `deep OTM` (strike zones: `far below K₁` / `far above Kₙ`). Each part is classified again; a part, or a middle zone, still mixed gets no tag.
  6. Merge adjacent zones with the same sign.
  7. Wording: one sign everywhere gives `long` or `short`. If every part except the deep one shares one sign, that sign as a plain tag plus the deep part as an exception (`short`, `long deep ITM`). Otherwise one tag per zone, in increasing spot: desk moneyness when the strategy has one option leg, with or without stock or bonds (the option's moneyness; call: below K is `OTM`, above K is `ITM`; put: the reverse), strike zones otherwise (`below K₁`, `K₁ to K₂`, `above K₂`; with several legs on one strike, as in a straddle, `below K` and `above K`).
  8. Sign column: `+` or `−` when constant; a plain sign with its deep exception (`− · + deep ITM`); otherwise the zones (`+ OTM / − ITM`, `+ below K₁ / − above K₂`).

## 6. Writing conventions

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

## 7. Tests to add (`tests/bs.test.mjs`)

Add an entry to the current batch's table (`B2`, `B3`, …; each entry runs through `checkStrategy`), at $S = S_0 = 100$, $\tau = 0.25$, $\sigma = 0.2$, $r = 0.04$:

- **Legs:** the strategy object, as in `LIVE` (rows `[type, side, K, qty = 1, T = 0.25, extra]`, `extra` holding `style`, `Q`, `H`; plus `stock`).
- **Value and markers:** the value at inception, the breakevens, the max loss and the max gain (`Infinity` when unlimited).
- **Greeks:** the ten Greeks at $S = 100$ in raw units (per unit of spot, $\sigma$, year, $r$), in `GREEKS` order.
- **Parity twin** (if any): its legs (and stock) and the bond $B$, or `bonds: [[B, dt], …]` for bonds paying at the near expiry plus `dt` (a put calendar's bond pair); checked on the test grid to 1e-12 for the value and all ten Greeks.
- **Mirror** (if the page is minus another live page, such as a short position or a backspread): `mirror: '<slug>'`, checked on the grid; `mirrorOf` builds such an entry from its counterpart.
- **Exposure tags:** the expected tags for all ten Greeks, and the Sign cells where zones split.
- **Formulas:** any new formula in `bs.js` with reference values and finite differences.
- **Content contract** (automatic): every live strategy file has exactly one `<article>` per Greek, in `GREEKS` order (the autocalls: their five).
- **Exotic pages** (automatic): term sheet rows, and each replication chart's replica against its product at its market (in-out parity and the notes exact to 1e-8, the put-call symmetry hedges at r = 0, the digitals' overhedge above the digital, the autocalls' capital redemption at expiry).

## 8. Check

```sh
node tests/bs.test.mjs
python3 -m http.server 8000   # open http://localhost:8000/vanillas/<slug>.html
```

Check the strategy page and its Greek pages at 1440px against the Long Call reference: same layout and spacing, no overlapping labels, the strike sliders and markers, breakeven, max-loss and max-gain markers where inside the range. Keep screenshots outside the repo. A wrong or missing slug shows a red message on the page instead of the layout.
