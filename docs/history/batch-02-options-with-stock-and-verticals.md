# GreekLab batch 02: Options with stock and Vertical spreads

> Save as `docs/batch-02-options-with-stock-and-verticals.md`. Authored by the team: its content overrides the content rule in `CLAUDE.md` for the text it specifies. The Long Call and the three batch-01 pages are the frozen reference: the seven new strategies must match them in format, level of detail and quality. Part B makes the engine generic for stock legs and several strikes; after Part B, no strategy may need strategy-specific code. If one does, flag it instead of writing it.

This batch runs **unattended overnight**. Section 0 is the run protocol and overrides any habit of asking before acting.

---

## 0. Run protocol (unattended)

1. **Never ask a question and never wait for input.** Nobody is watching. When the spec is ambiguous, take the reading most consistent with the Long Call reference and batch 01, record it under *Decisions* in the progress file, and continue.
2. **Progress file.** `docs/batch-02-progress.md`. If it does not exist, create it with the checklist below. At the start of every session: read it, run `git status` and `git log --oneline -10`, and resume at the first unchecked step.
3. **Interrupted step.** If the working tree has uncommitted changes at the start of a session, a previous session stopped mid-step (usage limit, crash). Check those changes against the spec, finish the step, then commit. Never discard them blindly.
4. **One commit per step,** message `batch-02: <step name>`. Tick the step in the progress file in the same commit. Do not push. Do not modify `scripts/overnight.sh`.
5. **Tests before every commit:** `node tests/bs.test.mjs` must pass. A step is not done until its tests pass.
6. **Blocked step.** If a step cannot be completed without changing authored content or writing strategy-specific code, write the reason under *Blocked* in the progress file, skip to the next step, and continue. Create `docs/batch-02.BLOCKED` (one line: why) only if no remaining step can proceed.
7. **Content errors.** If you believe a formula or sentence in this spec is wrong, reproduce it as written, verify numerically, and flag it in the report. Never change authored content.
8. **End.** After the last step, write `docs/batch-02-report.md` (Section D.7), create an empty `docs/batch-02.DONE`, and commit both.

Progress file template:

```md
# Batch 02 progress

- [ ] A   Map of the Greeks braces, Basics notation
- [ ] B   Engine: stock legs, strike controls, plot centre
- [ ] C1  Covered Call
- [ ] C2  Protective Put
- [ ] C3  Collar
- [ ] C4  Long Call Spread
- [ ] C5  Short Call Spread
- [ ] C6  Long Put Spread
- [ ] C7  Short Put Spread
- [ ] D   Screenshots, docs, report

## Decisions

## Blocked
```

---

## Part A: Map of the Greeks and Basics

### A.1 Map of the Greeks: two brackets

The map is hard to read because nothing says which axis is differentiated. Add two thin brackets around the table:

```
                       with respect to
              ┌───────────────┴───────────────┐
         ┌────────┬───────────┬───────────┬───────────┐
         │        │  Spot S   │ Volatility│  Time t   │
       ┌ ├────────┼───────────┼───────────┼───────────┤
       │ │ V      │   Delta   │   Vega    │   Theta   │
 deriv ┤ │ Δ      │   Gamma   │   Vanna   │   Charm   │
 ative │ │ ...    │           │           │           │
   of  └ └────────┴───────────┴───────────┴───────────┘
```

- **Top bracket** over the three parameter columns only (from the left edge of *Spot* to the right edge of *Time*, not over the first column): a 1px horizontal line with 6px end ticks pointing down toward the table and a 5px centre tick pointing up to the label. Label above the centre tick: `with respect to`. 6px gap between the end ticks and the table.
- **Left bracket** along the body rows only (from the top of the *Value V* row to the bottom of the *Charm* row, not along the header row): a 1px vertical line with 6px end ticks pointing right toward the table and a 5px centre tick pointing left to the label. Label left of the centre tick, rotated to read bottom to top: `derivative of`. 6px gap to the table.
- Style: lines `--muted`, labels JetBrains Mono 11px, `--muted`, letter-spacing 0.04em, lowercase. No fills, no arrows, no other decoration.
- The table keeps the page's left edge and its full width: the left bracket and its label hang in the left margin.
- Pure HTML and CSS, no SVG, no JS. Suggested structure: wrap the table in `<div class="map-frame">`, a CSS grid with a 36px left gutter (negative left margin of 36px) and a 28px top row. Top bracket: a box with `border: 1px solid; border-bottom: 0; height: 6px` and `margin-left` equal to the first column's width (22%), the centre tick as `::after`. Left bracket: a box with `border: 1px solid; border-right: 0; width: 6px`, offset by the header row's height (fix that height in CSS), the centre tick as `::after`.
- The sentence above the map stays as it is.

### A.2 Basics: notation rows

In the Notation table of `basics/index.html`, replace the row `$C_0$ | premium paid at inception` with the rows below, in this order, and add the other rows at the end of the table (reproduce exactly):

| Symbol | Meaning |
|---|---|
| $C_0$, $P_0$ | premiums at inception; $C_0(K)$, $P_0(K)$ when the strike must be named |
| $D_0$ | net premium of a spread: paid by its buyer, received by its seller |
| $S_0$ | spot price at purchase |
| $K_1 < K_2$ | strikes of a strategy with two strikes, lowest first |
| $C(K)$, $P(K)$ | call and put prices at strike $K$ |
| $d_{1,2}^{(i)}$ | $d_1$ and $d_2$ evaluated at the strike $K_i$ |
| $X_C(K)$, $X_P(K)$ | the Greek $X$ of one long call or one long put at strike $K$, e.g. $\Delta_C(K_1)$ |

### A.3 Basics: shares and bonds in the Greeks section

In *05 The Greeks*, after the sentence "The Greeks of a strategy are the sum of the Greeks of its legs.", add (reproduce exactly):

> A share of the underlying has delta 1 and every other Greek 0: its value $S$ does not depend on $\sigma$, $t$ or $r$, and it is linear in $S$. A zero-coupon bond paying $B$ at expiry is worth $Be^{-r\tau}$: its only Greeks are theta, $rBe^{-r\tau}$, and rho, $-\tau Be^{-r\tau}$.

### A.4 Docs

Move `docs/batch-01-single-options.md` to `docs/history/` (`git mv`).

Commit Part A, then check the Basics page at 1440px.

---

## Part B: engine (generic, no strategy-specific code)

Four defects stop the new strategies from rendering correctly today. Fix them in the shared code, so that every future strategy with stock or several strikes works without new code.

### B.1 Stock legs reach every consumer

`LIVE` holds legs only, and `strategy.js` builds `{ name, legs: entry.legs }`, so a stock leg would be silently dropped from the plot, the tiles, the Greek pages and the tags.

- `LIVE` values become strategy objects: `{ legs: [...], stock?: number }`. Existing entries become `{ legs: [...] }`.
- `CATALOGUE` entries expose `strategy` (`{ name, legs, stock }`, or `null` when not live) instead of `legs`. Every consumer (`strategy.js`, `greek-page.js`, catalogue sparklines, tests) uses `entry.strategy`, never rebuilds it from `legs`.
- `strategyPrice`, `strategyGreeks`, `payoffAtExpiry`, `breakevens`, `maxLoss`, `maxGain` already handle `stock`: keep them, and add tests (B.6).

### B.2 One strike control per distinct strike

Today one `K` slider rescales every strike by `K / K₀`, which cannot widen or narrow a spread.

- Replace `withParams(strategy, K, T)` by `withParams(strategy, Ks, T)`, where `Ks` is the array of distinct strikes in increasing order. Each leg takes the value of `Ks` at the index of its reference strike; `T` still rescales every leg's maturity by `T / T₀` as now.
- The controls show one slider per distinct strike of the reference legs, with the reference strikes as defaults: one strike gives `K` (as now); two strikes give `K₁` and `K₂` (title `lower strike`, `upper strike`). Range 40 to 200, step 1, as now.
- Order is kept: moving `K₁` to or above `K₂` pushes `K₂` to `K₁ + 1`, and moving `K₂` to or below `K₁` pushes `K₁` to `K₂ − 1`.
- URL parameters on Greek pages: `K` for one strike; `K1`, `K2` for two. Old links with `K` keep working on single-strike pages.
- Applies to the payoff plot and the Greek charts alike (same control-row component).

### B.3 Plots centred on the strikes

Today the spot grid is centred on the first leg's strike, so a 95/105 spread would be plotted around 95.

- Let $m$ be the midpoint of the lowest and the highest strike (the strike itself for one strike). Payoff plot: `spotGrid(m, 0.5m)`. Greek charts: `spotGrid(m, 0.4m)`. Tiles: `spotGrid(m_ref, 0.4m_ref)` at the reference legs.
- The exposure classifier uses the reference legs (not the slider values) and the grid `spotGrid(m_ref, 0.4 m_ref)`. Its rules are unchanged. For one strike, nothing changes: the batch-01 tags must stay identical.
- The payoff plot's `S₀` slider stays independent of the strikes, default 100.

### B.4 Catalogue sparkline

Today the sparkline prices the strategy at `S = legs[0].K`. Export `REF_SPOT = 100` from `legs.js` and use it as the purchase spot for the sparkline premium; plot it on `[0.5m, 1.5m]`.

### B.5 Must not change

The Long Call, Short Call, Long Put and Short Put pages render exactly as before (screenshot check at 1440px), and every existing test passes unchanged except for the mechanical `legs` to `strategy` rename.

### B.6 Engine tests

- A stock leg adds `qty` to delta and nothing to the other nine Greeks (on the test grid).
- `withParams(spread, [90, 110], T)` moves the 95 legs to 90 and the 105 legs to 110; `withParams(single, [120], T)` moves the strike to 120.
- `breakevens`, `maxLoss`, `maxGain` with a stock leg: the covered-call and protective-put values of D.1.
- Classifier: all batch-01 tags unchanged.

Commit Part B.

---

## Part C: seven strategies

### C.0 Conventions (all seven)

**Legs** (add to `LIVE`; maturity 0.25, quantity 1):

| Slug | Legs | Stock |
|---|---|---|
| `covered-call` | call $K=105$, side −1 | 1 |
| `protective-put` | put $K=95$, side +1 | 1 |
| `collar` | put $K=95$, side +1; call $K=105$, side −1 | 1 |
| `long-call-spread` | call $K=95$, side +1; call $K=105$, side −1 | |
| `short-call-spread` | call $K=95$, side −1; call $K=105$, side +1 | |
| `long-put-spread` | put $K=95$, side −1; put $K=105$, side +1 | |
| `short-put-spread` | put $K=95$, side +1; put $K=105$, side −1 | |

**Combinations.** Greeks add across legs; a share contributes 1 to delta and nothing else; a bond paying $B$ contributes $rBe^{-r\tau}$ to theta and $-\tau Be^{-r\tau}$ to rho (Basics, A.3). Every derivation on these pages is short but complete: the value as a combination of legs, the Greek as the same combination, the explicit result, and a link to the full derivation of each leg's Greek. Never copy a single-option derivation.

**Formula slots, two strikes.** A two-line aligned display: line 1 the leg form, line 2 the explicit form. Example (Long Call Spread, delta):

```latex
$$\begin{aligned} \Delta &= \Delta_C(K_1) - \Delta_C(K_2) \\ &= N\big(d_1^{(1)}\big) - N\big(d_1^{(2)}\big) \end{aligned}$$
```

