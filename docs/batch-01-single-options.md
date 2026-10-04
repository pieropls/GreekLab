# GreekLab batch 01: repo cleanup + Short Call, Long Put, Short Put

> Save as `docs/batch-01-single-options.md`. Authored by the team: its content overrides the content rule in `CLAUDE.md` for the text it specifies. The Long Call and its ten Greek pages are the frozen reference: the three new strategies must match them in format, level of detail and quality, using **only** the existing template, renderer and classifier. If anything requires strategy-specific code, stop and flag it instead of writing it.

Do Part A first and commit it separately, then Part B (one commit per strategy), then Part C.

---

## Part A: put the repo in order

1. **Docs.**
   - Create `docs/history/` and move into it: `build-brief.md`, `fix-01.md` to `fix-07.md`. They are the record of how the reference was built; nothing reads them anymore.
   - Keep at `docs/` root only: `strategy-template.md` (the authoritative how-to) and this batch file.
   - Screenshots: delete `docs/screenshots/fix-05/`, `fix-06/`, `fix-07/` (git history keeps them). From now on screenshots go to `docs/screenshots/<batch-name>/`.
2. **`CLAUDE.md`: rewrite as one clean, consolidated rule set.** It has accumulated rules from seven fixes, some superseded. Keep every rule that is still true, drop the superseded ones, and organize them under these headings: *Stack* · *Content* · *Strategy pages* · *Greek pages* · *Charts* · *Style* · *Tests* · *Adding a strategy*. Keep it under ~70 lines. No rule may contradict the current code.
3. **`docs/strategy-template.md`:** make it the single complete guide to adding a strategy: the CATALOGUE/LIVE step, copying `_template.html`, every slot with what it must contain, what is computed automatically (tags, Sign column, plot markers, Greek pages), the conventions for short positions and puts described in Part B, and the tests to add.
4. **Dead code:** remove CSS rules, JS functions and exports that nothing uses any more (leftovers from tiles v1, the old parameter panel, the "vs time" view, the ten-chart grid, removed fields). Only remove what you have verified is unused (search the whole repo). List what you removed.
5. **README:** update the structure section and the "how to run / how to test" section to match the repo after this cleanup.
6. Run the tests; everything must still pass and the Long Call pages must render exactly as before (screenshot check at 1440px).

---

## Part B: three new strategies

### B.0 Conventions for this batch (apply to all three)

- **Legs** (add to `LIVE` in `legs.js`, strike 100, maturity 0.25, quantity 1):
  - `short-call`: one call, side −1.
  - `long-put`: one put, side +1.
  - `short-put`: one put, side −1.
- **Value of a short position:** $V = -C$ or $V = -P$. Every Greek of a short position is minus the Greek of the long one.
- **Derivations on short pages** are short but complete: one line from $V=-C$ (or $-P$) to the result, then a link to the full derivation on the long page's Greek page (`greek.html?s=long-call&g=<key>` or `?s=long-put&g=<key>`). Do not copy the long derivation.
- **Put pages** derive the four Greeks that differ from the call (delta, vega as a direct check, theta, rho) in full; the Greeks identical to the call's are derived from put-call parity, then link to the call's derivation for the closed form.
- **Plot markers** come from the legs: breakeven $K + C_0$ (short call), $K - P_0$ (long and short put); max loss or max gain markers appear only when inside the plotted range (already implemented).
- **Exposure table:** `Range` and `Effect` authored below; `Sign` computed.
- Display math in formula slots: no subscripts such as `_put` or `_short`; the page title says what the position is.

Notation reminder for the content below: $C_0$ and $P_0$ are the premiums at inception; $N'$ is the standard normal density, which is even: $N'(-x) = N'(x)$.

---

### B.1 Short Call (`explore/short-call.html`)

#### `definition`

Selling a call gives the buyer the right, but not the obligation, to buy the underlying $S$ from you at the strike $K$ on the expiry date $T$. You receive the premium $C_0$ today and take on the obligation to deliver if the buyer exercises.

#### `payoff`

$$\text{Payoff} = -(S_T - K)^+, \qquad \text{P\&L}_T = C_0 - (S_T - K)^+ .$$

#### `price`

