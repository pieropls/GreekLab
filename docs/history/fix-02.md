# GreekLab fix 02: scalable strategy template, Greeks grid, complete Basics

> Save as `docs/fix-02.md`. This file is authored by the team: its content overrides the content rule in `CLAUDE.md` for the text it specifies.

**One keyword: scalability.** Every strategy page must be produced by the same template, filled with content only. Nothing on a strategy page may be hand-built or specific to that strategy except its content slots. If a choice works only for the Long Call, it is the wrong choice.

---

## 1. Global styles (`assets/css/greeklab.css`)

**Width and alignment.**
- Container 1280px. Strategy and Basics pages: sticky TOC 200px on the left, 48px gap, content column 1000px.
- **Text, equations, tables and charts all share the same 1000px column and the same left edge.** No narrower prose column. Display equations stay centered within that column.

**Spacing: fix 01 went too far. Restore some air** with one scale used everywhere:
- Section (`h2`, numbered `01`, `02`...): 64px above, 24px below.
- Subsection (`h3`): 36px above, 12px below.
- Paragraphs and lists: 1em bottom margin. Line-height 1.7.
- Between a chart and what follows: 24px.

**Headings never end with a dot.** Subsection labels are `h3` headings on their own line, with the text starting on the next line (no inline bold labels like "**Payoff.** text").

**Emphasis in body text: italic, not bold.** Bold is reserved for headings and table headers.

**Tables: real tables.** 1px `--line` border on every cell, header row in bold, **no background fills anywhere** (no colored, gray or striped rows), cell padding 8px 12px, left-aligned text, math centered in its cell. One `table` style for the whole site.

**Chart colors: back to a monochrome blue ramp** (consistent with the accent), with a dash pattern as a second cue so curves never depend on shade alone:

| Maturity | Color | Stroke |
|---|---|---|
| 3M | `#A8BCF0` | dashed `6 4`, 2px |
| 1M | `#6E8EEB` | dotted `2 3`, 2px |
| 1W | `#2F5BEA` | solid, 2px |
| 1D | `#0B1F66` | solid, 2.5px |

Default maturities stay **3M and 1W**. The chips remain the legend (swatch shows color and dash).

---

## 2. Basics page: complete the Greeks section

Replace section `04 The Greeks` of `basics/index.html` with the content below (authored, reproduce exactly). Sections 01 to 03 stay, with these two edits: all tables use the new table style, and in `02 Conventions` add this bullet after the desk-units bullet:

- Time derivatives are taken with respect to calendar time $t$, the passage of time. Since $\tau = T - t$, they equal minus the derivative with respect to $\tau$.

### 04 The Greeks

A Greek is a partial derivative of the value $V$ of a position with respect to one input, all others held fixed. It tells you how the value changes when that input moves. The Greeks of a strategy are the sum of the Greeks of its legs.

#### Map of the Greeks

Each cell is the derivative of the row quantity with respect to the column variable.

| | Spot $S$ | Volatility $\sigma$ | Time $t$ |
|---|---|---|---|
| Value $V$ | Delta $\Delta$ | Vega $\nu$ | Theta $\Theta$ |
| Delta $\Delta$ | Gamma $\Gamma$ | Vanna | Charm |
| Vega $\nu$ | Vanna | Volga | Veta |
| Theta $\Theta$ | Charm | Veta | |
| Gamma $\Gamma$ | Speed | Zomma | Color |
| Volga | | Ultima | |
| Charm | | | Parmicharma |

Cross derivatives commute, which is why vanna, charm and veta each appear twice.

#### First order

| Greek | Definition | What it measures |
|---|---|---|
| Delta $\Delta$ | $\dfrac{\partial V}{\partial S}$ | Change in value for a one-unit move in the spot. Also the hedge ratio: the number of shares that offsets the position locally. |
| Vega $\nu$ | $\dfrac{\partial V}{\partial \sigma}$ | Change in value when implied volatility moves. |
| Theta $\Theta$ | $\dfrac{\partial V}{\partial t}$ | Change in value as time passes, all else equal: time decay. |
| Rho $\rho$ | $\dfrac{\partial V}{\partial r}$ | Change in value when the risk-free rate moves. |
| Lambda $\lambda$ | $\dfrac{\partial V}{\partial S}\,\dfrac{S}{V}$ | Percentage change in value for a 1% move in the spot: the leverage of the position. |
| Epsilon $\varepsilon$ | $\dfrac{\partial V}{\partial q}$ | Change in value when the dividend yield moves. |