The leg form of each strategy is given in its section; the explicit forms are in its table. Second-order Greeks use the name in the leg form: $\text{vanna}_C(K_1)$. The subscripts $C$ and $P$ name a leg (Basics notation), not the position, so they are allowed. Formula slots with one strike (Covered Call, Protective Put) are one line, as in batch 01.

**Price slot, two strikes:** the price, then $d_{1,2}^{(i)} = \dfrac{\ln(S/K_i) + \left(r \pm \tfrac12\sigma^2\right)\tau}{\sigma\sqrt{\tau}}$, $i = 1, 2$.

**Parity twins.** Five of the seven positions equal another position plus a bond. Their Greek derivations end with a *Check* line using the twin, as specified per strategy:

| Position | Equals | Bond $B$ |
|---|---|---|
| Covered Call | Short Put at $K$ | $+K$ |
| Protective Put | Long Call at $K$ | $+K$ |
| Collar | Long Call Spread $K_1/K_2$ | $+K_1$ |
| Long Put Spread | Short Call Spread $K_1/K_2$ | $+(K_2-K_1)$ |
| Short Put Spread | Long Call Spread $K_1/K_2$ | $-(K_2-K_1)$ |

**Links.** Relative, with `&amp;` in HTML: `greek.html?s=long-call&amp;g=delta`. Links to multi-strike Greek pages open at the default strikes.

**Computed, not authored:** tags, Sign column, strike, breakeven, max-loss and max-gain markers, tiles, Greek pages. Expected values are in Part D: add each strategy's tests in its own commit.

---

### C.1 Covered Call (`explore/covered-call.html`)

#### `definition`

A covered call is a long position in the underlying $S$ plus a short call on it, struck at $K$, usually above the spot. You receive the premium $C_0$ today and give up the stock's upside above the strike: if the call is exercised, the shares you hold are delivered at $K$.

#### `payoff`

$$\text{Payoff} = S_T - (S_T - K)^+ = \min(S_T,\,K), \qquad \text{P\&L}_T = \min(S_T,\,K) - S_0 + C_0 .$$

#### `price`

$$V = S - C = S\,N(-d_1) + Ke^{-r\tau}N(d_2), \qquad d_{1,2} = \frac{\ln(S/K) + \left(r \pm \tfrac12\sigma^2\right)\tau}{\sigma\sqrt{\tau}}.$$

Derivation box, title *Derivation*:

The position holds one share, worth $S$, and is short one call, worth $-C$, so $V = S - C$. With the call price from the [Long Call](long-call.html) page and $1 - N(d_1) = N(-d_1)$:

$$V = S - S\,N(d_1) + Ke^{-r\tau}N(d_2) = S\,N(-d_1) + Ke^{-r\tau}N(d_2). \qquad\blacksquare$$

#### `after-plot`

Derivation box, title *A covered call is a short put plus a bond*:

By put-call parity (see Basics), $C - P = S - Ke^{-r\tau}$, so

$$S - C = Ke^{-r\tau} - P .$$

Owning the share and selling the call is worth exactly a zero-coupon bond paying $K$ at expiry plus a short put struck at $K$: at expiry both pay $\min(S_T, K)$. The two positions have the same Greeks, except theta and rho, which also carry the bond.

The payoff $\min(S_T, K)$ lies between $0$ and $K$, so at expiry

$$\text{Max gain} = K - S_0 + C_0, \qquad \text{Max loss} = S_0 - C_0, \qquad \text{Breakeven} = S_0 - C_0 .$$

#### `when`

- You own the stock, or want to, expect it to rise slowly, stay flat or fall slightly, and want to earn the premium $C_0$ on top.
- *Income*: the premium is earned in full if the stock ends below the strike. The price is the upside: a rally above $K$ earns nothing more than $K - S_0 + C_0$.
- *Cushion*: the premium lowers the breakeven to $S_0 - C_0$. Below that, the position loses almost one for one with the stock.
- You are *short volatility*: the position earns the call's time decay and loses when implied volatility rises. It is most attractive when implied volatility is high relative to the move you expect.
- Strike choice: an *out-of-the-money* call leaves room for the stock to rise before it is capped; an *at-the-money* call collects more premium and gives up all the upside.

#### `exposure`

| Greek | Range | Effect |
|---|---|---|
| Delta | $(0,\,1)$ | Gains when the spot rises, less than the stock alone. |
| Gamma | $(-\infty,\,0)$ | Hedged, the position loses on large moves either way. |
| Vega | $(-\infty,\,0)$ | Loses when implied volatility rises. |
| Theta | $(0,\,+\infty)$ | Gains as time passes, all else equal. |
| Rho | $(-K\tau e^{-r\tau},\,0)$ | Loses when rates rise; small for short maturities. |

#### Greek articles

