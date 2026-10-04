# GreekLab fix 01: Basics section, catalogue, Long Call restructure, layout

> Save as `docs/fix-01.md`. In Claude Code, at the repo root:
> *"Read `docs/fix-01.md` and apply it fully. This file is authored by the team: its content changes override the content rule in CLAUDE.md for the text it specifies. Run the tests and report what changed."*

Goal: the site is too dispersive. Pages are too long, centered in a narrow column with large unused margins, and the Long Call page mixes definitions, conventions and parameters before the user even knows what a call is. This fix makes it **simple and hyper-clear**: definitions live once in a new Basics section, strategy pages become short and scannable, and controls sit directly under the chart they drive.

---

## 1. Global layout (`assets/css/greeklab.css`)

- **Use the screen.** Page container max-width 1200px (was ~960px with a 760px text column). Prose max-width 860px; charts take the full content width.
- **Strategy pages get a sticky table of contents** on the left at ≥1100px: 200px column listing the page's sections (`Introduction`, `Tradability`, `Greeks`, `Practical notes`), current section highlighted on scroll. Content column to its right, up to 940px. Below 1100px the TOC disappears.
- **Tighter vertical rhythm.** Remove the `hr` separators (56px margins each). Sections: 40px top padding, h2 with a small muted number (`01`, `02`...). Paragraph margin 0.8em. Body 15px, line-height 1.6.
- Header height 48px.
- Chart height 320px on desktop, 260px on mobile.
- **Remove the sticky parameter panel** (`.panel`, `createPanel` usage on strategy pages). Controls now live under each chart (Section 5).

## 2. Navigation and landing page

- Nav order: **Basics · Explore · Price · Trade · Volatility** (add `basics` first in `SECTIONS`, `ui.js`).
- Landing: add a card **`00 Basics`**, *"Conventions, notation and the Greeks, in one place. Start here."*, tag `live`. Layout: Basics card full width on top, then the 2×2 grid of the other four.
- Everything else on the landing page stays.

---

## 3. New page: `basics/index.html`

Same design system. Sticky TOC on the left like strategy pages. Content (authored, reproduce exactly):

### Basics

Read this once. Every other page assumes it.

### 01 How to use GreekLab

- **Basics** (this page) defines the conventions, the notation and every Greek, once.
- **Explore** has one page per strategy. Every page follows the same order: *Introduction* (what it is, payoff, price), *Tradability* (when to use it, Greek exposure), *Greeks* (interactive charts), *Practical notes*.
- **Price** shows how an option price is actually computed. **Trade** backtests strategies on real market data. **Volatility** builds and trades volatility surfaces.
- Charts are interactive: change the parameters directly under each chart, hover to read values, click the maturity chips to add or remove curves.
- Derivations are collapsed. Click **Derivation** to open the complete step-by-step proof.
- Tags: `bullish`, `bearish`, `neutral` give the directional view; `long vol`, `short vol` give the volatility view.

### 02 Conventions

Unless a page says otherwise:

- European options on a non-dividend-paying underlying, priced in the Black-Scholes model: the underlying follows a geometric Brownian motion with constant volatility $\sigma$, and the risk-free rate $r$ is constant.
- Rates are continuously compounded. Time is measured in years, with 365 days per year.
- Positions are one option on one unit of the underlying. *Long* means bought, *short* means sold.
- P&L charts ignore the financing of the premium.
- Desk units: **vega per vol point** ($\sigma$ moves by 1%), **theta per calendar day**, **rho per 1% move in $r$**.

**Notation**

| Symbol | Meaning |
|---|---|
| $S$ | spot price of the underlying today |
| $S_T$ | spot price at expiry |
| $K$ | strike |
| $T$, $t$ | expiry date, today |
| $\tau = T - t$ | time to expiry, in years |
| $\sigma$ | volatility, annualized |
| $r$ | risk-free rate, continuously compounded |
| $C$, $P$ | call and put prices |
| $C_0$ | premium paid at inception |
| $N(x)$ | standard normal cumulative distribution function |
| $N'(x) = \frac{1}{\sqrt{2\pi}}e^{-x^2/2}$ | standard normal density |
| $(x)^+ = \max(x, 0)$ | positive part |

### 03 Black-Scholes in one place

$$C = S\,N(d_1) - Ke^{-r\tau}N(d_2), \qquad P = Ke^{-r\tau}N(-d_2) - S\,N(-d_1),$$