$$V = -C = -\left[S\,N(d_1) - Ke^{-r\tau}N(d_2)\right], \qquad d_{1,2} = \frac{\ln(S/K) + \left(r \pm \tfrac12\sigma^2\right)\tau}{\sigma\sqrt{\tau}}.$$

Derivation box, title *Derivation*:

The seller receives $C$ today and owes $(S_T-K)^+$ at expiry, so the position is worth $V=-C$. The call price $C$ is derived on the [Long Call](long-call.html) page.

#### `after-plot`

Derivation box, title *Why the short call is always marked below its payoff*:

From the Long Call page, $C \ge \left(S - Ke^{-r\tau}\right)^+ \ge (S-K)^+$ for $r \ge 0$. Multiplying by $-1$ reverses the inequalities:

$$V = -C \le -\left(S - Ke^{-r\tau}\right)^+ \le -(S-K)^+ .$$

Before expiry the short call is worth less than minus its intrinsic value: the difference is the time value the seller still owes, which decays to zero at expiry and is the seller's gain if nothing moves.

#### `when`

- You expect the underlying to stay below the strike, or to fall, and want to collect the premium $C_0$.
- *Income*: the premium is earned in full if the call expires out of the money. The price is an *unlimited loss* if the underlying rallies.
- You are *short volatility*: the position gains when implied volatility falls and when the stock moves less than implied volatility predicted. It is most attractive when implied volatility is high relative to the move you expect.
- *Covered* or *naked*: selling a call against stock you own (a covered call) gives up the stock's upside above the strike in exchange for the premium; a naked short call has unlimited loss and requires margin.
- Strike choice: an *out-of-the-money* call collects less premium but is less likely to be exercised; an *in-the-money* call collects more but behaves like a short stock position.

#### `exposure`

| Greek | Range | Effect |
|---|---|---|
| Delta | $(-1,\,0)$ | Loses when the spot rises. |
| Gamma | $(-\infty,\,0)$ | Delta falls as the spot rises; hedged, the position loses on large moves either way. |
| Vega | $(-\infty,\,0)$ | Loses when implied volatility rises. |
| Theta | $(0,\,+\infty)$ | Gains as time passes, all else equal. |
| Rho | $(-K\tau e^{-r\tau},\,0)$ | Loses when rates rise; small for short maturities. |

#### Greek articles