#### Second order

| Greek | Definition | What it measures |
|---|---|---|
| Gamma $\Gamma$ | $\dfrac{\partial^2 V}{\partial S^2} = \dfrac{\partial \Delta}{\partial S}$ | How fast delta changes with the spot: the convexity of the position. |
| Vanna | $\dfrac{\partial^2 V}{\partial S\,\partial \sigma} = \dfrac{\partial \Delta}{\partial \sigma}$ | How delta changes when volatility moves, or equivalently how vega changes with the spot. |
| Charm | $\dfrac{\partial^2 V}{\partial S\,\partial t} = \dfrac{\partial \Delta}{\partial t}$ | How delta drifts as time passes, with no move in the spot. |
| Volga (vomma) | $\dfrac{\partial^2 V}{\partial \sigma^2} = \dfrac{\partial \nu}{\partial \sigma}$ | Convexity of the value in volatility. |
| Veta | $\dfrac{\partial^2 V}{\partial \sigma\,\partial t} = \dfrac{\partial \nu}{\partial t}$ | How vega changes as time passes. |
| Vera | $\dfrac{\partial^2 V}{\partial \sigma\,\partial r} = \dfrac{\partial \rho}{\partial \sigma}$ | How rho changes when volatility moves. Rarely used. |

#### Third order

| Greek | Definition | What it measures |
|---|---|---|
| Speed | $\dfrac{\partial^3 V}{\partial S^3} = \dfrac{\partial \Gamma}{\partial S}$ | How gamma changes with the spot. |
| Zomma | $\dfrac{\partial^3 V}{\partial S^2\,\partial \sigma} = \dfrac{\partial \Gamma}{\partial \sigma}$ | How gamma changes when volatility moves. |
| Color | $\dfrac{\partial^3 V}{\partial S^2\,\partial t} = \dfrac{\partial \Gamma}{\partial t}$ | How gamma changes as time passes. |
| Ultima | $\dfrac{\partial^3 V}{\partial \sigma^3} = \dfrac{\partial\,\text{volga}}{\partial \sigma}$ | How volga changes when volatility moves. |
| Parmicharma | $\dfrac{\partial^3 V}{\partial S\,\partial t^2} = \dfrac{\partial\,\text{charm}}{\partial t}$ | How charm changes as time passes. |

#### What strategy pages show

Each strategy page shows ten Greeks, in order of importance for trading and hedging: *delta, gamma, vega, theta and rho*, then *vanna, volga, charm, veta and speed*. The others are defined here for completeness.

#### Exposure language

"Long gamma" means $\Gamma > 0$, "short vega" means $\nu < 0$, and so on.

#### Theta pays for gamma

In the Black-Scholes model every position satisfies

$$\Theta + \tfrac12\sigma^2S^2\,\Gamma + rS\,\Delta - rV = 0.$$

For a delta-hedged position, financing aside, the P&L over a short period is approximately $\tfrac12\Gamma\,(\delta S)^2 + \Theta\,\delta t$: gamma earns from moves, theta charges for time. This trade-off is the core of option trading.

---

## 3. Scalable strategy template

### 3.1 Architecture