$$d_1 = \frac{\ln(S/K) + \left(r + \tfrac12\sigma^2\right)\tau}{\sigma\sqrt{\tau}}, \qquad d_2 = d_1 - \sigma\sqrt{\tau}.$$

**How to read it.** $N(d_2)$ is the risk-neutral probability that the call finishes in the money, so $Ke^{-r\tau}N(d_2)$ is the present value of the strike you expect to pay. $S\,N(d_1)$ is the present value of the stock you expect to receive; $N(d_1)$ is also a probability of finishing in the money, but measured with the stock as numéraire, which is why it is larger than $N(d_2)$.

**Put-call parity.**

$$C - P = S - Ke^{-r\tau}.$$

<details class="derivation"><summary>Derivation</summary>

Compare two portfolios with the same strike $K$ and expiry $T$:

- **A:** long one call, short one put.
- **B:** long one share, borrow $Ke^{-r\tau}$ at the risk-free rate.

At expiry, A pays $(S_T-K)^+ - (K-S_T)^+ = S_T - K$ in every state. B pays $S_T - K$ as well (the share minus the repaid loan). Identical payoffs imply identical prices today, otherwise there is an arbitrage:

$$C - P = S - Ke^{-r\tau}. \qquad\blacksquare$$
</details>

**A useful identity.** Every Greek derivation uses

$$S\,N'(d_1) = Ke^{-r\tau}\,N'(d_2), \qquad \frac{\partial d_1}{\partial S} = \frac{\partial d_2}{\partial S} = \frac{1}{S\sigma\sqrt{\tau}}, \qquad d_1 - d_2 = \sigma\sqrt{\tau}.$$

<details class="derivation"><summary>Derivation</summary>

**Move here, unchanged, the derivation currently under "A useful identity" on the Long Call page.**
</details>

### 04 The Greeks

A Greek is a partial derivative of the value $V$ of a position with respect to one input, all others held fixed. It tells you how the value changes when that input moves. The Greeks of a strategy are the sum of the Greeks of its legs.

**First order**

| Greek | Definition | What it measures |
|---|---|---|
| Delta $\Delta$ | $\dfrac{\partial V}{\partial S}$ | Change in value for a one-unit move in the spot. Also the hedge ratio: the number of shares that offsets the position locally. |
| Gamma $\Gamma$ | $\dfrac{\partial^2 V}{\partial S^2} = \dfrac{\partial \Delta}{\partial S}$ | How fast delta changes with the spot: the convexity of the position. |
| Vega $\nu$ | $\dfrac{\partial V}{\partial \sigma}$ | Change in value when implied volatility moves. |
| Theta $\Theta$ | $\dfrac{\partial V}{\partial t}$ | Change in value as time passes, all else equal: time decay. |
| Rho $\rho$ | $\dfrac{\partial V}{\partial r}$ | Change in value when the risk-free rate moves. |

**Second order**

| Greek | Definition | What it measures |
|---|---|---|
| Vanna | $\dfrac{\partial^2 V}{\partial S\,\partial\sigma} = \dfrac{\partial \Delta}{\partial \sigma}$ | How delta changes when volatility moves (equivalently, how vega changes with the spot). |
| Volga (vomma) | $\dfrac{\partial^2 V}{\partial \sigma^2} = \dfrac{\partial \nu}{\partial \sigma}$ | Convexity of the value in volatility. |
| Charm | $\dfrac{\partial^2 V}{\partial S\,\partial t} = \dfrac{\partial \Delta}{\partial t}$ | How delta drifts as time passes, with no move in the spot. |

**Exposure language.** "Long gamma" means $\Gamma > 0$, "short vega" means $\nu < 0$, and so on.

**Theta pays for gamma.** In the Black-Scholes model every position satisfies

$$\Theta + \tfrac12\sigma^2S^2\,\Gamma + rS\,\Delta - rV = 0.$$

For a delta-hedged position, financing aside, the P&L over a short period is approximately $\tfrac12\Gamma\,(\delta S)^2 + \Theta\,\delta t$: gamma earns from moves, theta charges for time. This trade-off is the core of option trading.

---

## 4. Explore catalogue (`explore/index.html`) and tags

Replace the bullish/bearish/neutral grouping with groups built the way a student learns: **each long position next to its short counterpart.**

Layout: each group is a heading plus a grid of cards (4 per row on desktop, 2 on tablet, 1 on mobile). Card = payoff sparkline + name + tags. Only Long Call is live; others muted with `in progress`.