| Greek | Formula | Paragraph |
|---|---|---|
| Delta | $\Delta = 1 - N(d_1) = N(-d_1)$ | Between 0 and 1: the share's delta of 1 minus the call's $N(d_1)$. Well below the strike the position moves almost one for one with the stock; well above it, delta falls toward 0 because the shares will be delivered at $K$. As expiry approaches it sharpens into a step: 1 if $S<K$, 0 if $S>K$. Identical to the delta of a short put at the same strike. |
| Gamma | $\Gamma = -\dfrac{N'(d_1)}{S\sigma\sqrt{\tau}}$ | Negative: the call sold makes the position short convexity. Delta-hedged, it loses about $\tfrac12\lvert\Gamma\rvert(\delta S)^2$ on a move in either direction. The exposure peaks around the strike, not around the purchase price, and grows as expiry approaches. |
| Vega | $\nu = -S\sqrt{\tau}\,N'(d_1)$ | Negative: the position gains when implied volatility falls. Largest when the spot is near the strike. |
| Theta | $\Theta = \dfrac{S\sigma\,N'(d_1)}{2\sqrt{\tau}} + rKe^{-r\tau}N(d_2)$ | Always positive: the share does not decay, and the call sold decays in the seller's favour. This is the income of the covered call. It exceeds the theta of a short put at the same strike by $rKe^{-r\tau}$, the bond's theta in the parity decomposition. |
| Rho | $\rho = -K\tau\,e^{-r\tau}N(d_2)$ | Negative: a higher rate raises the value of the call sold. Small for short-dated options. |
| Vanna | $\text{vanna} = \dfrac{N'(d_1)\,d_2}{\sigma}$ | Below the strike, a rise in volatility lowers the position's delta, as the call sold gains delta. Above it, a rise in volatility raises the delta, as exercise of the call becomes less certain. In a sell-off, when volatility usually rises, the delta falls, which slightly softens the losses. |
| Volga | $\text{volga} = -S\sqrt{\tau}\,N'(d_1)\,\dfrac{d_1 d_2}{\sigma}$ | Negative on both sides of the strike: large volatility moves hurt the position more than vega alone suggests. Slightly positive only in a narrow band around $S = Ke^{-r\tau}$. |
| Charm | $\text{charm} = N'(d_1)\,\dfrac{2r\tau - d_2\,\sigma\sqrt{\tau}}{2\tau\,\sigma\sqrt{\tau}}$ | How the delta drifts overnight with no move in the spot: toward 1 if $S<K$, as the call sold becomes less likely to be exercised, and toward 0 if $S>K$, as delivery of the shares becomes more likely. |
| Veta | $\text{veta} = -S\,N'(d_1)\left(\dfrac{r\,d_1}{\sigma} - \dfrac{1 + d_1 d_2}{2\sqrt{\tau}}\right)$ | Typically positive: the short vega shrinks as expiry approaches, so the volatility risk falls every day. |
| Speed | $\text{speed} = \dfrac{N'(d_1)}{S^2\sigma\sqrt{\tau}}\left(1 + \dfrac{d_1}{\sigma\sqrt{\tau}}\right)$ | Negative below the gamma peak, which sits slightly below the strike, and positive above it: the short gamma deepens as the spot rises toward the peak, then fades above it. |

#### Derivations

**Delta:**

> The covered call is worth $V = S - C$. The share contributes $\partial S/\partial S = 1$ and the call sold minus the call's delta, so $\;\Delta = 1 - N(d_1) = N(-d_1)$. The call's delta is derived on the [Long Call Delta](greek.html?s=long-call&g=delta) page.
>
> *Check.* By parity, $V = Ke^{-r\tau} - P$, and the bond does not depend on $S$, so $\Delta = -\Delta_P = -\big(N(d_1) - 1\big) = N(-d_1)$, the short put's delta.

**Gamma, vega, theta, rho, vanna, volga, charm, veta, speed** (same pattern):

> The covered call is worth $V = S - C$. The share has no *[Greek]*: *[reason]*. So the covered call's *[Greek]* is minus the call's: $\;X = -X_C = $ *[formula above]*. The call's *[Greek]* is derived on the [Long Call *[Greek]*](greek.html?s=long-call&g=*[key]*) page.
>
> *Check.* *[check line]*

Reasons:
- gamma, speed: *its first derivative in $S$ is the constant 1, so its higher derivatives vanish*;
- vega, volga: *$S$ does not depend on $\sigma$*;
- vanna, charm: *its delta, 1, does not depend on $\sigma$ or $t$*;
- veta: *it has no vega*;
- theta: *with the spot held fixed, $S$ does not change with $t$*;
- rho: *$S$ does not depend on $r$*.

Check lines:
- gamma, vega, vanna, volga, charm, veta, speed: *By parity, $V = Ke^{-r\tau} - P$, and the bond has no [Greek], so the covered call's [Greek] is the short put's.*
- theta: *By parity, $V = Ke^{-r\tau} - P$. The bond's theta is $rKe^{-r\tau}$, so $\Theta = rKe^{-r\tau} - \Theta_P = rKe^{-r\tau} + \dfrac{S\sigma\,N'(d_1)}{2\sqrt{\tau}} - rKe^{-r\tau}N(-d_2) = \dfrac{S\sigma\,N'(d_1)}{2\sqrt{\tau}} + rKe^{-r\tau}N(d_2)$.*
- rho: *By parity, $V = Ke^{-r\tau} - P$. The bond's rho is $-K\tau e^{-r\tau}$, so $\rho = -K\tau e^{-r\tau} - \rho_P = -K\tau e^{-r\tau} + K\tau e^{-r\tau}N(-d_2) = -K\tau e^{-r\tau}N(d_2)$.*

#### `notes`

- *Capped upside.* Above the strike the shares are called away at $K$: the maximum gain is $K - S_0 + C_0$, however far the stock rallies. The downside is the stock's, cushioned only by the premium.
- *Early assignment.* On a non-dividend-paying stock an American call is never exercised early (see the Long Call page). With dividends, the call can be exercised just before an ex-dividend date when the dividend exceeds its remaining time value, and the shares are called away before the dividend is paid.
- *Rolling.* Desks often roll the call before expiry: buy it back and sell a later or higher strike, to keep the income going or to restore upside after a rally. Each roll is a new trade, with its own premium and its own breakeven.
- *Dividends.* With a continuous dividend yield $q$, the call is $C = Se^{-q\tau}N(d_1) - Ke^{-r\tau}N(d_2)$, with $r$ replaced by $r-q$ in $d_1$ and $d_2$, and the covered call's delta becomes $1 - e^{-q\tau}N(d_1)$. The holder also receives the dividends on the shares.

---

### C.2 Protective Put (`explore/protective-put.html`)

#### `definition`

A protective put is a long position in the underlying $S$ plus a long put on it, struck at $K$, usually below the spot. You pay the premium $P_0$ today; in exchange, you can sell the shares at $K$ at expiry, however far the stock falls.

#### `payoff`

$$\text{Payoff} = S_T + (K - S_T)^+ = \max(S_T,\,K), \qquad \text{P\&L}_T = \max(S_T,\,K) - S_0 - P_0 .$$

#### `price`

$$V = S + P = S\,N(d_1) + Ke^{-r\tau}N(-d_2), \qquad d_{1,2} = \frac{\ln(S/K) + \left(r \pm \tfrac12\sigma^2\right)\tau}{\sigma\sqrt{\tau}}.$$

Derivation box, title *Derivation*:

The position holds one share, worth $S$, and one put, worth $P$, so $V = S + P$. With the put price from the [Long Put](long-put.html) page and $1 - N(-d_1) = N(d_1)$:

$$V = S + Ke^{-r\tau}N(-d_2) - S\,N(-d_1) = S\,N(d_1) + Ke^{-r\tau}N(-d_2). \qquad\blacksquare$$

#### `after-plot`

Derivation box, title *A protective put is a long call plus a bond*:

By put-call parity (see Basics), $C - P = S - Ke^{-r\tau}$, so

$$S + P = C + Ke^{-r\tau} .$$

Owning the share and the put is worth exactly a call struck at $K$ plus a zero-coupon bond paying $K$ at expiry: at expiry both pay $\max(S_T, K)$. The two positions have the same Greeks, except theta and rho, which also carry the bond.

The payoff $\max(S_T, K)$ is at least $K$ and unbounded above, so at expiry

$$\text{Max loss} = S_0 + P_0 - K, \qquad \text{Breakeven} = S_0 + P_0,$$

and the gain is unlimited.

#### `when`

- You own the stock and want to keep its upside while capping the loss over a set horizon: the put is insurance, and $P_0$ is its premium.
- *Floor*: whatever happens, the position is worth at least $K$ at expiry. The maximum loss, $S_0 + P_0 - K$, is known on the day you buy the put.
- The cost is the premium: the stock must rise by $P_0$ before the position breaks even, and if nothing happens the premium decays to zero.
- You are *long volatility*: the put gains when implied volatility rises, which on equities usually happens as prices fall, so the insurance pays on both counts in a sell-off.
- Strike choice: a put closer to the spot gives a higher floor and costs more; a put further *out of the money* is cheaper but pays only in a larger fall. Downside strikes trade at higher implied volatility (the skew), so protection is relatively expensive.

#### `exposure`

| Greek | Range | Effect |
|---|---|---|
| Delta | $(0,\,1)$ | Gains when the spot rises; the put cuts the delta as the spot falls toward the floor. |
| Gamma | $(0,\,+\infty)$ | Hedged, the position gains from large moves either way. |
| Vega | $(0,\,+\infty)$ | Gains when implied volatility rises. |
| Theta | $(-\infty,\,rKe^{-r\tau})$ | Usually loses value as time passes; can gain far below the strike. |
| Rho | $(-K\tau e^{-r\tau},\,0)$ | Loses when rates rise; small for short maturities. |

#### Greek articles

| Greek | Formula | Paragraph |
|---|---|---|
| Delta | $\Delta = N(d_1)$ | Between 0 and 1: the share's delta of 1 plus the put's $N(d_1) - 1$. Well above the strike the position moves almost one for one with the stock; below it, delta falls toward 0 as the floor takes over. As expiry approaches it sharpens into a step: 0 if $S<K$, 1 if $S>K$. Identical to the delta of a long call at the same strike. |
| Gamma | $\Gamma = \dfrac{N'(d_1)}{S\sigma\sqrt{\tau}}$ | Positive: the put gives the position convexity. Delta-hedged, it gains about $\tfrac12\Gamma(\delta S)^2$ on a move in either direction. The exposure peaks around the strike, the floor, not around the purchase price. |
| Vega | $\nu = S\sqrt{\tau}\,N'(d_1)$ | Positive: the protection is worth more when implied volatility rises. Largest when the spot is near the strike. |
| Theta | $\Theta = -\dfrac{S\sigma\,N'(d_1)}{2\sqrt{\tau}} + rKe^{-r\tau}N(-d_2)$ | Usually negative: the cost of the insurance, paid day by day. Positive far below the strike, where the put is mostly the present value of the strike, which grows toward $K$ as time passes. |
| Rho | $\rho = -K\tau\,e^{-r\tau}N(-d_2)$ | Negative: a higher rate lowers the value of the put held. Small for short-dated options. |
| Vanna | $\text{vanna} = -\dfrac{N'(d_1)\,d_2}{\sigma}$ | The put's vanna, which is also the call's. Below the strike, a rise in volatility raises the position's delta; above it, a rise in volatility lowers the delta. |
| Volga | $\text{volga} = S\sqrt{\tau}\,N'(d_1)\,\dfrac{d_1 d_2}{\sigma}$ | Positive on both sides of the strike, slightly negative only in a narrow band around $S = Ke^{-r\tau}$: the protection gains more from large volatility moves than vega alone suggests. |
| Charm | $\text{charm} = -N'(d_1)\,\dfrac{2r\tau - d_2\,\sigma\sqrt{\tau}}{2\tau\,\sigma\sqrt{\tau}}$ | How the delta drifts overnight with no move in the spot: toward 0 if $S<K$, as the floor becomes more certain, and toward 1 if $S>K$, as the put becomes less likely to be used. |
| Veta | $\text{veta} = S\,N'(d_1)\left(\dfrac{r\,d_1}{\sigma} - \dfrac{1 + d_1 d_2}{2\sqrt{\tau}}\right)$ | Typically negative: the long vega shrinks as expiry approaches. |
| Speed | $\text{speed} = -\dfrac{N'(d_1)}{S^2\sigma\sqrt{\tau}}\left(1 + \dfrac{d_1}{\sigma\sqrt{\tau}}\right)$ | Positive below the gamma peak, which sits slightly below the strike, and negative above it: gamma grows as the spot approaches the peak from below, then fades above it. |

#### Derivations

**Delta:**

> The protective put is worth $V = S + P$. The share contributes 1 and the put its delta, $N(d_1) - 1$, so $\;\Delta = 1 + N(d_1) - 1 = N(d_1)$. The put's delta is derived on the [Long Put Delta](greek.html?s=long-put&g=delta) page.
>
> *Check.* By parity, $V = C + Ke^{-r\tau}$, and the bond does not depend on $S$, so $\Delta = \Delta_C = N(d_1)$, the long call's delta.

**Gamma, vega, theta, rho, vanna, volga, charm, veta, speed** (same pattern):

> The protective put is worth $V = S + P$. The share has no *[Greek]*: *[reason]*. So the protective put's *[Greek]* is the put's: $\;X = X_P = $ *[formula above]*. The put's *[Greek]* is derived on the [Long Put *[Greek]*](greek.html?s=long-put&g=*[key]*) page.
>
> *Check.* *[check line]*

Reasons: as for the Covered Call.

Check lines:
- gamma, vega, vanna, volga, charm, veta, speed: *By parity, $V = C + Ke^{-r\tau}$, and the bond has no [Greek], so the protective put's [Greek] is the long call's.*
- theta: *By parity, $V = C + Ke^{-r\tau}$. The bond's theta is $rKe^{-r\tau}$, so $\Theta = \Theta_C + rKe^{-r\tau} = -\dfrac{S\sigma\,N'(d_1)}{2\sqrt{\tau}} - rKe^{-r\tau}N(d_2) + rKe^{-r\tau} = -\dfrac{S\sigma\,N'(d_1)}{2\sqrt{\tau}} + rKe^{-r\tau}N(-d_2)$.*
- rho: *By parity, $V = C + Ke^{-r\tau}$. The bond's rho is $-K\tau e^{-r\tau}$, so $\rho = \rho_C - K\tau e^{-r\tau} = K\tau e^{-r\tau}N(d_2) - K\tau e^{-r\tau} = -K\tau e^{-r\tau}N(-d_2)$.*

#### `notes`

- *Cost of insurance.* Protection bought continuously is expensive: a put rolled every quarter costs its premium four times a year, and most of the time it expires worthless. Desks lower the cost by lowering the strike, shortening the horizon, or selling an upside call against it (the Collar).
- *Floor at expiry.* The floor $K$ holds at expiry. Before expiry the position is worth at least $Ke^{-r\tau}$ (see the Long Put page), slightly less than the floor.
- *Skew.* Downside puts trade at higher implied volatility than at-the-money options, so a single Black-Scholes volatility understates what protection costs in the market.
- *Dividends.* With a continuous dividend yield $q$, the put is $P = Ke^{-r\tau}N(-d_2) - Se^{-q\tau}N(-d_1)$, with $r$ replaced by $r-q$ in $d_1$ and $d_2$, and the protective put's delta becomes $1 - e^{-q\tau}N(-d_1)$. The holder also receives the dividends on the shares.

---

### C.3 Collar (`explore/collar.html`)

Leg form: $X = X_P(K_1) - X_C(K_2)$, plus 1 for delta (the share).

#### `definition`

A collar is a long position in the underlying $S$, a long put struck at $K_1$ below the spot and a short call struck at $K_2$ above it. You pay $P_0$ for the put and receive $C_0$ for the call: the call sold pays for some or all of the protection. The position is protected below $K_1$ and capped above $K_2$. When the two premiums offset exactly, it is a *zero-cost collar*.

#### `payoff`

$$\text{Payoff} = S_T + (K_1 - S_T)^+ - (S_T - K_2)^+ = \min\!\big(\max(S_T,\,K_1),\,K_2\big), \qquad \text{P\&L}_T = \min\!\big(\max(S_T,\,K_1),\,K_2\big) - S_0 - P_0 + C_0 .$$

#### `price`

$$V = S + P(K_1) - C(K_2) = S\Big[N\big(d_1^{(1)}\big) - N\big(d_1^{(2)}\big)\Big] + e^{-r\tau}\Big[K_1N\big(-d_2^{(1)}\big) + K_2N\big(d_2^{(2)}\big)\Big],$$

then the $d_{1,2}^{(i)}$ line (C.0).

Derivation box, title *Derivation*:

The position holds one share, one put at $K_1$ and minus one call at $K_2$, so $V = S + P(K_1) - C(K_2)$. With the put and call prices from the [Long Put](long-put.html) and [Long Call](long-call.html) pages, each evaluated at its own strike:

$$V = S + K_1e^{-r\tau}N\big(-d_2^{(1)}\big) - S\,N\big(-d_1^{(1)}\big) - S\,N\big(d_1^{(2)}\big) + K_2e^{-r\tau}N\big(d_2^{(2)}\big).$$

Since $1 - N\big(-d_1^{(1)}\big) = N\big(d_1^{(1)}\big)$, the terms in $S$ group into $S\big[N(d_1^{(1)}) - N(d_1^{(2)})\big]$, which gives the formula. $\blacksquare$

#### `after-plot`

Derivation box, title *A collar is a call spread plus a bond*:

By put-call parity at the strike $K_1$, $S + P(K_1) = C(K_1) + K_1e^{-r\tau}$, so

$$V = C(K_1) - C(K_2) + K_1e^{-r\tau} .$$

The collar is a long call spread on $K_1/K_2$ plus a zero-coupon bond paying $K_1$ at expiry. It has the same Greeks as the call spread, except theta and rho, which also carry the bond.

The payoff lies between $K_1$ and $K_2$, so at expiry

$$\text{Max loss} = S_0 + P_0 - C_0 - K_1, \qquad \text{Max gain} = K_2 - S_0 - P_0 + C_0, \qquad \text{Breakeven} = S_0 + P_0 - C_0 .$$

#### `when`

- You own the stock, want protection below $K_1$ at little or no cost, and accept giving up the upside above $K_2$ in exchange.
- *Zero-cost collar*: the call strike is chosen so that $C_0 = P_0$. The protection is paid with upside, not cash.
- Used to lock in gains on a concentrated position, or to hedge a stock that cannot be sold yet, over a set horizon.
- Mostly *directional*: the put and the call offset much of each other's vega. What remains depends on the spot: long volatility near the put strike, short near the call strike.
- *Skew*: on equities puts trade at higher implied volatility than calls, so a zero-cost collar usually has its call strike closer to the spot than its put strike.
- Strike choice: a higher put strike raises the floor and costs more, which forces a lower call strike for zero cost. The width $K_2 - K_1$ sets how much the position can gain or lose.

#### `exposure`

| Greek | Range | Effect |
|---|---|---|
| Delta | $(0,\,1)$ | Gains when the spot rises, most between the strikes; close to 0 below the floor and above the cap. |
| Gamma | $(-\infty,\,+\infty)$ | Long convexity near the put strike, short near the call strike. |
| Vega | $(-\infty,\,+\infty)$ | Gains from rising volatility near the put strike, loses near the call strike. |
| Theta | $(-\infty,\,+\infty)$ | Pays the put's decay near the put strike, earns the call's above it. |
| Rho | $(-K_2\tau e^{-r\tau},\,0)$ | Loses when rates rise; small for short maturities. |

#### Greek articles

Explicit forms (line 2 of each formula slot); the leg form (line 1) is $1 + \Delta_P(K_1) - \Delta_C(K_2)$ for delta and $X_P(K_1) - X_C(K_2)$ otherwise.

| Greek | Explicit form | Paragraph |
|---|---|---|
| Delta | $N\big(d_1^{(1)}\big) - N\big(d_1^{(2)}\big)$ | Between 0 and 1: the share's delta of 1, minus what the put and the call take away. Close to 1 between the strikes as expiry approaches, close to 0 below the floor and above the cap. Identical to the delta of the long call spread on the same strikes. |
| Gamma | $\dfrac{N'\big(d_1^{(1)}\big) - N'\big(d_1^{(2)}\big)}{S\sigma\sqrt{\tau}}$ | Positive near the put strike, negative near the call strike, changing sign between them: the position is long convexity on the downside and short it on the upside. |
| Vega | $S\sqrt{\tau}\Big[N'\big(d_1^{(1)}\big) - N'\big(d_1^{(2)}\big)\Big]$ | The put's vega minus the call's: positive when the spot is near the put strike, negative near the call strike, and small in the middle of the range. |
| Theta | $-\dfrac{S\sigma}{2\sqrt{\tau}}\Big[N'\big(d_1^{(1)}\big) - N'\big(d_1^{(2)}\big)\Big] + re^{-r\tau}\Big[K_1N\big(-d_2^{(1)}\big) + K_2N\big(d_2^{(2)}\big)\Big]$ | The put's decay is paid and the call's is earned. Theta is negative around the put strike and positive above it, where the call's decay dominates and the bond adds $rK_1e^{-r\tau}$. Far below the put strike it turns positive again, as the put becomes mostly the present value of $K_1$. |
| Rho | $-\tau e^{-r\tau}\Big[K_1N\big(-d_2^{(1)}\big) + K_2N\big(d_2^{(2)}\big)\Big]$ | Negative: a higher rate lowers the value of the put held and raises the value of the call sold. Small for short-dated options. |
| Vanna | $-\dfrac{N'\big(d_1^{(1)}\big)\,d_2^{(1)} - N'\big(d_1^{(2)}\big)\,d_2^{(2)}}{\sigma}$ | Each option's vanna changes sign at its strike, so the collar's changes sign at both: positive below $K_1$, negative between the strikes, positive above $K_2$. In a sell-off between the strikes, when volatility usually rises, the delta falls, which slightly softens the losses. |
| Volga | $\dfrac{S\sqrt{\tau}}{\sigma}\Big[N'\big(d_1^{(1)}\big)\,d_1^{(1)}d_2^{(1)} - N'\big(d_1^{(2)}\big)\,d_1^{(2)}d_2^{(2)}\Big]$ | Positive below $K_1$, negative above $K_2$, changing sign between the strikes: the position gains from large volatility moves when the spot is low and loses from them when it is high. |
| Charm | $-\dfrac{N'\big(d_1^{(1)}\big)\big(2r\tau - d_2^{(1)}\sigma\sqrt{\tau}\big) - N'\big(d_1^{(2)}\big)\big(2r\tau - d_2^{(2)}\sigma\sqrt{\tau}\big)}{2\tau\,\sigma\sqrt{\tau}}$ | How the delta drifts overnight with no move in the spot: toward 1 between the strikes, where the collar ends up holding the share, and toward 0 below $K_1$ and above $K_2$, where its value is locked at the floor or the cap. |
| Veta | $S\Big[N'\big(d_1^{(1)}\big)\Big(\dfrac{r\,d_1^{(1)}}{\sigma} - \dfrac{1 + d_1^{(1)}d_2^{(1)}}{2\sqrt{\tau}}\Big) - N'\big(d_1^{(2)}\big)\Big(\dfrac{r\,d_1^{(2)}}{\sigma} - \dfrac{1 + d_1^{(2)}d_2^{(2)}}{2\sqrt{\tau}}\Big)\Big]$ | Negative below $K_1$, where the long vega of the put dominates and shrinks with time, positive above $K_2$, where the short vega of the call does. |
| Speed | $-\dfrac{1}{S^2\sigma\sqrt{\tau}}\Big[N'\big(d_1^{(1)}\big)\Big(1 + \dfrac{d_1^{(1)}}{\sigma\sqrt{\tau}}\Big) - N'\big(d_1^{(2)}\big)\Big(1 + \dfrac{d_1^{(2)}}{\sigma\sqrt{\tau}}\Big)\Big]$ | Positive below $K_1$ and above $K_2$, negative between: gamma rises toward the put's peak just below $K_1$, falls through the strikes to the call's trough just below $K_2$, and recovers above it. |

#### Derivations

**Delta:**

> The collar is worth $V = S + P(K_1) - C(K_2)$, and Greeks add across legs. The share contributes 1, the put $N\big(d_1^{(1)}\big) - 1$, the call sold $-N\big(d_1^{(2)}\big)$, so $\;\Delta = N\big(d_1^{(1)}\big) - N\big(d_1^{(2)}\big)$. The put's and the call's deltas are derived on the [Long Put Delta](greek.html?s=long-put&g=delta) and [Long Call Delta](greek.html?s=long-call&g=delta) pages.
>
> *Check.* By parity, $V = C(K_1) - C(K_2) + K_1e^{-r\tau}$, and the bond does not depend on $S$, so the collar's delta is the long call spread's.

**The other nine** (same pattern):

> The collar is worth $V = S + P(K_1) - C(K_2)$, and Greeks add across legs. The share has no *[Greek]* (see Basics), so $\;X = X_P(K_1) - X_C(K_2) = $ *[explicit form]*. The put's and the call's *[Greek]* are derived on the [Long Put *[Greek]*](greek.html?s=long-put&g=*[key]*) and [Long Call *[Greek]*](greek.html?s=long-call&g=*[key]*) pages, with $d_1$ and $d_2$ evaluated at each strike.
>
> *Check.* *[check line]*

Check lines:
- gamma, vega, vanna, volga, charm, veta, speed: *The put's [Greek] equals the call's at the same strike (Long Put page), so the collar's is the long call spread's, $X_C(K_1) - X_C(K_2)$, as parity requires: $V = C(K_1) - C(K_2) + K_1e^{-r\tau}$ and the bond has no [Greek].*
- theta: *By parity, $V = C(K_1) - C(K_2) + K_1e^{-r\tau}$, so $\Theta$ is the long call spread's plus $rK_1e^{-r\tau}$: $-re^{-r\tau}\big[K_1N(d_2^{(1)}) - K_2N(d_2^{(2)})\big] + rK_1e^{-r\tau} = re^{-r\tau}\big[K_1N(-d_2^{(1)}) + K_2N(d_2^{(2)})\big]$.*
- rho: *By parity, $\rho$ is the long call spread's minus $K_1\tau e^{-r\tau}$: $\tau e^{-r\tau}\big[K_1N(d_2^{(1)}) - K_2N(d_2^{(2)}) - K_1\big] = -\tau e^{-r\tau}\big[K_1N(-d_2^{(1)}) + K_2N(d_2^{(2)})\big]$.*

#### `notes`

- *Locked range.* At expiry the position is worth between $K_1$ and $K_2$, whatever the stock does. Inside the range it behaves like the stock; outside, like cash.
- *Early assignment.* With dividends, the call sold can be exercised just before an ex-dividend date when deep in the money, and the shares are called away. Without dividends, American calls are not exercised early. The put held can be worth exercising early deep in the money (see the Long Put page).
- *Tax and accounting.* Collars are used on concentrated holdings because they hedge without selling the shares; whether a tight collar counts as a sale depends on the jurisdiction.
- *Dividends.* With a continuous dividend yield $q$, each option is priced with $Se^{-q\tau}$ in place of $S$ and $r$ replaced by $r-q$ in $d_1$ and $d_2$, and the collar's delta becomes $1 - e^{-q\tau}\big[N(-d_1^{(1)}) + N(d_1^{(2)})\big]$. The holder also receives the dividends on the shares.

---

### C.4 Long Call Spread (`explore/long-call-spread.html`)

Leg form: $X = X_C(K_1) - X_C(K_2)$.

#### `definition`

A long call spread, or bull call spread, buys a call struck at $K_1$ and sells a call struck at $K_2 > K_1$, with the same expiry. You pay the net premium $D_0 = C_0(K_1) - C_0(K_2)$ today, less than for the call alone: the call sold gives up the gains above $K_2$ in exchange.

#### `payoff`

$$\text{Payoff} = (S_T - K_1)^+ - (S_T - K_2)^+, \qquad \text{P\&L}_T = (S_T - K_1)^+ - (S_T - K_2)^+ - D_0 .$$

#### `price`

$$V = C(K_1) - C(K_2) = S\Big[N\big(d_1^{(1)}\big) - N\big(d_1^{(2)}\big)\Big] - e^{-r\tau}\Big[K_1N\big(d_2^{(1)}\big) - K_2N\big(d_2^{(2)}\big)\Big],$$

then the $d_{1,2}^{(i)}$ line (C.0).

Derivation box, title *Derivation*:

The position is long one call at $K_1$ and short one call at $K_2$, so $V = C(K_1) - C(K_2)$. With the call price from the [Long Call](long-call.html) page, evaluated at each strike:

$$V = \Big[S\,N\big(d_1^{(1)}\big) - K_1e^{-r\tau}N\big(d_2^{(1)}\big)\Big] - \Big[S\,N\big(d_1^{(2)}\big) - K_2e^{-r\tau}N\big(d_2^{(2)}\big)\Big],$$

and grouping the terms in $S$ and in $e^{-r\tau}$ gives the formula. $\blacksquare$

#### `after-plot`

Derivation box, title *Bounds, breakeven and the put spread*:

At expiry the payoff is $0$ below $K_1$, $S_T - K_1$ between the strikes, and $K_2 - K_1$ above $K_2$. Hence

$$\text{Max loss} = D_0, \qquad \text{Max gain} = K_2 - K_1 - D_0, \qquad \text{Breakeven} = K_1 + D_0 .$$

Since the payoff lies between $0$ and $K_2 - K_1$, absence of arbitrage gives $0 \le V \le (K_2 - K_1)e^{-r\tau}$ at all times.

By put-call parity at each strike, $C(K) - P(K) = S - Ke^{-r\tau}$, so

$$C(K_1) - C(K_2) = P(K_1) - P(K_2) + (K_2 - K_1)e^{-r\tau} .$$

The long call spread is a short put spread on the same strikes plus a bond paying $K_2 - K_1$: the same payoff shape, and the same Greeks except theta and rho.

#### `when`

- You expect the underlying to rise moderately, to around $K_2$, by expiry.
- *Cheaper than a call*: the call sold finances part of the call bought, which lowers the cost and the breakeven, in exchange for capping the gain at $K_2 - K_1 - D_0$.
- *Defined risk*: the loss is limited to the debit $D_0$ and the gain to $K_2 - K_1 - D_0$, both known at inception.
- Much less exposed to volatility than a single call, because the two vegas largely offset. What remains depends on the spot: long volatility near $K_1$, short near $K_2$.
- Strike choice: the width $K_2 - K_1$ sets the maximum gain; a spread centred on the spot costs about half its width.

#### `exposure`

| Greek | Range | Effect |
|---|---|---|
| Delta | $(0,\,1)$ | Gains when the spot rises, most between the strikes. |
| Gamma | $(-\infty,\,+\infty)$ | Long convexity near $K_1$, short near $K_2$. |
| Vega | $(-\infty,\,+\infty)$ | Gains from rising volatility near $K_1$, loses near $K_2$. |
| Theta | $(-\infty,\,+\infty)$ | Loses value with time near $K_1$, gains near $K_2$. |
| Rho | $\big(-(K_2-K_1)\tau e^{-r\tau},\,K_1\tau e^{-r\tau}\big)$ | Small: the two calls' rhos largely offset; negative deep in the money. |

#### Greek articles

| Greek | Explicit form | Paragraph |
|---|---|---|
| Delta | $N\big(d_1^{(1)}\big) - N\big(d_1^{(2)}\big)$ | Between 0 and 1, largest between the strikes, where one call is in the money and the other is not. As expiry approaches it sharpens into a box: 1 between the strikes, 0 outside. |
| Gamma | $\dfrac{N'\big(d_1^{(1)}\big) - N'\big(d_1^{(2)}\big)}{S\sigma\sqrt{\tau}}$ | Positive near $K_1$, negative near $K_2$, changing sign between the strikes. Delta-hedged, the position gains from large moves when the spot is near $K_1$ and loses from them near $K_2$. |
| Vega | $S\sqrt{\tau}\Big[N'\big(d_1^{(1)}\big) - N'\big(d_1^{(2)}\big)\Big]$ | The bought call's vega minus the sold call's: positive when the spot is near $K_1$, negative near $K_2$, small in between. Much smaller than a single call's vega in the middle of the spread. |
| Theta | $-\dfrac{S\sigma}{2\sqrt{\tau}}\Big[N'\big(d_1^{(1)}\big) - N'\big(d_1^{(2)}\big)\Big] - re^{-r\tau}\Big[K_1N\big(d_2^{(1)}\big) - K_2N\big(d_2^{(2)}\big)\Big]$ | Negative near $K_1$, where the bought call's decay dominates, positive near $K_2$, where the sold call's does. Time works for the spread only once the spot is near or above the upper strike. |
| Rho | $\tau e^{-r\tau}\Big[K_1N\big(d_2^{(1)}\big) - K_2N\big(d_2^{(2)}\big)\Big]$ | Positive but small for most spots, as the two rhos largely offset. Deep in the money, where the spread is worth $(K_2-K_1)e^{-r\tau}$, it is negative: a higher rate lowers the present value of the capped payoff. |
| Vanna | $-\dfrac{N'\big(d_1^{(1)}\big)\,d_2^{(1)} - N'\big(d_1^{(2)}\big)\,d_2^{(2)}}{\sigma}$ | Each call's vanna changes sign at its strike, so the spread's changes sign at both: positive below $K_1$, negative between the strikes, positive above $K_2$. |
| Volga | $\dfrac{S\sqrt{\tau}}{\sigma}\Big[N'\big(d_1^{(1)}\big)\,d_1^{(1)}d_2^{(1)} - N'\big(d_1^{(2)}\big)\,d_1^{(2)}d_2^{(2)}\Big]$ | Positive below $K_1$, negative above $K_2$, changing sign between: large volatility moves help the spread when the spot is low and hurt it when the spot is high. |
| Charm | $-\dfrac{N'\big(d_1^{(1)}\big)\big(2r\tau - d_2^{(1)}\sigma\sqrt{\tau}\big) - N'\big(d_1^{(2)}\big)\big(2r\tau - d_2^{(2)}\sigma\sqrt{\tau}\big)}{2\tau\,\sigma\sqrt{\tau}}$ | How the hedge drifts overnight with no move in the spot: delta moves toward 1 between the strikes and toward 0 below $K_1$ and above $K_2$, as the box shape of the payoff emerges. |
| Veta | $S\Big[N'\big(d_1^{(1)}\big)\Big(\dfrac{r\,d_1^{(1)}}{\sigma} - \dfrac{1 + d_1^{(1)}d_2^{(1)}}{2\sqrt{\tau}}\Big) - N'\big(d_1^{(2)}\big)\Big(\dfrac{r\,d_1^{(2)}}{\sigma} - \dfrac{1 + d_1^{(2)}d_2^{(2)}}{2\sqrt{\tau}}\Big)\Big]$ | Negative below $K_1$, where the long vega of the bought call shrinks with time, positive above $K_2$, where the short vega of the sold call does. |
| Speed | $-\dfrac{1}{S^2\sigma\sqrt{\tau}}\Big[N'\big(d_1^{(1)}\big)\Big(1 + \dfrac{d_1^{(1)}}{\sigma\sqrt{\tau}}\Big) - N'\big(d_1^{(2)}\big)\Big(1 + \dfrac{d_1^{(2)}}{\sigma\sqrt{\tau}}\Big)\Big]$ | Positive below $K_1$ and above $K_2$, negative between: gamma rises toward the bought call's peak near $K_1$, falls through the strikes to the sold call's trough near $K_2$, and recovers above it. |

#### Derivations (all ten, same pattern)

> The long call spread is worth $V = C(K_1) - C(K_2)$. Greeks add across legs, so its *[Greek]* is the call's at $K_1$ minus the call's at $K_2$: $\;X = X_C(K_1) - X_C(K_2) = $ *[explicit form]*. The call's *[Greek]* is derived on the [Long Call *[Greek]*](greek.html?s=long-call&g=*[key]*) page; here $d_1$ and $d_2$ are evaluated at each strike.

No *Check* line on this page: it is the twin the other pages check against.

#### `notes`

- *Defined risk, defined reward.* The debit $D_0$ is the most you can lose and $K_2 - K_1 - D_0$ the most you can gain, both at expiry. Before expiry the spread is worth less than $(K_2 - K_1)e^{-r\tau}$ even with the spot above $K_2$: much of the gain comes in the last weeks.
- *Early assignment.* American calls on a non-dividend-paying stock are not exercised early. With dividends, the call sold can be assigned just before an ex-dividend date when deep in the money; the call bought covers the delivery.
- *Pin risk.* If the spot ends close to a strike at expiry, it is uncertain whether that call is exercised, and the position can be left with an unwanted stock position. Desks close spreads before expiry rather than carry that risk.
- *Skew.* On equities implied volatility usually falls with the strike, so the call sold is priced at a lower volatility than the call bought: the spread costs slightly more than a single Black-Scholes volatility suggests.
- *Dividends.* With a continuous dividend yield $q$, each call is priced with $Se^{-q\tau}$ in place of $S$ and $r$ replaced by $r-q$ in $d_1$ and $d_2$, and the spread's delta becomes $e^{-q\tau}\big[N(d_1^{(1)}) - N(d_1^{(2)})\big]$.

---

### C.5 Short Call Spread (`explore/short-call-spread.html`)

Leg form: $X = X_C(K_2) - X_C(K_1)$, minus the long call spread's.

#### `definition`

A short call spread, or bear call spread, sells a call struck at $K_1$ and buys a call struck at $K_2 > K_1$, with the same expiry. You receive the net premium $D_0 = C_0(K_1) - C_0(K_2)$ today; the call bought caps the loss if the underlying rallies.

#### `payoff`

$$\text{Payoff} = (S_T - K_2)^+ - (S_T - K_1)^+, \qquad \text{P\&L}_T = D_0 - (S_T - K_1)^+ + (S_T - K_2)^+ .$$

#### `price`

$$V = -\big[C(K_1) - C(K_2)\big] = S\Big[N\big(d_1^{(2)}\big) - N\big(d_1^{(1)}\big)\Big] - e^{-r\tau}\Big[K_2N\big(d_2^{(2)}\big) - K_1N\big(d_2^{(1)}\big)\Big],$$

then the $d_{1,2}^{(i)}$ line (C.0).

Derivation box, title *Derivation*:

The seller receives the long call spread's value today and owes its payoff at expiry, so the position is worth minus the long call spread. Its price is derived on the [Long Call Spread](long-call-spread.html) page.

#### `after-plot`

Derivation box, title *Bounds, breakeven and the put spread*:

At expiry the seller keeps $D_0$ below $K_1$ and pays up to $K_2 - K_1$ above $K_2$:

$$\text{Max gain} = D_0, \qquad \text{Max loss} = K_2 - K_1 - D_0, \qquad \text{Breakeven} = K_1 + D_0 .$$

By put-call parity (Long Call Spread page), the short call spread is a long put spread on the same strikes minus a bond paying $K_2 - K_1$: the same Greeks, except theta and rho.

#### `when`

- You expect the underlying to stay below $K_1$, or to fall, and want to collect the credit $D_0$.
- *Defined risk*: unlike a naked short call, the loss is capped at $K_2 - K_1 - D_0$ by the call bought, which also lowers the margin.
- *Income*: the credit is earned in full if both calls expire out of the money. Against a naked short call, the trade-off is a smaller credit for a capped loss.
- Volatility exposure is small and changes sign: short volatility near $K_1$, long near $K_2$.
- Strike choice: selling $K_1$ closer to the spot collects more credit but is more likely to lose; the width sets the maximum loss.

#### `exposure`

| Greek | Range | Effect |
|---|---|---|
| Delta | $(-1,\,0)$ | Loses when the spot rises, most between the strikes. |
| Gamma | $(-\infty,\,+\infty)$ | Short convexity near $K_1$, long near $K_2$. |
| Vega | $(-\infty,\,+\infty)$ | Loses from rising volatility near $K_1$, gains near $K_2$. |
| Theta | $(-\infty,\,+\infty)$ | Gains with time near $K_1$, loses near $K_2$. |
| Rho | $\big(-K_1\tau e^{-r\tau},\,(K_2-K_1)\tau e^{-r\tau}\big)$ | Small: the two calls' rhos largely offset; positive deep in the money. |

#### Greek articles

| Greek | Explicit form | Paragraph |
|---|---|---|
| Delta | $N\big(d_1^{(2)}\big) - N\big(d_1^{(1)}\big)$ | Between −1 and 0, most negative between the strikes. As expiry approaches it sharpens into a box: −1 between the strikes, 0 outside. |
| Gamma | $\dfrac{N'\big(d_1^{(2)}\big) - N'\big(d_1^{(1)}\big)}{S\sigma\sqrt{\tau}}$ | Negative near $K_1$, positive near $K_2$, changing sign between the strikes. Delta-hedged, the position loses on large moves when the spot is near $K_1$ and gains from them near $K_2$. |
| Vega | $S\sqrt{\tau}\Big[N'\big(d_1^{(2)}\big) - N'\big(d_1^{(1)}\big)\Big]$ | Negative when the spot is near $K_1$, where the call sold dominates, positive near $K_2$, small in between. |
| Theta | $-\dfrac{S\sigma}{2\sqrt{\tau}}\Big[N'\big(d_1^{(2)}\big) - N'\big(d_1^{(1)}\big)\Big] - re^{-r\tau}\Big[K_2N\big(d_2^{(2)}\big) - K_1N\big(d_2^{(1)}\big)\Big]$ | Positive near $K_1$, where the decay of the call sold dominates, negative near $K_2$. Time works for the seller while the spot stays at or below the lower strike. |
| Rho | $\tau e^{-r\tau}\Big[K_2N\big(d_2^{(2)}\big) - K_1N\big(d_2^{(1)}\big)\Big]$ | Negative but small for most spots. Deep in the money, where the position owes $(K_2-K_1)e^{-r\tau}$, it is positive: a higher rate lowers the present value of the capped loss. |
| Vanna | $-\dfrac{N'\big(d_1^{(2)}\big)\,d_2^{(2)} - N'\big(d_1^{(1)}\big)\,d_2^{(1)}}{\sigma}$ | Negative below $K_1$ and above $K_2$, positive between the strikes: the mirror image of the long call spread's. |
| Volga | $\dfrac{S\sqrt{\tau}}{\sigma}\Big[N'\big(d_1^{(2)}\big)\,d_1^{(2)}d_2^{(2)} - N'\big(d_1^{(1)}\big)\,d_1^{(1)}d_2^{(1)}\Big]$ | Negative below $K_1$, positive above $K_2$, changing sign between: large volatility moves hurt the seller when the spot is low and help when it is high. |
| Charm | $-\dfrac{N'\big(d_1^{(2)}\big)\big(2r\tau - d_2^{(2)}\sigma\sqrt{\tau}\big) - N'\big(d_1^{(1)}\big)\big(2r\tau - d_2^{(1)}\sigma\sqrt{\tau}\big)}{2\tau\,\sigma\sqrt{\tau}}$ | How the hedge drifts overnight with no move in the spot: delta moves toward −1 between the strikes and toward 0 below $K_1$ and above $K_2$. |
| Veta | $S\Big[N'\big(d_1^{(2)}\big)\Big(\dfrac{r\,d_1^{(2)}}{\sigma} - \dfrac{1 + d_1^{(2)}d_2^{(2)}}{2\sqrt{\tau}}\Big) - N'\big(d_1^{(1)}\big)\Big(\dfrac{r\,d_1^{(1)}}{\sigma} - \dfrac{1 + d_1^{(1)}d_2^{(1)}}{2\sqrt{\tau}}\Big)\Big]$ | Positive below $K_1$, where the short vega of the call sold shrinks with time, negative above $K_2$. |
| Speed | $-\dfrac{1}{S^2\sigma\sqrt{\tau}}\Big[N'\big(d_1^{(2)}\big)\Big(1 + \dfrac{d_1^{(2)}}{\sigma\sqrt{\tau}}\Big) - N'\big(d_1^{(1)}\big)\Big(1 + \dfrac{d_1^{(1)}}{\sigma\sqrt{\tau}}\Big)\Big]$ | Negative below $K_1$ and above $K_2$, positive between: the mirror image of the long call spread's. |

#### Derivations (all ten, same pattern as the batch-01 short pages)

> The short call spread is worth $V = -\big[C(K_1) - C(K_2)\big]$, minus the long call spread, so its *[Greek]* is minus the long spread's: $\;X = X_C(K_2) - X_C(K_1) = $ *[explicit form]*. The long call spread's *[Greek]* is derived on the [Long Call Spread *[Greek]*](greek.html?s=long-call-spread&g=*[key]*) page.

#### `notes`

- *Defined risk.* The maximum loss, $K_2 - K_1 - D_0$, is reached above $K_2$, where the call bought caps it. The margin is the width less the credit, far less than for a naked short call.
- *Early assignment.* With dividends, the call sold can be assigned just before an ex-dividend date when deep in the money; exercising the call bought delivers the shares. Without dividends, American calls are not exercised early.
- *Pin risk.* If the spot ends close to a strike at expiry, it is uncertain whether that call is exercised. Desks close the position before expiry rather than carry the risk.
- *Skew.* The call sold at $K_1$ trades at a higher implied volatility than the call bought at $K_2$, so the credit is slightly larger than a single Black-Scholes volatility suggests.
- *Dividends.* With a continuous dividend yield $q$, each call is priced with $Se^{-q\tau}$ in place of $S$ and $r$ replaced by $r-q$ in $d_1$ and $d_2$, and the spread's delta becomes $e^{-q\tau}\big[N(d_1^{(2)}) - N(d_1^{(1)})\big]$.

---

### C.6 Long Put Spread (`explore/long-put-spread.html`)

Leg form: $X = X_P(K_2) - X_P(K_1)$.

#### `definition`

A long put spread, or bear put spread, buys a put struck at $K_2$ and sells a put struck at $K_1 < K_2$, with the same expiry. You pay the net premium $D_0 = P_0(K_2) - P_0(K_1)$ today, less than for the put alone: the put sold gives up the gains below $K_1$ in exchange.

#### `payoff`

$$\text{Payoff} = (K_2 - S_T)^+ - (K_1 - S_T)^+, \qquad \text{P\&L}_T = (K_2 - S_T)^+ - (K_1 - S_T)^+ - D_0 .$$

#### `price`

$$V = P(K_2) - P(K_1) = e^{-r\tau}\Big[K_2N\big(-d_2^{(2)}\big) - K_1N\big(-d_2^{(1)}\big)\Big] - S\Big[N\big(-d_1^{(2)}\big) - N\big(-d_1^{(1)}\big)\Big],$$

then the $d_{1,2}^{(i)}$ line (C.0).

Derivation box, title *Derivation*:

The position is long one put at $K_2$ and short one put at $K_1$, so $V = P(K_2) - P(K_1)$. With the put price from the [Long Put](long-put.html) page, evaluated at each strike:

$$V = \Big[K_2e^{-r\tau}N\big(-d_2^{(2)}\big) - S\,N\big(-d_1^{(2)}\big)\Big] - \Big[K_1e^{-r\tau}N\big(-d_2^{(1)}\big) - S\,N\big(-d_1^{(1)}\big)\Big],$$

and grouping the terms in $e^{-r\tau}$ and in $S$ gives the formula. $\blacksquare$

#### `after-plot`

Derivation box, title *Bounds, breakeven and the call spread*:

At expiry the payoff is $K_2 - K_1$ below $K_1$, $K_2 - S_T$ between the strikes, and $0$ above $K_2$. Hence

$$\text{Max loss} = D_0, \qquad \text{Max gain} = K_2 - K_1 - D_0, \qquad \text{Breakeven} = K_2 - D_0 .$$

By put-call parity at each strike,

$$P(K_2) - P(K_1) = C(K_2) - C(K_1) + (K_2 - K_1)e^{-r\tau} .$$

The long put spread is a short call spread on the same strikes plus a bond paying $K_2 - K_1$: the same Greeks, except theta and rho. Together, the long call spread and the long put spread on the same strikes pay $K_2 - K_1$ in every state, so their premiums add up to $(K_2 - K_1)e^{-r\tau}$.

#### `when`

- You expect the underlying to fall moderately, to around $K_1$, by expiry.
- *Cheaper than a put*: the put sold finances part of the put bought, which lowers the cost and raises the breakeven to $K_2 - D_0$, in exchange for capping the gain.
- *Defined risk*: the loss is limited to the debit $D_0$ and the gain to $K_2 - K_1 - D_0$.
- *Skew*: on equities the put sold at $K_1$ trades at a higher implied volatility than the put bought, which cheapens the spread relative to a single put. A common way to buy downside protection.
- Volatility exposure is small and changes sign: long volatility near $K_2$, short near $K_1$.

#### `exposure`

| Greek | Range | Effect |
|---|---|---|
| Delta | $(-1,\,0)$ | Gains when the spot falls, most between the strikes. |
| Gamma | $(-\infty,\,+\infty)$ | Short convexity near $K_1$, long near $K_2$. |
| Vega | $(-\infty,\,+\infty)$ | Loses from rising volatility near $K_1$, gains near $K_2$. |
| Theta | $(-\infty,\,+\infty)$ | Gains with time near $K_1$, loses near $K_2$. |
| Rho | $(-K_2\tau e^{-r\tau},\,0)$ | Loses when rates rise; small for short maturities. |

#### Greek articles

| Greek | Explicit form | Paragraph |
|---|---|---|
| Delta | $N\big(d_1^{(2)}\big) - N\big(d_1^{(1)}\big)$ | Between −1 and 0, most negative between the strikes. As expiry approaches it sharpens into a box: −1 between the strikes, 0 outside. Identical to the short call spread's delta on the same strikes. |
| Gamma | $\dfrac{N'\big(d_1^{(2)}\big) - N'\big(d_1^{(1)}\big)}{S\sigma\sqrt{\tau}}$ | Negative near $K_1$, positive near $K_2$, changing sign between the strikes. Delta-hedged, the position gains from large moves when the spot is near $K_2$ and loses from them near $K_1$. |
| Vega | $S\sqrt{\tau}\Big[N'\big(d_1^{(2)}\big) - N'\big(d_1^{(1)}\big)\Big]$ | Positive when the spot is near $K_2$, negative near $K_1$, small in between. On equities a sell-off usually lifts volatility, which helps the spread until the spot nears the put sold. |
| Theta | $-\dfrac{S\sigma}{2\sqrt{\tau}}\Big[N'\big(d_1^{(2)}\big) - N'\big(d_1^{(1)}\big)\Big] + re^{-r\tau}\Big[K_2N\big(-d_2^{(2)}\big) - K_1N\big(-d_2^{(1)}\big)\Big]$ | Negative near $K_2$, where the bought put's decay dominates, positive near and below $K_1$. Time works for the spread once the spot has fallen to the lower strike. |
| Rho | $-\tau e^{-r\tau}\Big[K_2N\big(-d_2^{(2)}\big) - K_1N\big(-d_2^{(1)}\big)\Big]$ | Negative for every spot: a higher rate lowers the present value of the strikes, and the put bought has the larger one. Small for short-dated options. |
| Vanna | $-\dfrac{N'\big(d_1^{(2)}\big)\,d_2^{(2)} - N'\big(d_1^{(1)}\big)\,d_2^{(1)}}{\sigma}$ | Negative below $K_1$ and above $K_2$, positive between the strikes. Identical to the short call spread's. |
| Volga | $\dfrac{S\sqrt{\tau}}{\sigma}\Big[N'\big(d_1^{(2)}\big)\,d_1^{(2)}d_2^{(2)} - N'\big(d_1^{(1)}\big)\,d_1^{(1)}d_2^{(1)}\Big]$ | Negative below $K_1$, positive above $K_2$, changing sign between the strikes. |
| Charm | $-\dfrac{N'\big(d_1^{(2)}\big)\big(2r\tau - d_2^{(2)}\sigma\sqrt{\tau}\big) - N'\big(d_1^{(1)}\big)\big(2r\tau - d_2^{(1)}\sigma\sqrt{\tau}\big)}{2\tau\,\sigma\sqrt{\tau}}$ | How the hedge drifts overnight with no move in the spot: delta moves toward −1 between the strikes and toward 0 below $K_1$ and above $K_2$. |
| Veta | $S\Big[N'\big(d_1^{(2)}\big)\Big(\dfrac{r\,d_1^{(2)}}{\sigma} - \dfrac{1 + d_1^{(2)}d_2^{(2)}}{2\sqrt{\tau}}\Big) - N'\big(d_1^{(1)}\big)\Big(\dfrac{r\,d_1^{(1)}}{\sigma} - \dfrac{1 + d_1^{(1)}d_2^{(1)}}{2\sqrt{\tau}}\Big)\Big]$ | Positive below $K_1$, where the short vega of the put sold shrinks with time, negative above $K_2$, where the long vega of the put bought does. |
| Speed | $-\dfrac{1}{S^2\sigma\sqrt{\tau}}\Big[N'\big(d_1^{(2)}\big)\Big(1 + \dfrac{d_1^{(2)}}{\sigma\sqrt{\tau}}\Big) - N'\big(d_1^{(1)}\big)\Big(1 + \dfrac{d_1^{(1)}}{\sigma\sqrt{\tau}}\Big)\Big]$ | Negative below $K_1$ and above $K_2$, positive between. Identical to the short call spread's. |

#### Derivations

**All ten** (same pattern):

> The long put spread is worth $V = P(K_2) - P(K_1)$. Greeks add across legs, so its *[Greek]* is the put's at $K_2$ minus the put's at $K_1$: $\;X = X_P(K_2) - X_P(K_1) = $ *[explicit form]*. The put's *[Greek]* is derived on the [Long Put *[Greek]*](greek.html?s=long-put&g=*[key]*) page; here $d_1$ and $d_2$ are evaluated at each strike.
>
> *Check.* *[check line]*

For delta, write the middle step: $\big(N(d_1^{(2)}) - 1\big) - \big(N(d_1^{(1)}) - 1\big)$.

Check lines:
- delta, gamma, vega, vanna, volga, charm, veta, speed: *By parity, $V = C(K_2) - C(K_1) + (K_2 - K_1)e^{-r\tau}$, and the bond has no [Greek], so the long put spread's [Greek] is the [short call spread's](greek.html?s=short-call-spread&g=[key]).*
- theta: *By parity, $\Theta$ is the short call spread's plus $r(K_2-K_1)e^{-r\tau}$: $-re^{-r\tau}\big[K_2N(d_2^{(2)}) - K_1N(d_2^{(1)})\big] + r(K_2 - K_1)e^{-r\tau} = re^{-r\tau}\big[K_2N(-d_2^{(2)}) - K_1N(-d_2^{(1)})\big]$.*
- rho: *By parity, $\rho$ is the short call spread's minus $(K_2-K_1)\tau e^{-r\tau}$: $\tau e^{-r\tau}\big[K_2N(d_2^{(2)}) - K_1N(d_2^{(1)}) - K_2 + K_1\big] = -\tau e^{-r\tau}\big[K_2N(-d_2^{(2)}) - K_1N(-d_2^{(1)})\big]$.*

#### `notes`

- *Defined risk, defined reward.* The debit $D_0$ is the most you can lose and $K_2 - K_1 - D_0$ the most you can gain, reached below $K_1$ at expiry.
- *Early assignment.* Deep in the money, an American put can be exercised early even without dividends (see the Long Put page), so the put sold at $K_1$ can be assigned in a sharp sell-off. The put bought covers it: exercising it sells the shares at $K_2$ and locks in $K_2 - K_1$ early.
- *Pin risk.* If the spot ends close to a strike at expiry, it is uncertain whether that put is exercised. Desks close the position before expiry rather than carry the risk.
- *Skew.* Downside puts trade at higher implied volatility, so the put sold at $K_1$ is rich relative to the put bought: a single Black-Scholes volatility overstates what the spread costs in the market.
- *Dividends.* With a continuous dividend yield $q$, each put is priced with $Se^{-q\tau}$ in place of $S$ and $r$ replaced by $r-q$ in $d_1$ and $d_2$, and the spread's delta becomes $e^{-q\tau}\big[N(d_1^{(2)}) - N(d_1^{(1)})\big]$.

---

### C.7 Short Put Spread (`explore/short-put-spread.html`)

Leg form: $X = X_P(K_1) - X_P(K_2)$, minus the long put spread's.

#### `definition`

A short put spread, or bull put spread, sells a put struck at $K_2$ and buys a put struck at $K_1 < K_2$, with the same expiry. You receive the net premium $D_0 = P_0(K_2) - P_0(K_1)$ today; the put bought caps the loss if the underlying falls.

#### `payoff`

$$\text{Payoff} = (K_1 - S_T)^+ - (K_2 - S_T)^+, \qquad \text{P\&L}_T = D_0 - (K_2 - S_T)^+ + (K_1 - S_T)^+ .$$

#### `price`

$$V = -\big[P(K_2) - P(K_1)\big] = e^{-r\tau}\Big[K_1N\big(-d_2^{(1)}\big) - K_2N\big(-d_2^{(2)}\big)\Big] - S\Big[N\big(-d_1^{(1)}\big) - N\big(-d_1^{(2)}\big)\Big],$$

then the $d_{1,2}^{(i)}$ line (C.0).

Derivation box, title *Derivation*:

The seller receives the long put spread's value today and owes its payoff at expiry, so the position is worth minus the long put spread. Its price is derived on the [Long Put Spread](long-put-spread.html) page.

#### `after-plot`

Derivation box, title *Bounds, breakeven and the call spread*:

At expiry the seller keeps $D_0$ above $K_2$ and pays up to $K_2 - K_1$ below $K_1$:

$$\text{Max gain} = D_0, \qquad \text{Max loss} = K_2 - K_1 - D_0, \qquad \text{Breakeven} = K_2 - D_0 .$$

By put-call parity (Long Put Spread page), the short put spread is a long call spread on the same strikes minus a bond paying $K_2 - K_1$: the same payoff shape, and the same Greeks except theta and rho.

#### `when`

- You expect the underlying to stay above $K_2$, or to rise, and want to collect the credit $D_0$.
- *Defined risk*: unlike a naked short put, the loss is capped at $K_2 - K_1 - D_0$ by the put bought, and so is the margin.
- *Skew*: on equities the put bought at $K_1$ trades at a higher implied volatility than the put sold, which reduces the credit.
- Volatility exposure is small and changes sign: short volatility near $K_2$, long near $K_1$.
- Same payoff shape as the long call spread on the same strikes: the choice between the two is cash today against cash at expiry, early assignment, and which options are more liquid.

#### `exposure`

| Greek | Range | Effect |
|---|---|---|
| Delta | $(0,\,1)$ | Gains when the spot rises, most between the strikes. |
| Gamma | $(-\infty,\,+\infty)$ | Long convexity near $K_1$, short near $K_2$. |
| Vega | $(-\infty,\,+\infty)$ | Gains from rising volatility near $K_1$, loses near $K_2$. |
| Theta | $(-\infty,\,+\infty)$ | Loses value with time near $K_1$, gains near $K_2$. |
| Rho | $(0,\,K_2\tau e^{-r\tau})$ | Gains when rates rise; small for short maturities. |

#### Greek articles

| Greek | Explicit form | Paragraph |
|---|---|---|
| Delta | $N\big(d_1^{(1)}\big) - N\big(d_1^{(2)}\big)$ | Between 0 and 1, largest between the strikes. As expiry approaches it sharpens into a box: 1 between the strikes, 0 outside. Identical to the long call spread's delta on the same strikes. |
| Gamma | $\dfrac{N'\big(d_1^{(1)}\big) - N'\big(d_1^{(2)}\big)}{S\sigma\sqrt{\tau}}$ | Positive near $K_1$, negative near $K_2$, changing sign between the strikes: the put sold makes the position short convexity around the upper strike. |
| Vega | $S\sqrt{\tau}\Big[N'\big(d_1^{(1)}\big) - N'\big(d_1^{(2)}\big)\Big]$ | Negative when the spot is near $K_2$, where the put sold dominates, positive near $K_1$, small in between. A sell-off that lifts volatility hurts the position while the spot is near the upper strike. |
| Theta | $-\dfrac{S\sigma}{2\sqrt{\tau}}\Big[N'\big(d_1^{(1)}\big) - N'\big(d_1^{(2)}\big)\Big] + re^{-r\tau}\Big[K_1N\big(-d_2^{(1)}\big) - K_2N\big(-d_2^{(2)}\big)\Big]$ | Positive near $K_2$, where the decay of the put sold dominates, negative near and below $K_1$. Time works for the seller while the spot stays at or above the upper strike. |
| Rho | $\tau e^{-r\tau}\Big[K_2N\big(-d_2^{(2)}\big) - K_1N\big(-d_2^{(1)}\big)\Big]$ | Positive for every spot: a higher rate lowers the value of the put sold more than that of the put bought. Small for short-dated options. |
| Vanna | $-\dfrac{N'\big(d_1^{(1)}\big)\,d_2^{(1)} - N'\big(d_1^{(2)}\big)\,d_2^{(2)}}{\sigma}$ | Positive below $K_1$ and above $K_2$, negative between the strikes. Identical to the long call spread's. |
| Volga | $\dfrac{S\sqrt{\tau}}{\sigma}\Big[N'\big(d_1^{(1)}\big)\,d_1^{(1)}d_2^{(1)} - N'\big(d_1^{(2)}\big)\,d_1^{(2)}d_2^{(2)}\Big]$ | Positive below $K_1$, negative above $K_2$, changing sign between the strikes. |
| Charm | $-\dfrac{N'\big(d_1^{(1)}\big)\big(2r\tau - d_2^{(1)}\sigma\sqrt{\tau}\big) - N'\big(d_1^{(2)}\big)\big(2r\tau - d_2^{(2)}\sigma\sqrt{\tau}\big)}{2\tau\,\sigma\sqrt{\tau}}$ | How the hedge drifts overnight with no move in the spot: delta moves toward 1 between the strikes and toward 0 below $K_1$ and above $K_2$. |
| Veta | $S\Big[N'\big(d_1^{(1)}\big)\Big(\dfrac{r\,d_1^{(1)}}{\sigma} - \dfrac{1 + d_1^{(1)}d_2^{(1)}}{2\sqrt{\tau}}\Big) - N'\big(d_1^{(2)}\big)\Big(\dfrac{r\,d_1^{(2)}}{\sigma} - \dfrac{1 + d_1^{(2)}d_2^{(2)}}{2\sqrt{\tau}}\Big)\Big]$ | Negative below $K_1$, where the long vega of the put bought shrinks with time, positive above $K_2$, where the short vega of the put sold does. |
| Speed | $-\dfrac{1}{S^2\sigma\sqrt{\tau}}\Big[N'\big(d_1^{(1)}\big)\Big(1 + \dfrac{d_1^{(1)}}{\sigma\sqrt{\tau}}\Big) - N'\big(d_1^{(2)}\big)\Big(1 + \dfrac{d_1^{(2)}}{\sigma\sqrt{\tau}}\Big)\Big]$ | Positive below $K_1$ and above $K_2$, negative between. Identical to the long call spread's. |

#### Derivations

**All ten** (same pattern as the batch-01 short pages):

> The short put spread is worth $V = -\big[P(K_2) - P(K_1)\big]$, minus the long put spread, so its *[Greek]* is minus the long spread's: $\;X = X_P(K_1) - X_P(K_2) = $ *[explicit form]*. The long put spread's *[Greek]* is derived on the [Long Put Spread *[Greek]*](greek.html?s=long-put-spread&g=*[key]*) page.
>
> *Check.* *[check line]*

Check lines:
- delta, gamma, vega, vanna, volga, charm, veta, speed: *By parity, $V = C(K_1) - C(K_2) - (K_2 - K_1)e^{-r\tau}$, and the bond has no [Greek], so the short put spread's [Greek] is the [long call spread's](greek.html?s=long-call-spread&g=[key]).*
- theta: *By parity, $\Theta$ is the long call spread's minus $r(K_2-K_1)e^{-r\tau}$: $-re^{-r\tau}\big[K_1N(d_2^{(1)}) - K_2N(d_2^{(2)}) + K_2 - K_1\big] = re^{-r\tau}\big[K_1N(-d_2^{(1)}) - K_2N(-d_2^{(2)})\big]$.*
- rho: *By parity, $\rho$ is the long call spread's plus $(K_2-K_1)\tau e^{-r\tau}$: $\tau e^{-r\tau}\big[K_1N(d_2^{(1)}) - K_2N(d_2^{(2)}) + K_2 - K_1\big] = \tau e^{-r\tau}\big[K_2N(-d_2^{(2)}) - K_1N(-d_2^{(1)})\big]$.*

#### `notes`

- *Defined risk.* The maximum loss, $K_2 - K_1 - D_0$, is reached below $K_1$, where the put bought caps it. The margin is the width less the credit, far less than for a naked short put.
- *Early assignment.* Deep in the money, the put sold at $K_2$ can be assigned early even without dividends (see the Long Put page). The put bought caps the loss: exercising it sells the shares at $K_1$.
- *Pin risk.* If the spot ends close to a strike at expiry, it is uncertain whether that put is exercised. Desks close the position before expiry rather than carry the risk.
- *Skew.* The put bought at $K_1$ trades at a higher implied volatility than the put sold, so the credit is smaller than a single Black-Scholes volatility suggests.
- *Dividends.* With a continuous dividend yield $q$, each put is priced with $Se^{-q\tau}$ in place of $S$ and $r$ replaced by $r-q$ in $d_1$ and $d_2$, and the spread's delta becomes $e^{-q\tau}\big[N(d_1^{(1)}) - N(d_1^{(2)})\big]$.

---

## Part D: tests and verification

Reference parameters for every value below: $S = S_0 = 100$, $\tau = 0.25$, $\sigma = 0.2$, $r = 0.04$, legs of C.0. Tolerance 1e-4 relative (absolute 1e-6 near zero). Add each strategy's tests in its own commit (C1 to C7); Part D gathers them.

### D.1 Premiums, breakevens, max loss and max gain

Leg premiums: $C(95) = 7.545871$, $C(105) = 2.390877$, $P(95) = 1.600605$, $P(105) = 6.346110$.

| Strategy | Value at inception | Breakeven | Max loss | Max gain |
|---|---|---|---|---|
| Covered Call | 97.609123 | 97.6091 | 97.6091 | 7.3909 |
| Protective Put | 101.600605 | 101.6006 | 6.6006 | ∞ |
| Collar | 99.209728 | 99.2097 | 4.2097 | 5.7903 |
| Long Call Spread | 5.154994 | 100.1550 | 5.1550 | 4.8450 |
| Short Call Spread | −5.154994 | 100.1550 | 4.8450 | 5.1550 |
| Long Put Spread | 4.745504 | 100.2545 | 4.7455 | 5.2545 |
| Short Put Spread | −4.745504 | 100.2545 | 5.2545 | 4.7455 |

Also: long call spread debit plus long put spread debit equals $10e^{-0.01} = 9.900498$.

### D.2 Greeks at S = 100 (raw units: per unit of spot, sigma, year, r)

| Strategy | Δ | Γ | ν | Θ | ρ | vanna | volga | charm | veta | speed |
|---|---|---|---|---|---|---|---|---|---|---|
| Covered Call | 0.632281 | −0.037681 | −18.840253 | 8.911341 | −8.595247 | −0.825018 | −13.938743 | 0.480729 | 45.802465 | −0.000896 |
| Protective Put | 0.746313 | 0.032024 | 16.012096 | −5.326067 | −6.742320 | −0.901374 | 29.877514 | 0.232453 | −39.729219 | −0.002443 |
| Collar | 0.378595 | −0.005656 | −2.828157 | 3.585274 | −15.337567 | −1.726391 | 15.938770 | 0.713182 | 6.073246 | −0.003340 |
| Long Call Spread | 0.378595 | −0.005656 | −2.828157 | −0.176916 | 8.176116 | −1.726391 | 15.938770 | 0.713182 | 6.073246 | −0.003340 |
| Short Call Spread | −0.378595 | 0.005656 | 2.828157 | 0.176916 | −8.176116 | 1.726391 | −15.938770 | −0.713182 | −6.073246 | 0.003340 |
| Long Put Spread | −0.378595 | 0.005656 | 2.828157 | 0.572936 | −10.651241 | 1.726391 | −15.938770 | −0.713182 | −6.073246 | 0.003340 |
| Short Put Spread | 0.378595 | −0.005656 | −2.828157 | −0.572936 | 10.651241 | −1.726391 | 15.938770 | 0.713182 | 6.073246 | −0.003340 |

### D.3 Parity twins (on the existing test grid, all ten Greeks and the value)

For each row of the C.0 twin table: value(position) − value(twin) $= Be^{-r\tau}$; every Greek equal except theta, which differs by $rBe^{-r\tau}$, and rho, by $-\tau Be^{-r\tau}$. The twins for the Covered Call and the Protective Put are a short put at 105 and a long call at 95 (legs only). These hold to 1e-12.

### D.4 Exposure tags (classifier, reference legs, 3M and 1W, grid of B.3)

| Greek | Covered Call | Protective Put | Collar |
|---|---|---|---|
| Delta | long | long | long |
| Gamma | short | long | long below K₁, short above K₂ |
| Vega | short | long | long below K₁, short above K₂ |
| Theta | long | short, long deep ITM | long far below K₁, short below K₁, long above K₁ |
| Rho | short | short | short |
| Vanna | short OTM, long ITM | long ITM, short OTM | long below K₁, short K₁ to K₂, long above K₂ |
| Volga | short | long | long below K₁, short above K₂ |
| Charm | long OTM, short ITM | short ITM, long OTM | short below K₁, long K₁ to K₂, short above K₂ |
| Veta | long | short | short below K₁, long above K₂ |
| Speed | short OTM, long ITM | long ITM, short OTM | long below K₁, short K₁ to K₂, long above K₂ |

| Greek | Long Call Spread | Short Call Spread | Long Put Spread | Short Put Spread |
|---|---|---|---|---|
| Delta | long | short | short | long |
| Gamma | long below K₁, short above K₂ | short below K₁, long above K₂ | short below K₁, long above K₂ | long below K₁, short above K₂ |
| Vega | long below K₁, short above K₂ | short below K₁, long above K₂ | short below K₁, long above K₂ | long below K₁, short above K₂ |
| Theta | short below K₁, long above K₂ | long below K₁, short above K₂ | long below K₁, short above K₂ | short below K₁, long above K₂ |
| Rho | long, short far above K₂ | short, long far above K₂ | short | long |
| Vanna | long below K₁, short K₁ to K₂, long above K₂ | short below K₁, long K₁ to K₂, short above K₂ | short below K₁, long K₁ to K₂, short above K₂ | long below K₁, short K₁ to K₂, long above K₂ |
| Volga | long below K₁, short above K₂ | short below K₁, long above K₂ | short below K₁, long above K₂ | long below K₁, short above K₂ |
| Charm | short below K₁, long K₁ to K₂, short above K₂ | long below K₁, short K₁ to K₂, long above K₂ | long below K₁, short K₁ to K₂, long above K₂ | short below K₁, long K₁ to K₂, short above K₂ |
| Veta | short below K₁, long above K₂ | long below K₁, short above K₂ | long below K₁, short above K₂ | short below K₁, long above K₂ |
| Speed | long below K₁, short K₁ to K₂, long above K₂ | short below K₁, long K₁ to K₂, short above K₂ | short below K₁, long K₁ to K₂, short above K₂ | long below K₁, short K₁ to K₂, long above K₂ |

Notes on these tags (expected, not bugs):
- Covered Call and Protective Put have one option leg, so zones use that option's moneyness: the call's for the covered call, the put's for the protective put.
- A spread zone with no tag (e.g. theta between the strikes) is mixed at both maturities.
- Collar theta has three parts: the outer zone below $K_1$ is mixed at both maturities and splits at the 3M zero crossing.
- The Sign column shows the same zones (e.g. `+ below K₁ / − above K₂`, `+ · − far above K₂`).

If the classifier gives anything else, do not change the classifier to match: report the difference with a screenshot of the curve.

### D.5 Screenshots

At 1440px, saved to `docs/screenshots/batch-02/`: the Basics map (brackets); for each of the seven strategies, the full strategy page and its Delta, Theta and Vanna Greek pages. Check each against the Long Call reference and the batch-01 pages before reporting: same layout, same spacing, no overlapping labels, the K₁/K₂ sliders and markers, breakeven, max-loss and max-gain markers where inside the range. If no headless browser is available, say so in the report.

### D.6 Docs

- `docs/strategy-template.md`: document the strategy object (`legs`, `stock`), the per-strike controls and URL parameters, the plot centre, the two-strike notation and formula format (C.0), the combination and parity-check derivation patterns, and the D-type tests for a new strategy.
- `CLAUDE.md`: update the rules this batch changed (strategy objects, strike controls, plot centre, brackets on the map); keep it under ~75 lines, no contradiction with the code.
- `README.md`: update if the structure section mentions `LIVE` or the K control.

### D.7 Report (`docs/batch-02-report.md`)

Files changed per commit; test count and result; the Decisions and Blocked lists from the progress file; every place where the classifier, a reference value or a sentence in this spec disagreed with what you computed or saw (flag, do not change); anything you think is wrong in the content above.