- **One renderer:** `assets/js/strategy.js` builds every strategy page: TOC, header, section headings and numbering, the payoff plot and its controls, the Greek exposure table, the Greeks grid with all ten charts and the shared controls. It reads the strategy's legs and tags from `CATALOGUE` (`legs.js`).
- **Content only in the page:** `explore/<slug>.html` contains nothing but content slots, in the fixed markup below. Authors write content; they never touch layout or chart code.
- **One list of Greeks** in `assets/js/greeks.js` (new, small): `GREEKS = [delta, gamma, vega, theta, rho, vanna, volga, charm, veta, speed]`, each with `{key, name, symbol, deskUnit, deskScale}`. The grid order, chart units and readouts all come from it.
- **Template file:** create `explore/_template.html` with every slot present and empty, and `docs/strategy-template.md` explaining in a few lines how to add a strategy (add it to `CATALOGUE` with its legs, copy the template, fill the slots).

### 3.2 Content slots (markup contract)

```html
<main class="strategy" data-slug="long-call">
  <section data-slot="definition"> ... </section>
  <section data-slot="payoff"> ... </section>
  <section data-slot="price"> ... <details class="derivation">...</details> </section>
  <section data-slot="after-plot"> optional, e.g. a <details class="derivation"> </section>
  <section data-slot="when"> <ul>...</ul> </section>
  <script type="application/json" data-slot="exposure">[ {"greek":"delta","sign":"+","range":"$(0,1)$","effect":"..."}, ... ]</script>
  <article data-greek="delta"> <div class="formula">$$...$$</div> <p>...</p> <details class="derivation">...</details> </article>
  ... one <article> per Greek in GREEKS, all ten ...
  <section data-slot="notes"> <ul>...</ul> </section>
</main>
```

### 3.3 Rendered page structure (identical for every strategy)

**Header.** Strategy name (h1) and its tags from `CATALOGUE`. Nothing else: no legs line such as `+1 Call(K, T)`.

**01 Introduction**
- `Definition`: slot `definition`.
- `Payoff`: slot `payoff`.
- `Black-Scholes price`: slot `price`.
- `Plot`: **controls above the chart** ($S_0$, $K$, $\sigma$, $r$, $T$ in days, `days passed`, toggle chip `theoretical P&L`), then the chart, then slot `after-plot`. No caption line. Breakeven, strike and max loss are shown only as chart markers, with their values in the marker labels; no separate breakeven/max loss text line.

**02 Tradability**
- `When to use it`: slot `when`.
- `Greek exposure`: a real table built from the `exposure` JSON, for the five first-order trading Greeks (delta, gamma, vega, theta, rho). Columns: `Greek` · `Sign` · `Range` · `Effect`. Sign rendered as `+` in `--pos` green or `−` in `--neg` red, bold. No sentence under the table.

**03 Greeks**
- **One shared control row at the top of the section**, sticky under the header while the section is in view: maturity chips (`3M 1M 1W 1D`, default 3M + 1W), then $K$, $\sigma$, $r$. It drives all ten charts.
- **Two-column grid of ten cards**, in `GREEKS` order: Delta | Gamma, Vega | Theta, Rho | Vanna, Volga | Charm, Veta | Speed. One column below 900px.
- Each card, top to bottom: heading `Delta Δ` (name and symbol, nothing else), the formula from the slot (display math, centered, light 1px frame), the short paragraph from the slot, the chart (Greek vs spot from $0.6K$ to $1.4K$, height 240px, hover readout in desk units), the collapsed derivation.
- Remove the tiles and the "Second-order Greeks" link from fix 01. All ten Greeks are always visible, with the same format.

**04 Practical notes**: slot `notes`.

---

## 4. Math engine and tests

Add to `bs.js` (call and put) and to `GREEKS`:

- **Veta** $= \dfrac{\partial \nu}{\partial t} = S\,N'(d_1)\left(\dfrac{r\,d_1}{\sigma} - \dfrac{1 + d_1 d_2}{2\sqrt{\tau}}\right)$. Desk unit: change in vega (per vol point) per day, i.e. divide by $100 \times 365$. Same for calls and puts (vega is).
- **Speed** $= \dfrac{\partial \Gamma}{\partial S} = -\dfrac{\Gamma}{S}\left(1 + \dfrac{d_1}{\sigma\sqrt{\tau}}\right)$. Desk unit: per 1 of spot. Same for calls and puts.