| Group | Cards, in order (direction tag · vol tag) |
|---|---|
| **Single options** | Long Call (bullish · long vol) · Short Call (bearish · short vol) · Long Put (bearish · long vol) · Short Put (bullish · short vol) |
| **Options with stock** | Covered Call (bullish · short vol) · Protective Put (bullish · long vol) · Collar (bullish) |
| **Vertical spreads** | Long Call Spread (bullish) · Short Call Spread (bearish) · Long Put Spread (bearish) · Short Put Spread (bullish) |
| **Ratio spreads and backspreads** | Call Ratio Spread (neutral · short vol) · Call Backspread (bullish · long vol) · Put Ratio Spread (neutral · short vol) · Put Backspread (bearish · long vol) |
| **Straddles and strangles** | Long Straddle (neutral · long vol) · Short Straddle (neutral · short vol) · Long Strangle (neutral · long vol) · Short Strangle (neutral · short vol) · Long Guts (neutral · long vol) · Short Guts (neutral · short vol) |
| **Butterflies and condors** | Long Call Butterfly (neutral · short vol) · Short Call Butterfly (neutral · long vol) · Long Put Butterfly (neutral · short vol) · Short Put Butterfly (neutral · long vol) · Long Iron Butterfly (neutral · long vol) · Short Iron Butterfly (neutral · short vol) · Long Iron Condor (neutral · long vol) · Short Iron Condor (neutral · short vol) |
| **Calendars and diagonals** | Long Call Calendar (neutral · long vol) · Short Call Calendar (neutral · short vol) · Long Put Calendar (neutral · long vol) · Short Put Calendar (neutral · short vol) · Double Calendar (neutral · long vol) · Diagonal (neutral) |
| **Synthetics and skew** | Long Synthetic (bullish) · Short Synthetic (bearish) · Risk Reversal (bullish) · Seagull (bullish) · Put Spread Collar (bullish) |
| **Light exotics** | Digital Call (bullish) · Digital Put (bearish) · Barrier Call (bullish) · Barrier Put (bearish) · Asian Call (bullish) |

Naming: "Long Iron Butterfly/Condor" buys the body and sells the wings (long vol); "Short" is the classic credit version (short vol).

**Tags** (`.tag` styles, small mono pills):
- Direction, filled: `bullish` background `--pos` (green), `bearish` background `--neg` (red), `neutral` background `--muted` (gray). White text.
- Volatility, outlined: `long vol` / `short vol`, 1px `--ink` border, transparent background.

**Data.** Move the catalogue into one array in `assets/js/legs.js`: `CATALOGUE = [{group, name, slug, dir, vol, live, legs}]`. The catalogue page and the strategy page headers both read tags from it. Define `legs` only for Long Call for now.

---

## 5. Long Call page (`explore/long-call.html`): new structure

**Remove entirely:** the snapshot strip, the "Conventions for the whole page" paragraph, the sticky parameter panel, the "A useful identity" section (moved to Basics), the "Quoting conventions" line (moved to Basics), every "**Definition.** ..." line under the Greeks (definitions live in Basics), the "How to read it" paragraph under Pricing (moved to Basics), the worked example, the related strategies, and the "vs time to expiry" chart view.

**Keep unchanged:** all derivation boxes (content as is), the practical notes.

New page, top to bottom (text below is authored, reproduce exactly):

### Header

**Long Call** · tags `bullish` `long vol` · `+1 Call(K, T)`

### 01 Introduction

**What is a call.** A call option gives its holder the right, but not the obligation, to buy the underlying at the strike $K$ on the expiry date $T$. The buyer pays a premium $C_0$ today for that right.

**Payoff.**

$$\text{Payoff} = (S_T - K)^+, \qquad \text{P\&L}_T = (S_T - K)^+ - C_0 .$$

Breakeven $K + C_0$ · Max loss $C_0$ · Max gain unlimited.

**[Payoff chart]**, then directly under it a single compact control row:

- Sliders with editable numbers: $S_0$ (spot at purchase, default 100), $K$ (100), $\sigma$ (20%), $r$ (4%), $T$ (91 days).
- A `days passed` slider (0 to $T$) that moves the theoretical curve toward expiry.
- A toggle chip `theoretical P&L` (on by default) to show or hide the today curve.
- Chart content as now: P&L at expiry (ink), theoretical P&L today $C(S,\tau) - C_0$ (accent), markers for $K$, breakeven and max loss, green/red fills.