| Greek | Formula | Paragraph |
|---|---|---|
| Delta | $\Delta = -N(d_1)$ | Between −1 and 0: the position loses when the spot rises. As expiry approaches it sharpens into a step: −1 if $S>K$, 0 if $S<K$. To hedge one short call, buy $N(d_1)$ shares. |
| Gamma | $\Gamma = -\dfrac{N'(d_1)}{S\sigma\sqrt{\tau}}$ | Negative: the position is short convexity. Delta-hedged, it loses about $\tfrac12\lvert\Gamma\rvert(\delta S)^2$ on a move in either direction. The exposure peaks around the strike and grows as expiry approaches. |
| Vega | $\nu = -S\sqrt{\tau}\,N'(d_1)$ | Negative: the position gains when implied volatility falls. Largest near the money and for long maturities. |
| Theta | $\Theta = \dfrac{S\sigma\,N'(d_1)}{2\sqrt{\tau}} + rKe^{-r\tau}N(d_2)$ | Always positive on a non-dividend-paying stock: the seller earns the decay the buyer pays. Delta-hedged, the position keeps its theta only if the stock moves less than implied volatility predicts. |
| Rho | $\rho = -K\tau\,e^{-r\tau}N(d_2)$ | Negative: a higher rate raises the value of the call you sold. Small for short-dated options. |
| Vanna | $\text{vanna} = \dfrac{N'(d_1)\,d_2}{\sigma}$ | Out of the money, a rise in volatility makes the short call's delta more negative; in the money, less negative. It matters because spot and volatility move together on equity indices. |
| Volga | $\text{volga} = -S\sqrt{\tau}\,N'(d_1)\,\dfrac{d_1 d_2}{\sigma}$ | Negative on both sides of the strike: large volatility moves hurt the seller more than vega alone suggests. Slightly positive only in a narrow band around $S = Ke^{-r\tau}$. |
| Charm | $\text{charm} = N'(d_1)\,\dfrac{2r\tau - d_2\,\sigma\sqrt{\tau}}{2\tau\,\sigma\sqrt{\tau}}$ | How the hedge drifts overnight with no move in the spot: delta moves toward −1 if $S>K$, toward 0 if $S<K$, and toward $-\tfrac12$ exactly at the money. |
| Veta | $\text{veta} = -S\,N'(d_1)\left(\dfrac{r\,d_1}{\sigma} - \dfrac{1 + d_1 d_2}{2\sqrt{\tau}}\right)$ | Typically positive: the short vega shrinks as expiry approaches, so the seller's volatility risk falls every day. |
| Speed | $\text{speed} = \dfrac{N'(d_1)}{S^2\sigma\sqrt{\tau}}\left(1 + \dfrac{d_1}{\sigma\sqrt{\tau}}\right)$ | Negative below the gamma peak and positive above it: the short gamma deepens as the spot rises toward the strike, then fades through and above it. |

**Derivations (all ten, same pattern).** Each derivation box reads, with the Greek's symbol, operator and long-call result substituted:

> The short call is worth $V = -C$, so its *[Greek]* is minus the call's: $\;X_V = -X_C = $ *[formula above]*. The call's *[Greek]* is derived on the [Long Call *[Greek]*](greek.html?s=long-call&g=*[key]*) page.

For example, delta: *The short call is worth $V=-C$, so $\Delta = \dfrac{\partial V}{\partial S} = -\dfrac{\partial C}{\partial S} = -N(d_1)$. The call's delta is derived on the Long Call Delta page.*

For speed, write the result in the explicit form above (not $-\Gamma/S$), since $\Gamma$ here is negative.

#### `notes`

- *Unlimited loss.* The loss grows without bound as the underlying rallies, and a gap on news can jump through any stop. A naked short call requires margin, which rises as the position moves against you.
- *Early assignment.* On a non-dividend-paying stock, an American call is never exercised early (see the Long Call page), so the seller is not assigned before expiry. With dividends, the buyer may exercise just before an ex-dividend date, when the dividend exceeds the call's remaining time value.
- *Volatility risk.* The seller is short vega and short gamma: a rise in implied volatility marks the position down even if the stock does not move, and a large move costs more than the theta earned.
- *Dividends.* With a continuous dividend yield $q$, the call is $C = Se^{-q\tau}N(d_1) - Ke^{-r\tau}N(d_2)$, with $r$ replaced by $r-q$ in $d_1$ and $d_2$, and the short call's delta becomes $-e^{-q\tau}N(d_1)$. Dividends lower the call, which helps the seller.

---

### B.2 Long Put (`explore/long-put.html`)

#### `definition`

A put option gives its holder the right, but not the obligation, to sell the underlying $S$ at the strike $K$ on the expiry date $T$. The buyer pays a premium $P_0$ today for that right.

#### `payoff`

$$\text{Payoff} = (K - S_T)^+, \qquad \text{P\&L}_T = (K - S_T)^+ - P_0 .$$

#### `price`

$$P = Ke^{-r\tau}N(-d_2) - S\,N(-d_1), \qquad d_{1,2} = \frac{\ln(S/K) + \left(r \pm \tfrac12\sigma^2\right)\tau}{\sigma\sqrt{\tau}}.$$

Derivation box, title *Derivation: the put price as a risk-neutral expectation*:

Under the risk-neutral measure $\mathbb{Q}$,

$$S_T = S\exp\!\left(\left(r - \tfrac12\sigma^2\right)\tau + \sigma\sqrt{\tau}\,Z\right), \qquad Z \sim \mathcal{N}(0,1).$$

The put price is the discounted expected payoff:

$$P = e^{-r\tau}\,\mathbb{E}^{\mathbb{Q}}\!\left[(K-S_T)^+\right] = Ke^{-r\tau}\,\mathbb{Q}(S_T<K) - e^{-r\tau}\,\mathbb{E}^{\mathbb{Q}}\!\left[S_T\,\mathbf{1}_{\{S_T<K\}}\right].$$

**Exercise region.** Taking logs, $S_T < K \iff Z < -d_2$.

**First term.** $\mathbb{Q}(S_T<K) = \mathbb{Q}(Z<-d_2) = N(-d_2)$.

**Second term.** As in the call derivation, completing the square gives

$$e^{-r\tau}\,\mathbb{E}^{\mathbb{Q}}\!\left[S_T\,\mathbf{1}_{\{Z<-d_2\}}\right] = S\int_{-\infty}^{-d_2} \frac{1}{\sqrt{2\pi}}\,e^{-\frac12\left(z-\sigma\sqrt{\tau}\right)^2}\,dz = S\,N(-d_2-\sigma\sqrt{\tau}) = S\,N(-d_1).$$

Putting both terms together:

$$P = Ke^{-r\tau}N(-d_2) - S\,N(-d_1). \qquad\blacksquare$$

*Check.* With $N(-x) = 1 - N(x)$, $\;C - P = S\,N(d_1) - Ke^{-r\tau}N(d_2) - Ke^{-r\tau}\big(1-N(d_2)\big) + S\big(1-N(d_1)\big) = S - Ke^{-r\tau}$, which is put-call parity.

#### `after-plot`

Derivation box, title *Why a European put can be worth less than its intrinsic value*:

Compare two portfolios at time $t$:

- **A:** one put and one share.
- **B:** cash $Ke^{-r\tau}$ invested at the risk-free rate.

At expiry, A is worth $(K-S_T)^+ + S_T = \max(K, S_T) \ge K$, which is what B is worth. Absence of arbitrage requires the same order today:

$$P + S \ge Ke^{-r\tau} \quad\Longrightarrow\quad P \ge Ke^{-r\tau} - S .$$

With $P \ge 0$:

$$P \ge \left(Ke^{-r\tau} - S\right)^+ .$$

Unlike the call, this lower bound is **below** the intrinsic value $(K-S)^+$ when $r>0$: deep in the money, as $S \to 0$, the put tends to $Ke^{-r\tau} < K$. A European put can therefore be worth less than exercising it immediately.

*Consequence.* An American put on a non-dividend-paying stock can be optimal to exercise early when it is deep in the money: the holder receives $K$ now and earns interest on it. Its price is therefore at least the European price, and can be strictly higher.

#### `when`

- You expect the underlying to fall and want that exposure with a loss capped at the premium.
- *Protection*: a put on a stock you own floors its value at the strike, net of the premium (a protective put). This is the most common use of puts.
- Versus shorting the stock: *no unlimited loss*, no stock to borrow, and leverage. The price is time decay: if the stock does not fall enough, fast enough, the premium erodes.
- You are *long volatility*: the put gains when implied volatility rises. On equities, volatility tends to rise when prices fall, so the put gains on both counts in a sell-off.
- Strike choice: an *in-the-money* put behaves like a short stock position (delta close to −1); an *out-of-the-money* put is cheaper and more leveraged, but more likely to expire worthless. Downside strikes usually trade at higher implied volatility than at-the-money ones (the skew), so out-of-the-money protection is relatively expensive.

#### `exposure`

| Greek | Range | Effect |
|---|---|---|
| Delta | $(-1,\,0)$ | Gains when the spot falls. |
| Gamma | $(0,\,+\infty)$ | Delta rises toward 0 as the spot rises; hedged, the position gains from large moves either way. |
| Vega | $(0,\,+\infty)$ | Gains when implied volatility rises. |
| Theta | $(-\infty,\,rKe^{-r\tau})$ | Usually loses value as time passes; can gain deep in the money. |
| Rho | $(-K\tau e^{-r\tau},\,0)$ | Loses when rates rise; small for short maturities. |

#### Greek articles

| Greek | Formula | Paragraph |
|---|---|---|
| Delta | $\Delta = N(d_1) - 1 = -N(-d_1)$ | Between −1 and 0. At the money it is slightly closer to 0 than $-\tfrac12$, because $d_1 > 0$ when $S=K$. As expiry approaches it sharpens into a step: −1 if $S<K$, 0 if $S>K$. To hedge one long put, buy $N(-d_1)$ shares. |
| Gamma | $\Gamma = \dfrac{N'(d_1)}{S\sigma\sqrt{\tau}}$ | Identical to the call's: positive, peaked around the strike, and largest for short-dated options near the money. |
| Vega | $\nu = S\sqrt{\tau}\,N'(d_1)$ | Identical to the call's: positive, largest near the money, and growing with $\sqrt{\tau}$. |
| Theta | $\Theta = -\dfrac{S\sigma\,N'(d_1)}{2\sqrt{\tau}} + rKe^{-r\tau}N(-d_2)$ | Usually negative, but positive deep in the money: there the put is mostly the present value of the strike, $Ke^{-r\tau}N(-d_2)$, which grows toward $K$ as time passes. This is the same effect that makes early exercise of an American put optimal. |
| Rho | $\rho = -K\tau\,e^{-r\tau}N(-d_2)$ | Negative: a higher rate lowers the present value of the strike you will receive. Small for short-dated options. |
| Vanna | $\text{vanna} = -\dfrac{N'(d_1)\,d_2}{\sigma}$ | Identical to the call's. In the money a rise in volatility makes the put's delta less negative; out of the money it makes it more negative, which is why out-of-the-money puts gain delta when a sell-off lifts volatility. |
| Volga | $\text{volga} = S\sqrt{\tau}\,N'(d_1)\,\dfrac{d_1 d_2}{\sigma}$ | Identical to the call's: positive on both sides of the strike, slightly negative only in a narrow band around $S = Ke^{-r\tau}$. Out-of-the-money puts carry large volga, one reason downside wings trade at higher implied volatility. |
| Charm | $\text{charm} = -N'(d_1)\,\dfrac{2r\tau - d_2\,\sigma\sqrt{\tau}}{2\tau\,\sigma\sqrt{\tau}}$ | Identical to the call's, since the put's delta is the call's minus 1. Delta drifts toward −1 if $S<K$, toward 0 if $S>K$, and toward $-\tfrac12$ exactly at the money. |
| Veta | $\text{veta} = S\,N'(d_1)\left(\dfrac{r\,d_1}{\sigma} - \dfrac{1 + d_1 d_2}{2\sqrt{\tau}}\right)$ | Identical to the call's: typically negative, as vega shrinks toward expiry. |
| Speed | $\text{speed} = -\dfrac{\Gamma}{S}\left(1 + \dfrac{d_1}{\sigma\sqrt{\tau}}\right)$ | Identical to the call's: positive below the gamma peak, negative above it. |

#### Derivations

**Delta** (full):

Differentiate $P = Ke^{-r\tau}N(-d_2) - S\,N(-d_1)$ with respect to $S$, using $\dfrac{d}{dx}N(-x) = -N'(x)$:

$$\Delta = \frac{\partial P}{\partial S} = -Ke^{-r\tau}N'(d_2)\frac{\partial d_2}{\partial S} - N(-d_1) + S\,N'(d_1)\frac{\partial d_1}{\partial S}.$$

Since $\dfrac{\partial d_1}{\partial S} = \dfrac{\partial d_2}{\partial S} = \dfrac{1}{S\sigma\sqrt{\tau}}$:

$$\Delta = -N(-d_1) + \frac{1}{S\sigma\sqrt{\tau}}\Big[S\,N'(d_1) - Ke^{-r\tau}N'(d_2)\Big].$$

By the identity $S\,N'(d_1) = Ke^{-r\tau}N'(d_2)$ (see Basics), the bracket is zero:

$$\Delta = -N(-d_1) = N(d_1) - 1. \qquad\blacksquare$$

*Check.* Put-call parity $P = C - S + Ke^{-r\tau}$ gives $\Delta_P = \Delta_C - 1 = N(d_1) - 1$.

**Gamma:** Differentiate $\Delta = N(d_1) - 1$ with respect to $S$: the constant vanishes, so $\Gamma = N'(d_1)\dfrac{\partial d_1}{\partial S} = \dfrac{N'(d_1)}{S\sigma\sqrt{\tau}}$, the call's gamma. $\blacksquare$

**Vega** (full):

$$\nu = \frac{\partial P}{\partial \sigma} = -Ke^{-r\tau}N'(d_2)\frac{\partial d_2}{\partial \sigma} + S\,N'(d_1)\frac{\partial d_1}{\partial \sigma} = S\,N'(d_1)\,\frac{\partial (d_1 - d_2)}{\partial \sigma} = S\sqrt{\tau}\,N'(d_1),$$

using the identity, then $d_1 - d_2 = \sigma\sqrt{\tau}$. It equals the call's vega, as parity requires. $\blacksquare$

**Theta** (full):

Differentiate $P$ with respect to $\tau$, including the discount factor:

$$\frac{\partial P}{\partial \tau} = -rKe^{-r\tau}N(-d_2) - Ke^{-r\tau}N'(d_2)\frac{\partial d_2}{\partial \tau} + S\,N'(d_1)\frac{\partial d_1}{\partial \tau}.$$

By the identity, the last two terms combine into $S\,N'(d_1)\,\dfrac{\partial(d_1-d_2)}{\partial\tau} = \dfrac{S\sigma\,N'(d_1)}{2\sqrt{\tau}}$. Hence

$$\frac{\partial P}{\partial \tau} = \frac{S\sigma\,N'(d_1)}{2\sqrt{\tau}} - rKe^{-r\tau}N(-d_2),$$

and, since $\tau = T - t$,

$$\Theta = -\frac{\partial P}{\partial \tau} = -\frac{S\sigma\,N'(d_1)}{2\sqrt{\tau}} + rKe^{-r\tau}N(-d_2). \qquad\blacksquare$$

*Check.* Parity gives $\Theta_P = \Theta_C + \dfrac{\partial}{\partial t}\left(Ke^{-r\tau}\right) = \Theta_C + rKe^{-r\tau}$, and $-rKe^{-r\tau}N(d_2) + rKe^{-r\tau} = rKe^{-r\tau}N(-d_2)$.

**Rho** (full):

With $\dfrac{\partial d_1}{\partial r} = \dfrac{\partial d_2}{\partial r} = \dfrac{\sqrt{\tau}}{\sigma}$:

$$\rho = \frac{\partial P}{\partial r} = -K\tau e^{-r\tau}N(-d_2) - Ke^{-r\tau}N'(d_2)\frac{\sqrt{\tau}}{\sigma} + S\,N'(d_1)\frac{\sqrt{\tau}}{\sigma}.$$

By the identity the last two terms cancel:

$$\rho = -K\tau\,e^{-r\tau}N(-d_2). \qquad\blacksquare$$

**Vanna, volga, charm, veta, speed** (same pattern for all five):

> By put-call parity, $P = C - S + Ke^{-r\tau}$. *[reason]*, so the put's *[Greek]* equals the call's. Its closed form is derived on the [Long Call *[Greek]*](greek.html?s=long-call&g=*[key]*) page.

Reasons:
- vanna and charm: *the put's delta is the call's delta minus 1, a constant, so its derivatives with respect to $\sigma$ and $t$ are the call's;*
- volga and veta: *the put's vega equals the call's (the terms $-S$ and $Ke^{-r\tau}$ do not depend on $\sigma$), so its derivatives with respect to $\sigma$ and $t$ are the call's;*
- speed: *the put's gamma equals the call's ($-S$ is linear in $S$), so its derivative with respect to $S$ is the call's.*

#### `notes`

- *Early exercise.* Deep in the money, an American put can be worth exercising early, even without dividends: the holder receives $K$ now and earns interest on it. An American put is therefore worth at least as much as the European put, and sometimes more (see *Why a European put can be worth less than its intrinsic value*).
- *Skew.* On equity indices, downside puts trade at higher implied volatility than at-the-money options. A single Black-Scholes volatility understates what out-of-the-money protection costs in the market.
- *Dividends.* With a continuous dividend yield $q$, the put is $P = Ke^{-r\tau}N(-d_2) - Se^{-q\tau}N(-d_1)$, with $r$ replaced by $r-q$ in $d_1$ and $d_2$, and delta becomes $-e^{-q\tau}N(-d_1)$. Dividends lower the forward price, and therefore raise the value of the put.
- *Costs.* Option bid-ask spreads are wide relative to the premium, especially out of the money and at short maturities. The breakeven on the plot ignores them: the true breakeven is the strike minus the premium paid at the ask.

---

### B.3 Short Put (`explore/short-put.html`)

#### `definition`

Selling a put gives the buyer the right, but not the obligation, to sell the underlying $S$ to you at the strike $K$ on the expiry date $T$. You receive the premium $P_0$ today and take on the obligation to buy if the buyer exercises.

#### `payoff`

$$\text{Payoff} = -(K - S_T)^+, \qquad \text{P\&L}_T = P_0 - (K - S_T)^+ .$$

#### `price`

$$V = -P = -\left[Ke^{-r\tau}N(-d_2) - S\,N(-d_1)\right], \qquad d_{1,2} = \frac{\ln(S/K) + \left(r \pm \tfrac12\sigma^2\right)\tau}{\sigma\sqrt{\tau}}.$$

Derivation box, title *Derivation*:

The seller receives $P$ today and owes $(K-S_T)^+$ at expiry, so the position is worth $V=-P$. The put price $P$ is derived on the [Long Put](long-put.html) page.

#### `after-plot`

Derivation box, title *The seller's worst case*:

The loss at expiry, $(K-S_T)^+ - P_0$, is largest when the underlying goes to zero:

$$\text{Max loss} = K - P_0 .$$

From the Long Put page, $P \ge \left(Ke^{-r\tau}-S\right)^+$, so before expiry the position is worth $V = -P \le -\left(Ke^{-r\tau}-S\right)^+$. Deep in the money this bound is above minus the intrinsic value $-(K-S)$: the seller can be better off before expiry than at exercise, which is why early assignment of an American put is a real risk.

#### `when`

- You expect the underlying to stay above the strike, or to rise, and want to collect the premium $P_0$.
- *Buying at a discount*: if assigned, you buy the stock at $K$, an effective price of $K - P_0$. Investors sell puts on stocks they would be happy to own.
- You are *short volatility* and short the downside: the premium is rich because downside puts trade at high implied volatility, but losses accelerate in a sell-off, when volatility rises at the same time.
- *Cash-secured* or *naked*: a cash-secured put keeps the strike in cash so the purchase is funded; a naked short put uses margin, which rises in a sell-off.
- Strike choice: an *out-of-the-money* put collects less premium but is less likely to be assigned; an *in-the-money* put behaves like a long stock position.

#### `exposure`

| Greek | Range | Effect |
|---|---|---|
| Delta | $(0,\,1)$ | Gains when the spot rises. |
| Gamma | $(-\infty,\,0)$ | Hedged, the position loses on large moves either way. |
| Vega | $(-\infty,\,0)$ | Loses when implied volatility rises. |
| Theta | $(-rKe^{-r\tau},\,+\infty)$ | Usually gains as time passes; can lose deep in the money. |
| Rho | $(0,\,K\tau e^{-r\tau})$ | Gains when rates rise; small for short maturities. |

#### Greek articles

| Greek | Formula | Paragraph |
|---|---|---|
| Delta | $\Delta = N(-d_1) = 1 - N(d_1)$ | Between 0 and 1: the position gains when the spot rises. As expiry approaches it sharpens into a step: 1 if $S<K$, 0 if $S>K$. To hedge one short put, sell $N(-d_1)$ shares. |
| Gamma | $\Gamma = -\dfrac{N'(d_1)}{S\sigma\sqrt{\tau}}$ | Negative: the position is short convexity, like the short call. Delta-hedged, it loses about $\tfrac12\lvert\Gamma\rvert(\delta S)^2$ on a move in either direction, most near the strike and close to expiry. |
| Vega | $\nu = -S\sqrt{\tau}\,N'(d_1)$ | Negative: the position gains when implied volatility falls. Largest near the money and for long maturities. |
| Theta | $\Theta = \dfrac{S\sigma\,N'(d_1)}{2\sqrt{\tau}} - rKe^{-r\tau}N(-d_2)$ | Positive except deep in the money: the seller earns the put's decay. Deep in the money the put's value grows toward the strike as time passes, so the short position loses. |
| Rho | $\rho = K\tau\,e^{-r\tau}N(-d_2)$ | Positive: a higher rate lowers the value of the put you sold. Small for short-dated options. |
| Vanna | $\text{vanna} = \dfrac{N'(d_1)\,d_2}{\sigma}$ | In the money a rise in volatility lowers the short put's delta; out of the money it raises it. On equity indices, where volatility rises as prices fall, the position gets longer the market as it sells off, which deepens losses. |
| Volga | $\text{volga} = -S\sqrt{\tau}\,N'(d_1)\,\dfrac{d_1 d_2}{\sigma}$ | Negative on both sides of the strike: large volatility moves hurt the seller more than vega alone suggests. Slightly positive only in a narrow band around $S = Ke^{-r\tau}$. |
| Charm | $\text{charm} = N'(d_1)\,\dfrac{2r\tau - d_2\,\sigma\sqrt{\tau}}{2\tau\,\sigma\sqrt{\tau}}$ | How the hedge drifts overnight with no move in the spot: delta moves toward 1 if $S<K$, toward 0 if $S>K$, and toward $\tfrac12$ exactly at the money. |
| Veta | $\text{veta} = -S\,N'(d_1)\left(\dfrac{r\,d_1}{\sigma} - \dfrac{1 + d_1 d_2}{2\sqrt{\tau}}\right)$ | Typically positive: the short vega shrinks as expiry approaches, so the seller's volatility risk falls every day. |
| Speed | $\text{speed} = \dfrac{N'(d_1)}{S^2\sigma\sqrt{\tau}}\left(1 + \dfrac{d_1}{\sigma\sqrt{\tau}}\right)$ | Negative below the gamma peak and positive above it: the short gamma deepens as the spot approaches the strike from below, then fades above it. |

**Derivations (all ten, same pattern as the Short Call):**

> The short put is worth $V = -P$, so its *[Greek]* is minus the put's: $\;X_V = -X_P = $ *[formula above]*. The put's *[Greek]* is derived on the [Long Put *[Greek]*](greek.html?s=long-put&g=*[key]*) page.

For delta: *$\Delta = \dfrac{\partial V}{\partial S} = -\dfrac{\partial P}{\partial S} = -\big(N(d_1)-1\big) = N(-d_1)$.* For speed, use the explicit form above.

#### `notes`

- *Large downside.* The maximum loss, $K - P_0$, is reached if the stock goes to zero. Losses come in sell-offs, when implied volatility also rises, so delta and vega mark the position down at the same time.
- *Early assignment.* An American put can be exercised early when deep in the money, even without dividends (see the Long Put page), so the seller can be assigned before expiry.
- *Skew.* The seller collects the high implied volatility of downside strikes. That premium pays for crash risk: it is earned most of the time and given back, with interest, in sharp sell-offs.
- *Dividends.* With a continuous dividend yield $q$, the put is $P = Ke^{-r\tau}N(-d_2) - Se^{-q\tau}N(-d_1)$, with $r$ replaced by $r-q$ in $d_1$ and $d_2$, and the short put's delta becomes $e^{-q\tau}N(-d_1)$. Dividends raise the put, which hurts the seller.

---

## Part C: tests and verification

### C.1 Tests to add (`tests/bs.test.mjs`)

**Put reference values** at $S=K=100$, $\tau=0.25$, $\sigma=0.2$, $r=0.04$ (tolerance 1e-4 relative): $P = 3.4902$, $\Delta = -0.440382$, $\Theta = -5.988449$ (raw, per year), $\rho = -11.882113$; gamma, vega, vanna, volga, charm, veta, speed equal to the call's.

**Short positions:** for every Greek, the short call's equals minus the call's and the short put's equals minus the put's, on the existing grid.

**Plot markers from the legs:** breakeven $K + C_0 = 104.4852$ (short call), $K - P_0 = 96.5098$ (long put and short put), at default parameters.

**Exposure tags** (classifier, default parameters, 3M and 1W, area-share rule). Expected:

| Greek | Short Call | Long Put | Short Put |
|---|---|---|---|
| Delta | short | short | long |
| Gamma | short | long | short |
| Vega | short | long | short |
| Theta | long | short OTM | long OTM |
| Rho | short | short | long |
| Vanna | short OTM, long ITM | long ITM, short OTM | short ITM, long OTM |
| Volga | short | long | short |
| Charm | long OTM, short ITM | short ITM, long OTM | long ITM, short OTM |
| Veta | long | short | long |
| Speed | short OTM, long ITM | long ITM, short OTM | short ITM, long OTM |

Order is increasing spot, so for puts `ITM` (below the strike) comes first. Long Put and Short Put theta have no ITM tag because the ITM zone is mixed at both maturities; this is expected, not a bug.

**Content structure:** the existing test that every live strategy file has exactly one article per Greek, in order, now covers four strategies.

### C.2 Visual check

Screenshots at 1440px, saved to `docs/screenshots/batch-01/`: for each of the three strategies, the full strategy page, and the Delta, Theta and Vanna Greek pages (theta and vanna show the zone tags). Check them against the Long Call reference before reporting.

### C.3 Report

Files changed per commit, test results, the dead code removed in Part A, and anything you think is wrong in the content above (flag it, do not change it).