Tests (`tests/bs.test.mjs`):
- Reference values at $S=K=100$, $\tau=0.25$, $\sigma=0.2$, $r=0.04$: veta $=-38.560355$ (raw, per unit $\sigma$ per year), speed $=-0.00098620$.
- Finite differences on the existing grid: veta against $-\partial\nu/\partial\tau$, speed against $\partial\Gamma/\partial S$.

---

## 5. Long Call content (authored, reproduce exactly)

### `definition`

A call option gives its holder the right, but not the obligation, to buy the underlying at the strike $K$ on the expiry date $T$. The buyer pays a premium $C_0$ today for that right.

### `payoff`

$$\text{Payoff} = (S_T - K)^+, \qquad \text{P\&L}_T = (S_T - K)^+ - C_0 .$$

### `price`

$$C = S\,N(d_1) - Ke^{-r\tau}N(d_2), \qquad d_{1,2} = \frac{\ln(S/K) + \left(r \pm \tfrac12\sigma^2\right)\tau}{\sigma\sqrt{\tau}}.$$

Followed by the existing collapsed derivation *"Derivation: the call price as a risk-neutral expectation"*, unchanged.

### `after-plot`

The existing collapsed derivation *"Why a call is worth more than its intrinsic value"*, unchanged.

### `when`

- You expect the underlying to rise and want that exposure with a loss capped at the premium.
- Versus buying the stock: *leverage*, since the same capital controls more shares, and a *floor on losses*. The price is time decay: if the stock does not move enough, fast enough, the premium erodes.
- You are *long volatility*: the call gains when implied volatility rises, so it is cheapest to buy when implied volatility is low relative to the move you expect.
- Strike choice: an *in-the-money* call behaves like the stock (delta close to 1, little time value); an *out-of-the-money* call is cheaper and more leveraged, but more likely to expire worthless.
- Hedging: a long call adds positive gamma and vega to a book. Desks buy calls to cover short-gamma or short-vega positions, or to cap the loss on a short stock position.

### `exposure`

| Greek | Sign | Range | Effect |
|---|---|---|---|
| Delta | + | $(0,\,1)$ | Gains when the spot rises. |
| Gamma | + | $(0,\,+\infty)$ | Delta rises with the spot; hedged, the position gains from large moves either way. |
| Vega | + | $(0,\,+\infty)$ | Gains when implied volatility rises. |
| Theta | − | $(-\infty,\,0)$ | Loses value as time passes, all else equal. |
| Rho | + | $(0,\,K\tau e^{-r\tau})$ | Gains when rates rise; small for short maturities. |

### Greek cards

Formulas: no `call` subscript, no "For a long call" label. Derivations: existing ones, unchanged, except that the displayed results drop the `call` subscript where it appears in the boxed formula.