One caption line under the controls, muted: *Before expiry the call is worth more than its payoff. Move "days passed" to watch the curve converge.*

<details class="derivation"><summary>Why a call is worth more than its intrinsic value</summary>
(existing content, unchanged)
</details>

**Price.** (two display equations, nothing else)

$$C = S\,N(d_1) - Ke^{-r\tau}N(d_2), \qquad d_{1,2} = \frac{\ln(S/K) + \left(r \pm \tfrac12\sigma^2\right)\tau}{\sigma\sqrt{\tau}}.$$

<details class="derivation"><summary>Derivation: the call price as a risk-neutral expectation</summary>
(existing content, unchanged)
</details>

### 02 Tradability

**When to use it.**

- You expect the underlying to rise and want that exposure with a loss capped at the premium.
- Versus buying the stock: leverage, since the same capital controls more shares, and a floor on losses. The price is time decay: if the stock does not move enough, fast enough, the premium erodes.
- You are long volatility: the call gains when implied volatility rises, so it is cheapest to buy when implied volatility is low relative to the move you expect.
- Strike choice: an in-the-money call behaves like the stock (delta close to 1, little time value); an out-of-the-money call is cheaper and more leveraged, but more likely to expire worthless.
- Hedging: a long call adds positive gamma and vega to a book. Desks buy calls to cover short-gamma or short-vega positions, or to cap the loss on a short stock position.

**Greek exposure.**

| Greek | Long call | What it means |
|---|---|---|
| $\Delta$ | + (between 0 and 1) | Gains when the spot rises. |
| $\Gamma$ | + | Delta grows as the spot rises; hedged, the position gains from large moves either way. |
| $\nu$ | + | Gains when implied volatility rises. |
| $\Theta$ | − | Loses value every day, all else equal. |
| $\rho$ | + (small) | Gains when rates rise. |

Long delta, gamma and vega, short theta: you pay time decay for convexity and volatility exposure.

### 03 Greeks

**Tiles first, details on click.**

- A row of 5 tiles: **Delta Δ · Gamma Γ · Vega ν · Theta Θ · Rho ρ**. Each tile = name + symbol + a small thumbnail of the Greek vs spot (3M maturity, default parameters, no axes). Clicking a tile opens its panel below the row; clicking another switches; clicking the open one closes it. **Delta is open by default.**
- Below, a muted link **"Second-order Greeks: vanna, volga, charm"** reveals a second row of 3 tiles that behave the same way. Hidden by default.
- Each tile links to its definition: a small `def` link to the matching row in Basics (`basics/#greeks`).

**Open panel content, in order:**

1. Name and boxed closed form (existing boxed equation).
2. One short paragraph, label **For a long call.** (text below).
3. Chart: Greek vs spot, $S$ from $0.6K$ to $1.4K$.
4. Control row under the chart, shared by all Greek panels (switching tiles keeps the values): maturity chips `3M 1M 1W 1D`, then sliders $K$, $\sigma$, $r$.
5. Hover readout (crosshair + values per visible maturity, desk units).
6. Collapsed derivation (existing content, unchanged).

**"For a long call" texts:**

- **Delta.** Between 0 and 1. At the money it is slightly above $\tfrac12$, because $d_1 = \left(\frac{r}{\sigma}+\frac{\sigma}{2}\right)\sqrt{\tau} > 0$ when $S=K$. As expiry approaches it sharpens into a step: 1 if $S>K$, 0 if $S<K$. Higher volatility flattens the curve. To hedge one long call, sell $\Delta$ shares.
- **Gamma.** Positive and peaked around the strike. Near the money it explodes as expiry approaches: short-dated at-the-money options carry the most convexity. Calls and puts with the same strike and maturity have the same gamma.
- **Vega.** Positive, largest near the money, and growing with $\sqrt{\tau}$: unlike gamma, long-dated options carry the most vega.
- **Theta.** Always negative for a call on a non-dividend-paying stock. At the money the decay accelerates as expiry approaches. A delta-hedged long call pays theta every day and earns it back only if the stock moves enough.
- **Rho.** Positive: a higher rate lowers the present value of the strike you will pay. Small for short-dated options, it matters mainly for long-dated ones.
- **Vanna.** How delta reacts to a move in volatility. It matters whenever spot and volatility move together, as they do for equity indices.
- **Volga.** Close to zero at the money and positive out of the money: an out-of-the-money call gains more from large volatility moves than vega alone suggests.
- **Charm.** How much delta drifts overnight with no move in the spot: toward 1 if $S>K$, toward 0 if $S<K$, toward $\tfrac12$ exactly at the money.