| Greek | Formula | Paragraph |
|---|---|---|
| Delta | $\Delta = N(d_1)$ | Between 0 and 1. At the money it is slightly above $\tfrac12$, because $d_1 = \left(\frac{r}{\sigma}+\frac{\sigma}{2}\right)\sqrt{\tau} > 0$ when $S=K$. As expiry approaches it sharpens into a step: 1 if $S>K$, 0 if $S<K$. Higher volatility flattens the curve. To hedge one long call, sell $\Delta$ shares. |
| Gamma | $\Gamma = \dfrac{N'(d_1)}{S\sigma\sqrt{\tau}}$ | Positive and peaked around the strike. Near the money it explodes as expiry approaches: short-dated at-the-money options carry the most convexity. Calls and puts with the same strike and maturity have the same gamma. |
| Vega | $\nu = S\sqrt{\tau}\,N'(d_1)$ | Positive, largest near the money, and growing with $\sqrt{\tau}$: unlike gamma, long-dated options carry the most vega. |
| Theta | $\Theta = -\dfrac{S\sigma\,N'(d_1)}{2\sqrt{\tau}} - rKe^{-r\tau}N(d_2)$ | Always negative for a call on a non-dividend-paying stock. At the money the decay accelerates as expiry approaches. A delta-hedged long call pays theta every day and earns it back only if the stock moves enough. |
| Rho | $\rho = K\tau\,e^{-r\tau}N(d_2)$ | Positive: a higher rate lowers the present value of the strike you will pay. Small for short-dated options, it matters mainly for long-dated ones. |
| Vanna | $\text{vanna} = -\dfrac{N'(d_1)\,d_2}{\sigma}$ | How delta reacts to a move in volatility. It matters whenever spot and volatility move together, as they do for equity indices. |
| Volga | $\text{volga} = \nu\,\dfrac{d_1 d_2}{\sigma}$ | Close to zero at the money and positive out of the money: an out-of-the-money call gains more from large volatility moves than vega alone suggests. |
| Charm | $\text{charm} = -N'(d_1)\,\dfrac{2r\tau - d_2\,\sigma\sqrt{\tau}}{2\tau\,\sigma\sqrt{\tau}}$ | How much delta drifts overnight with no move in the spot: toward 1 if $S>K$, toward 0 if $S<K$, toward $\tfrac12$ exactly at the money. |
| Veta | $\text{veta} = S\,N'(d_1)\left(\dfrac{r\,d_1}{\sigma} - \dfrac{1 + d_1 d_2}{2\sqrt{\tau}}\right)$ | Typically negative: vega shrinks as expiry approaches, so a long call loses volatility exposure every day even if spot and volatility do not move. The effect is strongest near the money. |
| Speed | $\text{speed} = -\dfrac{\Gamma}{S}\left(1 + \dfrac{d_1}{\sigma\sqrt{\tau}}\right)$ | How gamma changes with the spot: positive below the gamma peak, negative above it. It tells a hedger how fast the gamma profile shifts as the spot moves, which matters most for short-dated options near the strike. |

**New derivation: Veta** (collapsed, reproduce exactly)

Differentiate $\nu = S\sqrt{\tau}\,N'(d_1)$ with respect to $\tau$, using the product rule and $N''(x) = -x\,N'(x)$:

$$\frac{\partial \nu}{\partial \tau} = S\left[\frac{N'(d_1)}{2\sqrt{\tau}} + \sqrt{\tau}\,N''(d_1)\frac{\partial d_1}{\partial \tau}\right] = S\,N'(d_1)\left[\frac{1}{2\sqrt{\tau}} - \sqrt{\tau}\,d_1\frac{\partial d_1}{\partial \tau}\right].$$

From the charm derivation, $\dfrac{\partial d_1}{\partial \tau} = \dfrac{2r\tau - d_2\,\sigma\sqrt{\tau}}{2\tau\,\sigma\sqrt{\tau}}$, so

$$\sqrt{\tau}\,d_1\frac{\partial d_1}{\partial \tau} = \frac{d_1\left(2r\tau - d_2\,\sigma\sqrt{\tau}\right)}{2\tau\sigma} = \frac{r\,d_1}{\sigma} - \frac{d_1 d_2}{2\sqrt{\tau}}.$$

Substituting:

$$\frac{\partial \nu}{\partial \tau} = S\,N'(d_1)\left[\frac{1 + d_1 d_2}{2\sqrt{\tau}} - \frac{r\,d_1}{\sigma}\right].$$

Since $\tau = T - t$:

$$\text{veta} = \frac{\partial \nu}{\partial t} = -\frac{\partial \nu}{\partial \tau} = S\,N'(d_1)\left(\frac{r\,d_1}{\sigma} - \frac{1 + d_1 d_2}{2\sqrt{\tau}}\right). \qquad\blacksquare$$

**New derivation: Speed** (collapsed, reproduce exactly)

Write $\Gamma = \dfrac{N'(d_1)}{S\sigma\sqrt{\tau}}$ and differentiate with respect to $S$. Both the numerator (through $d_1$) and the denominator depend on $S$:

$$\frac{\partial \Gamma}{\partial S} = \frac{N''(d_1)}{S\sigma\sqrt{\tau}}\,\frac{\partial d_1}{\partial S} - \frac{N'(d_1)}{S^2\sigma\sqrt{\tau}}.$$

With $N''(d_1) = -d_1N'(d_1)$ and $\dfrac{\partial d_1}{\partial S} = \dfrac{1}{S\sigma\sqrt{\tau}}$:

$$\frac{\partial \Gamma}{\partial S} = -\frac{d_1\,N'(d_1)}{S^2\sigma^2\tau} - \frac{N'(d_1)}{S^2\sigma\sqrt{\tau}} = -\frac{N'(d_1)}{S^2\sigma\sqrt{\tau}}\left(1 + \frac{d_1}{\sigma\sqrt{\tau}}\right).$$

Since $\dfrac{N'(d_1)}{S\sigma\sqrt{\tau}} = \Gamma$:

$$\text{speed} = -\frac{\Gamma}{S}\left(1 + \frac{d_1}{\sigma\sqrt{\tau}}\right). \qquad\blacksquare$$

Speed is zero where $d_1 = -\sigma\sqrt{\tau}$, which is exactly where gamma peaks in $S$.

### `notes`

- *Implied volatility crush.* Implied volatility typically rises into a scheduled event (earnings, a central bank meeting) and falls once the uncertainty is resolved. A call bought before the event can lose money even if the stock rises: the loss on vega, about $\nu\,\delta\sigma$, can exceed the gain on delta, about $\Delta\,\delta S$.
- *Early exercise.* An American call on a non-dividend-paying stock is never exercised early: selling it is always worth at least as much as exercising it (see *Why a call is worth more than its intrinsic value*), so its price equals the European price. With discrete dividends, exercising just before an ex-dividend date can be optimal, when the dividend exceeds the interest earned on the strike until expiry.
- *Dividends.* With a continuous dividend yield $q$, the price becomes $C = Se^{-q\tau}N(d_1) - Ke^{-r\tau}N(d_2)$, with $r$ replaced by $r-q$ in $d_1$ and $d_2$, and delta becomes $e^{-q\tau}N(d_1)$. Dividends lower the forward price, and therefore the value of the call.
- *Costs.* Option bid-ask spreads are wide relative to the premium, especially out of the money and at short maturities. The breakeven on the plot ignores them: the true breakeven is the strike plus the premium paid at the ask.

---

## 6. Update `CLAUDE.md`

Replace the strategy-page rules added in fix 01 with:

```
- Scalability first: every strategy page is rendered by assets/js/strategy.js from content
  slots in explore/<slug>.html (contract in docs/fix-02.md, section 3.2). No per-strategy
  layout or chart code. New strategy = CATALOGUE entry with legs + copy of _template.html.
- Strategy page order: Introduction (Definition, Payoff, Black-Scholes price, Plot) ·
  Tradability (When to use it, Greek exposure table) · Greeks (10 cards, 2-column grid,
  shared sticky controls) · Practical notes.
- The ten Greeks and their order come from GREEKS in assets/js/greeks.js.
- Text, equations, tables and charts share one 1000px column and one left edge.
- Headings never end with a dot. Body emphasis in italic, never bold.
- Tables: borders on every cell, bold header, no background fills.
- Maturity curves: blue ramp with dash patterns (fix-02 section 1). Default 3M + 1W.
```

## 7. Acceptance checklist

- [ ] Basics: map of the Greeks, first/second/third-order tables, "What strategy pages show", time-derivative convention bullet. All tables bordered, no fills.
- [ ] Text, equations, tables and charts aligned on one 1000px column; spacing per Section 1.
- [ ] `strategy.js` renders the Long Call entirely from slots; `_template.html` and `docs/strategy-template.md` exist.
- [ ] Long Call header: name and tags only.
- [ ] Introduction has four subsections (Definition, Payoff, Black-Scholes price, Plot), headings without dots, controls above the plot, no breakeven text line, no caption.
- [ ] Greek exposure is a real table with colored signs and ranges, no sentence after it.
- [ ] Greeks: ten cards in a 2-column grid, shared sticky controls, blue ramp with dashes, defaults 3M + 1W.
- [ ] Practical notes use italic lead words.
- [ ] Tests pass, including veta and speed.