**Chart rules (fixes the readability issues):**

- **Colors.** Replace the gray `RAMP` in `charts.js` with distinct, colorblind-safe colors (Okabe-Ito): `3M #0072B2` (blue), `1M #009E73` (green), `1W #E69F00` (orange), `1D #D55E00` (vermillion). Lines 2px.
- **No end-of-line labels.** They collide when curves converge (e.g. delta at 1). The maturity chips are the legend: each chip shows a color swatch, filled when on, outlined when off.
- **Default maturities: `3M` and `1W`.** Two curves show the effect of time clearly while keeping both readable. 1D stays available but off by default, because its spike flattens the other curves.
- **Delete the "vs time to expiry" view** and its ITM/ATM/OTM series.
- Desk units in readouts: vega per vol point, theta per day, rho per 1%, vanna as change in delta per vol point, volga as change in vega (per vol point) per vol point, charm as change in delta per day.

### 04 Practical notes

Existing four bullets, unchanged.

---

## 6. Code changes (summary)

- `ui.js`: add `basics` to `SECTIONS`; replace `createPanel` with a reusable `controlRow(mount, specs, state, onChange)` (same slider and number-input look, one compact row, wraps on mobile); add a small sticky TOC helper (`toc(mount, sections)`, highlights the current section with an IntersectionObserver).
- `charts.js`: payoff chart reads its own control row and adds the `theoretical P&L` toggle; Greek chart: vs-spot only, new palette, chip legend, defaults `3M` + `1W`, no end labels; new `greekTiles(mount, items, onOpen)` drawing thumbnails with the same math.
- `legs.js`: `CATALOGUE` array with groups, tags and `live` flags.
- New `basics/index.html`. Rebuilt `explore/index.html` and `explore/long-call.html`. Landing page card added.
- `tests/bs.test.mjs`: no formula changes; must still pass. Add one test that the put price equals $Ke^{-r\tau}N(-d_2) - SN(-d_1)$ (the Basics formula).
- Update `README.md` (sections) and `CLAUDE.md` (add the rules in Section 7).

## 7. Add to `CLAUDE.md`

```
- Definitions (Greeks, notation, conventions, Black-Scholes, parity, identity) live once,
  in basics/index.html. Strategy pages never redefine them; they link to Basics.
- Strategy page order: Introduction (what it is, payoff + chart, price) · Tradability
  (when to use it, Greek exposure table) · Greeks (tiles, one panel open at a time) ·
  Practical notes. Nothing else.
- Controls sit directly under the chart they drive. No global parameter panels.
- Greek charts: vs spot only. Maturity colors (Okabe-Ito): 3M #0072B2, 1M #009E73,
  1W #E69F00, 1D #D55E00. Chips are the legend; no end-of-line labels. Default 3M + 1W.
- Tags: direction filled (bullish green, bearish red, neutral gray); vol outlined.
- Catalogue groups pair each long position with its short counterpart.
```

## 8. Acceptance checklist

- [ ] Nav shows Basics · Explore · Price · Trade · Volatility on every page.
- [ ] Basics page contains Sections 3.01 to 3.04 exactly, with both derivations collapsed.
- [ ] Explore catalogue shows the 9 groups in order, long/short pairs adjacent, tags colored as specified.
- [ ] Long Call page has exactly 4 sections, in order, with the TOC on the left at ≥1100px.
- [ ] No parameter panel, no snapshot strip, no conventions paragraph, no worked example, no related strategies, no "vs time" view, no "Definition." lines.
- [ ] Payoff chart controls sit under it; `theoretical P&L` toggles the today curve; `days passed` converges it to the payoff.
- [ ] Greek tiles: Delta open by default; second-order row hidden until clicked; one panel open at a time; controls shared across panels.
- [ ] Greek charts use the four distinct colors, default 3M + 1W, chips as legend, no overlapping labels.
- [ ] At 1440×900, Introduction plus Tradability fit in about two screens; the Greeks section with one panel open fits in about one screen.
- [ ] `node tests/bs.test.mjs` passes.
- [ ] No horizontal scroll at 1440px.
