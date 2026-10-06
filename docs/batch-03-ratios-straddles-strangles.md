# GreekLab batch 03: Ratio spreads and backspreads, Straddles and strangles

> Save as `docs/batch-03-ratios-straddles-strangles.md`. Authored by the team: its content overrides the content rule in `CLAUDE.md` for the text it specifies. The eighteen live pages are the frozen reference (Long Call, batch 01, batch 02). The ten new strategies must match them in format, level of detail and quality, using only the existing template, renderer and classifier, as documented in `docs/strategy-template.md`. No engine change is expected: the engine already handles quantities above 1, two legs on one strike, and several strikes. If a strategy needs strategy-specific code, flag it instead of writing it.

This batch runs **unattended overnight**, under the same protocol as batch 02.

---

## 0. Run protocol (unattended)

1. **Never ask a question and never wait for input.** When the spec is ambiguous, take the reading most consistent with the reference pages, record it under *Decisions* in the progress file, and continue.
2. **Progress file.** `docs/batch-03-progress.md`. If it does not exist, create it with the checklist below. At the start of every session, read it, run `git status` and `git log --oneline -10`, and resume at the first unchecked step.
3. **Interrupted step.** Uncommitted changes at the start of a session mean a previous session stopped mid-step. Check them against the spec, finish the step, and commit. Never discard them blindly.
4. **One commit per step,** with the message `batch-03: <step name>`. Tick the step in the progress file in the same commit. Do not modify `scripts/overnight.sh`.
5. **Tests before every commit:** `node tests/bs.test.mjs` must pass.
6. **Blocked step.** Log it under *Blocked*, skip it, and continue. Create `docs/batch-03.BLOCKED` only if no remaining step can proceed.
7. **Content errors.** Reproduce the text as written, verify numerically, and flag disagreements in the report. Never change authored content.
8. **End.** Write `docs/batch-03-report.md` (D.6), create an empty `docs/batch-03.DONE`, and commit both. Then, only if every test passes and *Blocked* is empty, push `main` to `origin`; Pages republishes the site. Otherwise do not push, and say why in the report.

Progress file template:

```md
# Batch 03 progress

- [ ] A   Batch-02 follow-ups
- [ ] C1  Call Ratio Spread
- [ ] C2  Call Backspread
- [ ] C3  Put Ratio Spread
- [ ] C4  Put Backspread
- [ ] C5  Long Straddle
- [ ] C6  Short Straddle
- [ ] C7  Long Strangle
- [ ] C8  Short Strangle
- [ ] C9  Long Guts
- [ ] C10 Short Guts
- [ ] D   Screenshots, docs, report

## Decisions

## Blocked
```

---

## Part A: batch-02 follow-ups

1. **Docs.** `git mv` `docs/batch-02-options-with-stock-and-verticals.md`, `docs/batch-02-progress.md` and `docs/batch-02-report.md` to `docs/history/`. Delete `docs/batch-02.DONE` (`git rm`).
2. **Basics, `$D_0$` row.** Replace its meaning with: *net premium of a position with several options: paid by its buyer, received by its seller*. Ratio spreads, strangles and guts use $D_0$; a negative $D_0$ is a credit to the buyer.
3. **Theta Check lines (batch-02 report, item 1).** On the Collar, Long Put Spread and Short Put Spread theta pages, the Check equates only the rate terms. Make that explicit. In each of the three Check lines, replace the colon that introduces the displayed equality with: `. The decay terms are identical, and the rate terms give`. Example (collar): *By parity, $V = C(K_1) - C(K_2) + K_1e^{-r\tau}$, so $\Theta$ is the long call spread's plus $rK_1e^{-r\tau}$. The decay terms are identical, and the rate terms give $-re^{-r\tau}\big[\dots\big] + rK_1e^{-r\tau} = re^{-r\tau}\big[\dots\big]$.* The rho Check lines are complete as they are: leave them.
4. **Marker labels (batch-02 report).** A dashed strike line runs through the breakeven label on the Long Put, Short Put, Collar and spread pages. Give every chart marker label a halo in the page colour (SVG `paint-order: stroke`, stroke `var(--bg)`, width 3px, round joins), so that no line ever runs through text. This applies site-wide, through the shared Plot code. It is the only intended visual change to the reference pages; check them at 1440px.

Commit Part A.

---

## Part C: ten strategies

### C.0 Conventions

**Legs** (add to `LIVE`, maturity 0.25):

| Slug | Legs |
|---|---|
| `call-ratio-spread` | call $K=95$, side +1, qty 1; call $K=105$, side −1, qty 2 |
| `call-backspread` | call $K=95$, side −1, qty 1; call $K=105$, side +1, qty 2 |
| `put-ratio-spread` | put $K=95$, side −1, qty 2; put $K=105$, side +1, qty 1 |
| `put-backspread` | put $K=95$, side +1, qty 2; put $K=105$, side −1, qty 1 |
| `long-straddle` | call $K=100$, side +1; put $K=100$, side +1 |
| `short-straddle` | call $K=100$, side −1; put $K=100$, side −1 |
| `long-strangle` | put $K=95$, side +1; call $K=105$, side +1 |
| `short-strangle` | put $K=95$, side −1; call $K=105$, side −1 |
| `long-guts` | call $K=95$, side +1; put $K=105$, side +1 |
| `short-guts` | call $K=95$, side −1; put $K=105$, side −1 |

**Formula slots:** as in batch 02, a two-line aligned display, with the leg form on line 1 and the explicit form (the tables below) on line 2. This applies to every page of this batch, including the straddles: their leg form is $X_C(K) + X_P(K)$, and their explicit forms use $d_1$ and $d_2$ without superscripts. The leg form of each strategy is given at the top of its section. Quantities appear in the leg form: $X_C(K_1) - 2X_C(K_2)$.

**Price slot:** the price, then the $d$ line as on the batch-02 two-strike pages (for the straddles, the one-strike $d_{1,2}$ line of the single-option pages).

**Derivations.** Long positions and ratio spreads: Greeks add across legs, so every derivation is the leg combination, the explicit result, and links to the single-option Greek pages. Short positions and backspreads are minus another page of this batch: *"[Position] is worth $V = -[\dots]$, minus the [other], so its [Greek] is minus the [other]'s: $X = $ [explicit form]. The [other]'s [Greek] is derived on the [[Other] [Greek]](greek.html?s=[slug]&amp;g=[key]) page."* This is the batch-01/02 short pattern.

**Parity twins** (*Check* lines, as in batch 02):

| Position | Equals | Bond $B$ |
|---|---|---|
| Long Guts | Long Strangle on $K_1/K_2$ | $+(K_2-K_1)$ |
| Long Straddle | two long calls at $K$, minus one share | $+K$ |

**Computed, not authored:** tags, Sign column, markers, tiles, Greek pages. Expected values are in Part D. Add each strategy's tests in its own commit.

---

### C.1 Call Ratio Spread (`explore/call-ratio-spread.html`)

Leg form: $X = X_C(K_1) - 2X_C(K_2)$.

#### `definition`

A call ratio spread buys one call struck at $K_1$ and sells two calls struck at $K_2 > K_1$, with the same expiry. The second call sold finances most or all of the call bought: you pay the net premium $D_0 = C_0(K_1) - 2C_0(K_2)$, often close to zero or a credit. In exchange, the position is short one naked call above $K_2$.

#### `payoff`

$$\text{Payoff} = (S_T - K_1)^+ - 2(S_T - K_2)^+, \qquad \text{P\&L}_T = (S_T - K_1)^+ - 2(S_T - K_2)^+ - D_0 .$$

#### `price`

$$V = C(K_1) - 2C(K_2) = S\Big[N\big(d_1^{(1)}\big) - 2N\big(d_1^{(2)}\big)\Big] - e^{-r\tau}\Big[K_1N\big(d_2^{(1)}\big) - 2K_2N\big(d_2^{(2)}\big)\Big],$$

then the $d$ line.

Derivation box, title *Derivation*:

The position is long one call at $K_1$ and short two calls at $K_2$, so $V = C(K_1) - 2C(K_2)$. With the call price from the [Long Call](long-call.html) page, evaluated at each strike:

$$V = \Big[S\,N\big(d_1^{(1)}\big) - K_1e^{-r\tau}N\big(d_2^{(1)}\big)\Big] - 2\Big[S\,N\big(d_1^{(2)}\big) - K_2e^{-r\tau}N\big(d_2^{(2)}\big)\Big],$$

and grouping the terms in $S$ and in $e^{-r\tau}$ gives the formula. $\blacksquare$

#### `after-plot`

Derivation box, title *Bounds and breakevens*:

At expiry the payoff is $0$ below $K_1$, $S_T - K_1$ between the strikes, and $2K_2 - K_1 - S_T$ above $K_2$: it peaks at $K_2$ and falls one for one above it. Hence

$$\text{Max gain} = K_2 - K_1 - D_0, \qquad \text{Breakevens} = K_1 + D_0 \;\text{ and }\; 2K_2 - K_1 - D_0 .$$

Below $K_1$ the position loses $D_0$ (or keeps the credit $-D_0$ when $D_0 < 0$, and then has only the upper breakeven). Above $2K_2 - K_1 - D_0$ the loss is unlimited: unlike the call spread, the risk is above the strikes.

#### `when`

- You expect the underlying to rise moderately, to around $K_2$, and not much further, by expiry.
- *Cheap or free*: the extra call sold pays for the call bought. The best outcome, $K_2 - K_1 - D_0$ at $K_2$, costs little or nothing upfront.
- You are *short volatility* above $K_1$: short gamma and vega, earning time decay while the spot sits near $K_2$.
- The price is the *unlimited loss* above $2K_2 - K_1 - D_0$: one call is naked, so a sharp rally loses like a short call, and the position needs margin.
- It is most attractive when out-of-the-money calls trade at high implied volatility, as in markets with an upward skew. On equity indices, where upside calls are cheap, the put ratio spread is the more common trade.

#### `exposure`

| Greek | Range | Effect |
|---|---|---|
| Delta | $(-1,\,1)$ | Long below $K_2$, short above it, where the second call sold dominates. |
| Gamma | $(-\infty,\,+\infty)$ | Long convexity below $K_1$, short above it. |
| Vega | $(-\infty,\,+\infty)$ | Gains from rising volatility below $K_1$, loses above it. |
| Theta | $(-\infty,\,+\infty)$ | Loses value with time below $K_1$, gains above it. |
| Rho | $\big(-(2K_2-K_1)\tau e^{-r\tau},\,K_1\tau e^{-r\tau}\big)$ | Positive below $K_2$, negative above it, where the net short call dominates. |

#### Greek articles

| Greek | Explicit form | Paragraph |
|---|---|---|
| Delta | $N\big(d_1^{(1)}\big) - 2N\big(d_1^{(2)}\big)$ | Between −1 and 1: positive while the call bought dominates, negative above $K_2$, where the net position is one short call. As expiry approaches it sharpens into steps: 0 below $K_1$, 1 between the strikes, −1 above $K_2$. |
| Gamma | $\dfrac{N'\big(d_1^{(1)}\big) - 2N'\big(d_1^{(2)}\big)}{S\sigma\sqrt{\tau}}$ | Positive below $K_1$, negative above it: the two calls sold outweigh the call bought once the spot rises past the lower strike. Delta-hedged, the position loses on large moves near and above $K_2$. |
| Vega | $S\sqrt{\tau}\Big[N'\big(d_1^{(1)}\big) - 2N'\big(d_1^{(2)}\big)\Big]$ | Negative above $K_1$ and most negative near $K_2$, where the two calls sold carry twice the vega of one: the position gains when implied volatility falls. Positive only when the spot is well below $K_1$. |
| Theta | $-\dfrac{S\sigma}{2\sqrt{\tau}}\Big[N'\big(d_1^{(1)}\big) - 2N'\big(d_1^{(2)}\big)\Big] - re^{-r\tau}\Big[K_1N\big(d_2^{(1)}\big) - 2K_2N\big(d_2^{(2)}\big)\Big]$ | Positive above $K_1$, largest near $K_2$: the two calls sold decay faster than the one bought, and the position earns that decay while the spot sits near the upper strike. Negative below $K_1$. |
| Rho | $\tau e^{-r\tau}\Big[K_1N\big(d_2^{(1)}\big) - 2K_2N\big(d_2^{(2)}\big)\Big]$ | Positive below $K_2$, negative above it, where the position is net short one call and a higher rate raises its value. Small for short-dated options. |
| Vanna | $-\dfrac{N'\big(d_1^{(1)}\big)\,d_2^{(1)} - 2N'\big(d_1^{(2)}\big)\,d_2^{(2)}}{\sigma}$ | Positive below $K_1$ and above $K_2$, negative between the strikes: each call's vanna changes sign at its strike, and the two calls sold weigh double. |
| Volga | $\dfrac{S\sqrt{\tau}}{\sigma}\Big[N'\big(d_1^{(1)}\big)\,d_1^{(1)}d_2^{(1)} - 2N'\big(d_1^{(2)}\big)\,d_1^{(2)}d_2^{(2)}\Big]$ | Positive below $K_1$, negative above $K_2$: large volatility moves help when the spot is low and hurt when it is near or above the calls sold. |
| Charm | $-\dfrac{N'\big(d_1^{(1)}\big)\big(2r\tau - d_2^{(1)}\sigma\sqrt{\tau}\big) - 2N'\big(d_1^{(2)}\big)\big(2r\tau - d_2^{(2)}\sigma\sqrt{\tau}\big)}{2\tau\,\sigma\sqrt{\tau}}$ | How the hedge drifts overnight with no move in the spot: delta moves toward 0 below $K_1$, toward 1 between the strikes, and toward −1 above $K_2$. |
| Veta | $S\Big[N'\big(d_1^{(1)}\big)\Big(\dfrac{r\,d_1^{(1)}}{\sigma} - \dfrac{1 + d_1^{(1)}d_2^{(1)}}{2\sqrt{\tau}}\Big) - 2N'\big(d_1^{(2)}\big)\Big(\dfrac{r\,d_1^{(2)}}{\sigma} - \dfrac{1 + d_1^{(2)}d_2^{(2)}}{2\sqrt{\tau}}\Big)\Big]$ | Negative below $K_1$, positive above it: the short vega of the two calls sold shrinks with time. |
| Speed | $-\dfrac{1}{S^2\sigma\sqrt{\tau}}\Big[N'\big(d_1^{(1)}\big)\Big(1 + \dfrac{d_1^{(1)}}{\sigma\sqrt{\tau}}\Big) - 2N'\big(d_1^{(2)}\big)\Big(1 + \dfrac{d_1^{(2)}}{\sigma\sqrt{\tau}}\Big)\Big]$ | Positive below $K_1$ and above $K_2$, negative between: gamma rises toward the bought call's peak, falls to the trough of the two calls sold just below $K_2$, and recovers above it. |

#### Derivations (all ten, same pattern)

> The call ratio spread is worth $V = C(K_1) - 2C(K_2)$. Greeks add across legs, so its *[Greek]* is the call's at $K_1$ minus twice the call's at $K_2$: $\;X = X_C(K_1) - 2X_C(K_2) = $ *[explicit form]*. The call's *[Greek]* is derived on the [Long Call *[Greek]*](greek.html?s=long-call&g=*[key]*) page; here $d_1$ and $d_2$ are evaluated at each strike.

#### `notes`

- *Unlimited loss.* Above $2K_2 - K_1 - D_0$ the position loses like a naked short call, and a gap through the upper strike can jump past any stop. It requires margin, which rises in a rally.
- *Gain at expiry.* The maximum gain is earned only if the spot finishes at $K_2$. Before expiry the position is worth much less than its payoff near $K_2$, because the two calls sold still carry time value.
- *Early assignment.* With dividends, the calls sold can be assigned just before an ex-dividend date when deep in the money; the call bought covers only one of them. Without dividends, American calls are not exercised early.
- *Dividends.* With a continuous dividend yield $q$, each call is priced with $Se^{-q\tau}$ in place of $S$ and $r$ replaced by $r-q$ in $d_1$ and $d_2$, and the delta becomes $e^{-q\tau}\big[N(d_1^{(1)}) - 2N(d_1^{(2)})\big]$.

---

### C.2 Call Backspread (`explore/call-backspread.html`)

Leg form: $X = 2X_C(K_2) - X_C(K_1)$, minus the call ratio spread's.

#### `definition`

A call backspread sells one call struck at $K_1$ and buys two calls struck at $K_2 > K_1$, with the same expiry: the reverse of the call ratio spread. The call sold pays for most or all of the two calls bought, and you receive $D_0 = C_0(K_1) - 2C_0(K_2)$ (a credit when positive, a debit when negative). The position profits from a large rally and loses most if the spot ends at $K_2$.

#### `payoff`

$$\text{Payoff} = 2(S_T - K_2)^+ - (S_T - K_1)^+, \qquad \text{P\&L}_T = D_0 + 2(S_T - K_2)^+ - (S_T - K_1)^+ .$$

#### `price`

$$V = -\big[C(K_1) - 2C(K_2)\big] = S\Big[2N\big(d_1^{(2)}\big) - N\big(d_1^{(1)}\big)\Big] - e^{-r\tau}\Big[2K_2N\big(d_2^{(2)}\big) - K_1N\big(d_2^{(1)}\big)\Big],$$

then the $d$ line.

Derivation box, title *Derivation*:

The position is the call ratio spread reversed, so $V = -\big[C(K_1) - 2C(K_2)\big]$. The ratio spread's price is derived on the [Call Ratio Spread](call-ratio-spread.html) page.

#### `after-plot`

Derivation box, title *Bounds and breakevens*:

At expiry the payoff is $0$ below $K_1$, $-(S_T - K_1)$ between the strikes, and $S_T - (2K_2 - K_1)$ above $K_2$. Hence

$$\text{Max loss} = K_2 - K_1 - D_0, \qquad \text{Breakevens} = K_1 + D_0 \;\text{ and }\; 2K_2 - K_1 - D_0 .$$

The maximum loss is reached at $S_T = K_2$. Below $K_1$ the position keeps the credit $D_0$ (or loses the debit $-D_0$ when $D_0 < 0$, and then has only the upper breakeven). Above the upper breakeven the gain is unlimited.

#### `when`

- You expect a large rally, or a jump in volatility, and want unlimited upside at little or no cost.
- *Credit or small debit*: the call sold finances the calls bought. If the spot falls below $K_1$, you keep the credit.
- You are *long volatility* above $K_1$: long gamma and vega, with time decay against you.
- The worst outcome is a moderate rally that stops at $K_2$: the call sold is in the money and the calls bought expire worthless, for a loss of $K_2 - K_1 - D_0$.
- On equity indices upside calls trade at low implied volatility, so buying two of them is relatively cheap: a common way to buy upside convexity.

#### `exposure`

| Greek | Range | Effect |
|---|---|---|
| Delta | $(-1,\,1)$ | Short below $K_2$, long above it, where the second call bought dominates. |
| Gamma | $(-\infty,\,+\infty)$ | Short convexity below $K_1$, long above it. |
| Vega | $(-\infty,\,+\infty)$ | Loses from rising volatility below $K_1$, gains above it. |
| Theta | $(-\infty,\,+\infty)$ | Gains with time below $K_1$, loses above it. |
| Rho | $\big(-K_1\tau e^{-r\tau},\,(2K_2-K_1)\tau e^{-r\tau}\big)$ | Negative below $K_2$, positive above it, where the net long call dominates. |

#### Greek articles

| Greek | Explicit form | Paragraph |
|---|---|---|
| Delta | $2N\big(d_1^{(2)}\big) - N\big(d_1^{(1)}\big)$ | Between −1 and 1: negative while the call sold dominates, positive above $K_2$, where the net position is one long call. As expiry approaches it sharpens into steps: 0 below $K_1$, −1 between the strikes, 1 above $K_2$. |
| Gamma | $\dfrac{2N'\big(d_1^{(2)}\big) - N'\big(d_1^{(1)}\big)}{S\sigma\sqrt{\tau}}$ | Negative below $K_1$, positive above it: the two calls bought outweigh the call sold once the spot rises past the lower strike. Delta-hedged, the position gains from large moves near and above $K_2$. |
| Vega | $S\sqrt{\tau}\Big[2N'\big(d_1^{(2)}\big) - N'\big(d_1^{(1)}\big)\Big]$ | Positive above $K_1$, largest near $K_2$: the position gains when implied volatility rises. Negative only when the spot is well below $K_1$. |
| Theta | $-\dfrac{S\sigma}{2\sqrt{\tau}}\Big[2N'\big(d_1^{(2)}\big) - N'\big(d_1^{(1)}\big)\Big] - re^{-r\tau}\Big[2K_2N\big(d_2^{(2)}\big) - K_1N\big(d_2^{(1)}\big)\Big]$ | Negative above $K_1$, most negative near $K_2$: the cost of the long convexity. Positive below $K_1$. |
| Rho | $\tau e^{-r\tau}\Big[2K_2N\big(d_2^{(2)}\big) - K_1N\big(d_2^{(1)}\big)\Big]$ | Negative below $K_2$, positive above it, where the position is net long one call. Small for short-dated options. |
| Vanna | $-\dfrac{2N'\big(d_1^{(2)}\big)\,d_2^{(2)} - N'\big(d_1^{(1)}\big)\,d_2^{(1)}}{\sigma}$ | Negative below $K_1$ and above $K_2$, positive between the strikes: the mirror image of the call ratio spread's. |
| Volga | $\dfrac{S\sqrt{\tau}}{\sigma}\Big[2N'\big(d_1^{(2)}\big)\,d_1^{(2)}d_2^{(2)} - N'\big(d_1^{(1)}\big)\,d_1^{(1)}d_2^{(1)}\Big]$ | Negative below $K_1$, positive above $K_2$: large volatility moves help when the spot is near or above the calls bought. |
| Charm | $-\dfrac{2N'\big(d_1^{(2)}\big)\big(2r\tau - d_2^{(2)}\sigma\sqrt{\tau}\big) - N'\big(d_1^{(1)}\big)\big(2r\tau - d_2^{(1)}\sigma\sqrt{\tau}\big)}{2\tau\,\sigma\sqrt{\tau}}$ | How the hedge drifts overnight with no move in the spot: delta moves toward 0 below $K_1$, toward −1 between the strikes, and toward 1 above $K_2$. |
| Veta | $S\Big[2N'\big(d_1^{(2)}\big)\Big(\dfrac{r\,d_1^{(2)}}{\sigma} - \dfrac{1 + d_1^{(2)}d_2^{(2)}}{2\sqrt{\tau}}\Big) - N'\big(d_1^{(1)}\big)\Big(\dfrac{r\,d_1^{(1)}}{\sigma} - \dfrac{1 + d_1^{(1)}d_2^{(1)}}{2\sqrt{\tau}}\Big)\Big]$ | Positive below $K_1$, negative above it: the long vega of the two calls bought shrinks with time. |
| Speed | $-\dfrac{1}{S^2\sigma\sqrt{\tau}}\Big[2N'\big(d_1^{(2)}\big)\Big(1 + \dfrac{d_1^{(2)}}{\sigma\sqrt{\tau}}\Big) - N'\big(d_1^{(1)}\big)\Big(1 + \dfrac{d_1^{(1)}}{\sigma\sqrt{\tau}}\Big)\Big]$ | Negative below $K_1$ and above $K_2$, positive between: the mirror image of the call ratio spread's. |

#### Derivations (all ten, short pattern)

> The call backspread is worth $V = -\big[C(K_1) - 2C(K_2)\big]$, minus the call ratio spread, so its *[Greek]* is minus the ratio spread's: $\;X = 2X_C(K_2) - X_C(K_1) = $ *[explicit form]*. The call ratio spread's *[Greek]* is derived on the [Call Ratio Spread *[Greek]*](greek.html?s=call-ratio-spread&g=*[key]*) page.

#### `notes`

- *Worst case at $K_2$.* The maximum loss, $K_2 - K_1 - D_0$, is reached if the spot ends exactly at $K_2$. Before expiry, a slow rise toward $K_2$ also loses through time decay.
- *Early assignment.* With dividends, the call sold can be assigned just before an ex-dividend date when deep in the money; the calls bought cover it. Without dividends, American calls are not exercised early.
- *Skew.* On equity indices implied volatility falls with the strike, so the two calls bought at $K_2$ are priced at a lower volatility than the call sold: the backspread is cheaper than a single Black-Scholes volatility suggests.
- *Dividends.* With a continuous dividend yield $q$, each call is priced with $Se^{-q\tau}$ in place of $S$ and $r$ replaced by $r-q$ in $d_1$ and $d_2$, and the delta becomes $e^{-q\tau}\big[2N(d_1^{(2)}) - N(d_1^{(1)})\big]$.

---

### C.3 Put Ratio Spread (`explore/put-ratio-spread.html`)

Leg form: $X = X_P(K_2) - 2X_P(K_1)$.

#### `definition`

A put ratio spread buys one put struck at $K_2$ and sells two puts struck at $K_1 < K_2$, with the same expiry. The second put sold finances most or all of the put bought: you pay the net premium $D_0 = P_0(K_2) - 2P_0(K_1)$, often close to zero or a credit. In exchange, the position is short one naked put below $K_1$.

#### `payoff`

$$\text{Payoff} = (K_2 - S_T)^+ - 2(K_1 - S_T)^+, \qquad \text{P\&L}_T = (K_2 - S_T)^+ - 2(K_1 - S_T)^+ - D_0 .$$

#### `price`

$$V = P(K_2) - 2P(K_1) = e^{-r\tau}\Big[K_2N\big(-d_2^{(2)}\big) - 2K_1N\big(-d_2^{(1)}\big)\Big] - S\Big[N\big(-d_1^{(2)}\big) - 2N\big(-d_1^{(1)}\big)\Big],$$

then the $d$ line.

Derivation box, title *Derivation*:

The position is long one put at $K_2$ and short two puts at $K_1$, so $V = P(K_2) - 2P(K_1)$. With the put price from the [Long Put](long-put.html) page, evaluated at each strike:

$$V = \Big[K_2e^{-r\tau}N\big(-d_2^{(2)}\big) - S\,N\big(-d_1^{(2)}\big)\Big] - 2\Big[K_1e^{-r\tau}N\big(-d_2^{(1)}\big) - S\,N\big(-d_1^{(1)}\big)\Big],$$

and grouping the terms in $e^{-r\tau}$ and in $S$ gives the formula. $\blacksquare$

#### `after-plot`

Derivation box, title *Bounds and breakevens*:

At expiry the payoff is $0$ above $K_2$, $K_2 - S_T$ between the strikes, and $S_T - (2K_1 - K_2)$ below $K_1$: it peaks at $K_1$ and falls one for one below it. Hence

$$\text{Max gain} = K_2 - K_1 - D_0, \qquad \text{Breakevens} = 2K_1 - K_2 + D_0 \;\text{ and }\; K_2 - D_0, \qquad \text{Max loss} = 2K_1 - K_2 + D_0 .$$

The maximum loss is reached if the stock goes to zero. Above $K_2$ the position loses $D_0$ (or keeps the credit $-D_0$ when $D_0 < 0$, and then has only the lower breakeven).

#### `when`

- You expect the underlying to fall moderately, to around $K_1$, and not much further, by expiry.
- *Cheap or free*: the extra put sold pays for the put bought.
- *Skew*: on equities the puts sold at $K_1$ trade at a higher implied volatility than the put bought, so the 1×2 put ratio spread is a common way to sell rich downside volatility with a defined view.
- You are *short volatility* below $K_2$: short gamma and vega, earning time decay while the spot sits near $K_1$.
- The price is a *large loss in a crash*: below $2K_1 - K_2 + D_0$ the position loses like a naked short put, up to $2K_1 - K_2 + D_0$, and the losses come when volatility rises.

#### `exposure`

| Greek | Range | Effect |
|---|---|---|
| Delta | $(-1,\,1)$ | Long below $K_1$, where the second put sold dominates, short above it. |
| Gamma | $(-\infty,\,+\infty)$ | Short convexity below $K_2$, long above it. |
| Vega | $(-\infty,\,+\infty)$ | Loses from rising volatility below $K_2$, gains above it. |
| Theta | $(-\infty,\,+\infty)$ | Gains with time below $K_2$, loses above it; loses again far below $K_1$. |
| Rho | $\big(-K_2\tau e^{-r\tau},\,(2K_1-K_2)\tau e^{-r\tau}\big)$ | Positive below $K_1$, negative above it. |

#### Greek articles

| Greek | Explicit form | Paragraph |
|---|---|---|
| Delta | $N\big(d_1^{(2)}\big) - 2N\big(d_1^{(1)}\big) + 1$ | Between −1 and 1: negative while the put bought dominates, positive below $K_1$, where the net position is one short put. As expiry approaches it sharpens into steps: 1 below $K_1$, −1 between the strikes, 0 above $K_2$. |
| Gamma | $\dfrac{N'\big(d_1^{(2)}\big) - 2N'\big(d_1^{(1)}\big)}{S\sigma\sqrt{\tau}}$ | Positive above $K_2$, negative below it: the two puts sold outweigh the put bought once the spot falls past the upper strike. Delta-hedged, the position loses on large moves near and below $K_1$. |
| Vega | $S\sqrt{\tau}\Big[N'\big(d_1^{(2)}\big) - 2N'\big(d_1^{(1)}\big)\Big]$ | Negative below $K_2$ and most negative near $K_1$, where the two puts sold carry twice the vega of one: the position gains when implied volatility falls and loses when a sell-off lifts it. Positive only when the spot is well above $K_2$. |
| Theta | $-\dfrac{S\sigma}{2\sqrt{\tau}}\Big[N'\big(d_1^{(2)}\big) - 2N'\big(d_1^{(1)}\big)\Big] + re^{-r\tau}\Big[K_2N\big(-d_2^{(2)}\big) - 2K_1N\big(-d_2^{(1)}\big)\Big]$ | Positive below $K_2$, largest near $K_1$: the two puts sold decay faster than the one bought. Negative above $K_2$, and again far below $K_1$, where the two puts sold are mostly the present value of their strikes, which grows as time passes. |
| Rho | $-\tau e^{-r\tau}\Big[K_2N\big(-d_2^{(2)}\big) - 2K_1N\big(-d_2^{(1)}\big)\Big]$ | Negative above $K_1$, positive below it, where the position is net short one put and a higher rate lowers its value. Small for short-dated options. |
| Vanna | $-\dfrac{N'\big(d_1^{(2)}\big)\,d_2^{(2)} - 2N'\big(d_1^{(1)}\big)\,d_2^{(1)}}{\sigma}$ | Negative below $K_1$ and above $K_2$, positive between the strikes: each put's vanna changes sign at its strike, and the two puts sold weigh double. |
| Volga | $\dfrac{S\sqrt{\tau}}{\sigma}\Big[N'\big(d_1^{(2)}\big)\,d_1^{(2)}d_2^{(2)} - 2N'\big(d_1^{(1)}\big)\,d_1^{(1)}d_2^{(1)}\Big]$ | Negative below $K_1$, positive above $K_2$: large volatility moves hurt when the spot is near or below the puts sold. |
| Charm | $-\dfrac{N'\big(d_1^{(2)}\big)\big(2r\tau - d_2^{(2)}\sigma\sqrt{\tau}\big) - 2N'\big(d_1^{(1)}\big)\big(2r\tau - d_2^{(1)}\sigma\sqrt{\tau}\big)}{2\tau\,\sigma\sqrt{\tau}}$ | How the hedge drifts overnight with no move in the spot: delta moves toward 1 below $K_1$, toward −1 between the strikes, and toward 0 above $K_2$. |
| Veta | $S\Big[N'\big(d_1^{(2)}\big)\Big(\dfrac{r\,d_1^{(2)}}{\sigma} - \dfrac{1 + d_1^{(2)}d_2^{(2)}}{2\sqrt{\tau}}\Big) - 2N'\big(d_1^{(1)}\big)\Big(\dfrac{r\,d_1^{(1)}}{\sigma} - \dfrac{1 + d_1^{(1)}d_2^{(1)}}{2\sqrt{\tau}}\Big)\Big]$ | Positive below $K_2$, negative above it: the short vega of the two puts sold shrinks with time. |
| Speed | $-\dfrac{1}{S^2\sigma\sqrt{\tau}}\Big[N'\big(d_1^{(2)}\big)\Big(1 + \dfrac{d_1^{(2)}}{\sigma\sqrt{\tau}}\Big) - 2N'\big(d_1^{(1)}\big)\Big(1 + \dfrac{d_1^{(1)}}{\sigma\sqrt{\tau}}\Big)\Big]$ | Negative below $K_1$ and above $K_2$, positive between: gamma falls into the trough of the two puts sold just below $K_1$, rises through the strikes to the bought put's peak just below $K_2$, and fades above it. |

#### Derivations (all ten, same pattern)

> The put ratio spread is worth $V = P(K_2) - 2P(K_1)$. Greeks add across legs, so its *[Greek]* is the put's at $K_2$ minus twice the put's at $K_1$: $\;X = X_P(K_2) - 2X_P(K_1) = $ *[explicit form]*. The put's *[Greek]* is derived on the [Long Put *[Greek]*](greek.html?s=long-put&g=*[key]*) page; here $d_1$ and $d_2$ are evaluated at each strike.

For delta, write the middle step: $\big(N(d_1^{(2)}) - 1\big) - 2\big(N(d_1^{(1)}) - 1\big)$.

#### `notes`

- *Crash risk.* Below $2K_1 - K_2 + D_0$ the position loses like a naked short put, up to $2K_1 - K_2 + D_0$ if the stock goes to zero. Losses come in sell-offs, when implied volatility rises too, so delta and vega mark the position down together.
- *Early assignment.* Deep in the money, the puts sold can be assigned early even without dividends (see the Long Put page); the put bought covers only one of them.
- *Skew.* The seller collects the high implied volatility of the downside strike twice, which is why the trade is often done for a credit on equity indices. That premium pays for crash risk.
- *Dividends.* With a continuous dividend yield $q$, each put is priced with $Se^{-q\tau}$ in place of $S$ and $r$ replaced by $r-q$ in $d_1$ and $d_2$, and the delta becomes $e^{-q\tau}\big[N(d_1^{(2)}) - 2N(d_1^{(1)}) + 1\big]$.

---

### C.4 Put Backspread (`explore/put-backspread.html`)

Leg form: $X = 2X_P(K_1) - X_P(K_2)$, minus the put ratio spread's.

#### `definition`

A put backspread sells one put struck at $K_2$ and buys two puts struck at $K_1 < K_2$, with the same expiry: the reverse of the put ratio spread. The put sold pays for most or all of the two puts bought, and you receive $D_0 = P_0(K_2) - 2P_0(K_1)$ (a credit when positive, a debit when negative). The position profits from a large sell-off and loses most if the spot ends at $K_1$.

#### `payoff`

$$\text{Payoff} = 2(K_1 - S_T)^+ - (K_2 - S_T)^+, \qquad \text{P\&L}_T = D_0 + 2(K_1 - S_T)^+ - (K_2 - S_T)^+ .$$

#### `price`

$$V = -\big[P(K_2) - 2P(K_1)\big] = e^{-r\tau}\Big[2K_1N\big(-d_2^{(1)}\big) - K_2N\big(-d_2^{(2)}\big)\Big] - S\Big[2N\big(-d_1^{(1)}\big) - N\big(-d_1^{(2)}\big)\Big],$$

then the $d$ line.

Derivation box, title *Derivation*:

The position is the put ratio spread reversed, so $V = -\big[P(K_2) - 2P(K_1)\big]$. The ratio spread's price is derived on the [Put Ratio Spread](put-ratio-spread.html) page.

#### `after-plot`

Derivation box, title *Bounds and breakevens*:

At expiry the payoff is $0$ above $K_2$, $-(K_2 - S_T)$ between the strikes, and $(2K_1 - K_2) - S_T$ below $K_1$. Hence

$$\text{Max loss} = K_2 - K_1 - D_0, \qquad \text{Breakevens} = 2K_1 - K_2 + D_0 \;\text{ and }\; K_2 - D_0, \qquad \text{Max gain} = 2K_1 - K_2 + D_0 .$$

The maximum loss is reached at $S_T = K_1$, the maximum gain if the stock goes to zero. Above $K_2$ the position keeps the credit $D_0$ (or loses the debit $-D_0$ when $D_0 < 0$, and then has only the lower breakeven).

#### `when`

- You expect a large sell-off, or a jump in volatility, and want downside convexity at little or no cost.
- *Crash protection*: below the lower breakeven the position gains like a long put, and the gain accelerates as volatility rises in the sell-off.
- You are *long volatility* below $K_2$: long gamma and vega, with time decay against you.
- The worst outcome is a moderate fall that stops at $K_1$: the put sold is in the money and the puts bought expire worthless, for a loss of $K_2 - K_1 - D_0$.
- *Skew*: the two puts bought at $K_1$ trade at a higher implied volatility than the put sold, which makes the backspread more expensive on equities than a single Black-Scholes volatility suggests.

#### `exposure`

| Greek | Range | Effect |
|---|---|---|
| Delta | $(-1,\,1)$ | Short below $K_1$, where the second put bought dominates, long above it. |
| Gamma | $(-\infty,\,+\infty)$ | Long convexity below $K_2$, short above it. |
| Vega | $(-\infty,\,+\infty)$ | Gains from rising volatility below $K_2$, loses above it. |
| Theta | $(-\infty,\,+\infty)$ | Loses value with time below $K_2$, gains above it; gains again far below $K_1$. |
| Rho | $\big(-(2K_1-K_2)\tau e^{-r\tau},\,K_2\tau e^{-r\tau}\big)$ | Negative below $K_1$, positive above it. |

#### Greek articles

| Greek | Explicit form | Paragraph |
|---|---|---|
| Delta | $2N\big(d_1^{(1)}\big) - N\big(d_1^{(2)}\big) - 1$ | Between −1 and 1: positive while the put sold dominates, negative below $K_1$, where the net position is one long put. As expiry approaches it sharpens into steps: −1 below $K_1$, 1 between the strikes, 0 above $K_2$. |
| Gamma | $\dfrac{2N'\big(d_1^{(1)}\big) - N'\big(d_1^{(2)}\big)}{S\sigma\sqrt{\tau}}$ | Negative above $K_2$, positive below it: the two puts bought outweigh the put sold once the spot falls past the upper strike. Delta-hedged, the position gains from large moves near and below $K_1$. |
| Vega | $S\sqrt{\tau}\Big[2N'\big(d_1^{(1)}\big) - N'\big(d_1^{(2)}\big)\Big]$ | Positive below $K_2$, largest near $K_1$: the position gains when implied volatility rises, which on equities usually comes with the sell-off it is built for. Negative only when the spot is well above $K_2$. |
| Theta | $-\dfrac{S\sigma}{2\sqrt{\tau}}\Big[2N'\big(d_1^{(1)}\big) - N'\big(d_1^{(2)}\big)\Big] + re^{-r\tau}\Big[2K_1N\big(-d_2^{(1)}\big) - K_2N\big(-d_2^{(2)}\big)\Big]$ | Negative below $K_2$, most negative near $K_1$: the cost of the long convexity. Positive above $K_2$, and again far below $K_1$, where the two puts bought are mostly the present value of their strikes. |
| Rho | $-\tau e^{-r\tau}\Big[2K_1N\big(-d_2^{(1)}\big) - K_2N\big(-d_2^{(2)}\big)\Big]$ | Positive above $K_1$, negative below it, where the position is net long one put. Small for short-dated options. |
| Vanna | $-\dfrac{2N'\big(d_1^{(1)}\big)\,d_2^{(1)} - N'\big(d_1^{(2)}\big)\,d_2^{(2)}}{\sigma}$ | Positive below $K_1$ and above $K_2$, negative between the strikes: the mirror image of the put ratio spread's. |
| Volga | $\dfrac{S\sqrt{\tau}}{\sigma}\Big[2N'\big(d_1^{(1)}\big)\,d_1^{(1)}d_2^{(1)} - N'\big(d_1^{(2)}\big)\,d_1^{(2)}d_2^{(2)}\Big]$ | Positive below $K_1$, negative above $K_2$: large volatility moves help when the spot is near or below the puts bought. |
| Charm | $-\dfrac{2N'\big(d_1^{(1)}\big)\big(2r\tau - d_2^{(1)}\sigma\sqrt{\tau}\big) - N'\big(d_1^{(2)}\big)\big(2r\tau - d_2^{(2)}\sigma\sqrt{\tau}\big)}{2\tau\,\sigma\sqrt{\tau}}$ | How the hedge drifts overnight with no move in the spot: delta moves toward −1 below $K_1$, toward 1 between the strikes, and toward 0 above $K_2$. |
| Veta | $S\Big[2N'\big(d_1^{(1)}\big)\Big(\dfrac{r\,d_1^{(1)}}{\sigma} - \dfrac{1 + d_1^{(1)}d_2^{(1)}}{2\sqrt{\tau}}\Big) - N'\big(d_1^{(2)}\big)\Big(\dfrac{r\,d_1^{(2)}}{\sigma} - \dfrac{1 + d_1^{(2)}d_2^{(2)}}{2\sqrt{\tau}}\Big)\Big]$ | Negative below $K_2$, positive above it: the long vega of the two puts bought shrinks with time. |
| Speed | $-\dfrac{1}{S^2\sigma\sqrt{\tau}}\Big[2N'\big(d_1^{(1)}\big)\Big(1 + \dfrac{d_1^{(1)}}{\sigma\sqrt{\tau}}\Big) - N'\big(d_1^{(2)}\big)\Big(1 + \dfrac{d_1^{(2)}}{\sigma\sqrt{\tau}}\Big)\Big]$ | Positive below $K_1$ and above $K_2$, negative between: the mirror image of the put ratio spread's. |

#### Derivations (all ten, short pattern)

> The put backspread is worth $V = -\big[P(K_2) - 2P(K_1)\big]$, minus the put ratio spread, so its *[Greek]* is minus the ratio spread's: $\;X = 2X_P(K_1) - X_P(K_2) = $ *[explicit form]*. The put ratio spread's *[Greek]* is derived on the [Put Ratio Spread *[Greek]*](greek.html?s=put-ratio-spread&g=*[key]*) page.

#### `notes`

- *Worst case at $K_1$.* The maximum loss, $K_2 - K_1 - D_0$, is reached if the spot ends exactly at $K_1$. Before expiry, a slow decline toward $K_1$ also loses through time decay.
- *Early assignment.* Deep in the money, the put sold at $K_2$ can be assigned early even without dividends (see the Long Put page); the puts bought cover it.
- *Skew.* The puts bought at $K_1$ carry the high implied volatility of the downside: the protection is real, but priced accordingly.
- *Dividends.* With a continuous dividend yield $q$, each put is priced with $Se^{-q\tau}$ in place of $S$ and $r$ replaced by $r-q$ in $d_1$ and $d_2$, and the delta becomes $e^{-q\tau}\big[2N(d_1^{(1)}) - N(d_1^{(2)}) - 1\big]$.

---

### C.5 Long Straddle (`explore/long-straddle.html`)

Leg form: $X = X_C(K) + X_P(K)$.

#### `definition`

A long straddle buys a call and a put with the same strike $K$, usually at the money, and the same expiry. You pay both premiums, $C_0 + P_0$, and gain if the underlying moves far enough in either direction: the position is a bet on the size of the move, not its direction.

#### `payoff`

$$\text{Payoff} = (S_T - K)^+ + (K - S_T)^+ = \lvert S_T - K\rvert, \qquad \text{P\&L}_T = \lvert S_T - K\rvert - C_0 - P_0 .$$

#### `price`

$$V = C + P = S\big[2N(d_1) - 1\big] + Ke^{-r\tau}\big[1 - 2N(d_2)\big],$$

then the one-strike $d_{1,2}$ line.

Derivation box, title *Derivation*:

The position holds one call and one put at the same strike, so $V = C + P$. With the prices from the [Long Call](long-call.html) and [Long Put](long-put.html) pages:

$$V = S\,N(d_1) - Ke^{-r\tau}N(d_2) + Ke^{-r\tau}N(-d_2) - S\,N(-d_1),$$

and $N(-x) = 1 - N(x)$ gives the formula. $\blacksquare$

#### `after-plot`

Derivation box, title *Breakevens and the move priced in*:

The payoff $\lvert S_T - K\rvert$ is never negative and is zero at the strike, so at expiry

$$\text{Max loss} = C_0 + P_0, \qquad \text{Breakevens} = K \pm (C_0 + P_0),$$

and the gain is unlimited above the strike, up to $K - C_0 - P_0$ below it.

The price is the market's estimate of the absolute move. With $r = 0$ and $S = K$, $d_{1,2} = \pm\tfrac12\sigma\sqrt{\tau}$ and, by parity, $C = P = S\big[N(\tfrac12\sigma\sqrt{\tau}) - N(-\tfrac12\sigma\sqrt{\tau})\big]$. For small $\sigma\sqrt{\tau}$ this is $S\sigma\sqrt{\tau}\,N'(0) = S\sigma\sqrt{\tau}/\sqrt{2\pi}$, so

$$C + P \approx \sqrt{2/\pi}\;S\sigma\sqrt{\tau} \approx 0.8\,S\sigma\sqrt{\tau} .$$

This is the expected absolute move $\mathbb{E}\lvert S_T - S\rvert$ when $S_T - S$ is normal with standard deviation $S\sigma\sqrt{\tau}$, since $\mathbb{E}\lvert Z\rvert = \sqrt{2/\pi}$ for a standard normal $Z$. With $\sigma = 20\%$ and three months, $0.8 \times 100 \times 0.2 \times 0.5 = 8.0$, close to the price on the plot.

#### `when`

- You expect a large move but do not know its direction: earnings, a central-bank decision, an election, a court ruling.
- You are *long volatility*: the position gains when implied volatility rises and, delta-hedged, when the stock moves more than implied volatility predicted.
- The price is *time decay*: if the stock stays near the strike, both premiums decay toward zero, and the loss is largest, $C_0 + P_0$, if it ends exactly at $K$.
- The breakevens, $K \pm (C_0 + P_0)$, are the move the market prices in. The trade is worth doing only when you expect the realized move to exceed it.
- *Volatility crush*: implied volatility usually rises into a scheduled event and collapses right after it, so a straddle bought before an event can lose even if the stock moves, when the move is smaller than priced.

#### `exposure`

| Greek | Range | Effect |
|---|---|---|
| Delta | $(-1,\,1)$ | Short below the strike, long above it; close to zero at the money. |
| Gamma | $(0,\,+\infty)$ | Hedged, the position gains from large moves either way. |
| Vega | $(0,\,+\infty)$ | Gains when implied volatility rises. |
| Theta | $(-\infty,\,rKe^{-r\tau})$ | Loses value as time passes, fastest at the money. |
| Rho | $(-K\tau e^{-r\tau},\,K\tau e^{-r\tau})$ | Small at the money: the call's and the put's rhos offset. |

#### Greek articles

| Greek | Explicit form | Paragraph |
|---|---|---|
| Delta | $2N(d_1) - 1$ | Between −1 and 1: the call's delta plus the put's. Slightly positive at the money, because $d_1 > 0$ when $S = K$; −1 far below the strike and 1 far above it. As expiry approaches it sharpens into a step at the strike. |
| Gamma | $\dfrac{2N'(d_1)}{S\sigma\sqrt{\tau}}$ | Positive and twice the call's: the straddle is the most concentrated long-gamma position on its strike. Delta-hedged, it gains about $\tfrac12\Gamma(\delta S)^2$ on a move in either direction; the exposure peaks at the strike and grows as expiry approaches. |
| Vega | $2S\sqrt{\tau}\,N'(d_1)$ | Positive and twice the call's: the position gains when implied volatility rises. Largest at the money and for long maturities. |
| Theta | $-\dfrac{S\sigma\,N'(d_1)}{\sqrt{\tau}} - rKe^{-r\tau}\big[2N(d_2) - 1\big]$ | Negative near the strike, about twice the decay of one option: the cost of the long gamma. Positive only far below the strike, where the put is mostly the present value of $K$. |
| Rho | $K\tau e^{-r\tau}\big[2N(d_2) - 1\big]$ | The call's positive rho plus the put's negative one: close to zero at the money, negative below the strike, positive above it. Small for short-dated options. |
| Vanna | $-\dfrac{2N'(d_1)\,d_2}{\sigma}$ | Twice the call's: positive below the strike, negative above it. A rise in volatility pulls the delta toward zero on both sides, so the position becomes less directional when volatility rises. |
| Volga | $\dfrac{2S\sqrt{\tau}\,N'(d_1)\,d_1 d_2}{\sigma}$ | Twice the call's: positive on both sides of the strike, slightly negative only in a narrow band around $S = Ke^{-r\tau}$. Away from the strike, large volatility moves help more than vega alone suggests. |
| Charm | $-N'(d_1)\,\dfrac{2r\tau - d_2\,\sigma\sqrt{\tau}}{\tau\,\sigma\sqrt{\tau}}$ | How the hedge drifts overnight with no move in the spot: delta moves toward −1 below the strike and toward 1 above it, so a hedged straddle needs rebalancing even when the stock does not move. |
| Veta | $2S\,N'(d_1)\left(\dfrac{r\,d_1}{\sigma} - \dfrac{1 + d_1 d_2}{2\sqrt{\tau}}\right)$ | Typically negative: the long vega shrinks as expiry approaches. |
| Speed | $-\dfrac{2N'(d_1)}{S^2\sigma\sqrt{\tau}}\left(1 + \dfrac{d_1}{\sigma\sqrt{\tau}}\right)$ | Positive below the gamma peak, which sits slightly below the strike, and negative above it. |

#### Derivations

**All ten** (same pattern):

> The long straddle is worth $V = C(K) + P(K)$. Greeks add across legs, so its *[Greek]* is the call's plus the put's: $\;X = X_C(K) + X_P(K) = $ *[explicit form]*. *[step]* The call's and the put's *[Greek]* are derived on the [Long Call *[Greek]*](greek.html?s=long-call&g=*[key]*) and [Long Put *[Greek]*](greek.html?s=long-put&g=*[key]*) pages.

Steps:
- delta: *$N(d_1) + \big(N(d_1) - 1\big) = 2N(d_1) - 1$.*
- gamma, vega, vanna, volga, charm, veta, speed: *The put's [Greek] equals the call's (Long Put page), so the straddle's is twice the call's.*
- theta: *$\Big[-\dfrac{S\sigma N'(d_1)}{2\sqrt{\tau}} - rKe^{-r\tau}N(d_2)\Big] + \Big[-\dfrac{S\sigma N'(d_1)}{2\sqrt{\tau}} + rKe^{-r\tau}N(-d_2)\Big]$, and $N(-d_2) = 1 - N(d_2)$.*
- rho: *$K\tau e^{-r\tau}N(d_2) - K\tau e^{-r\tau}N(-d_2)$, and $N(-d_2) = 1 - N(d_2)$.*

*Check* lines (delta, theta, rho only):
- delta: *By parity, $V = 2C - S + Ke^{-r\tau}$, so $\Delta = 2N(d_1) - 1$: twice the call's delta, minus the share's.*
- theta: *By parity, $V = 2C - S + Ke^{-r\tau}$; the share has no theta and the bond's is $rKe^{-r\tau}$, so $\Theta = 2\Theta_C + rKe^{-r\tau}$, which gives the same result.*
- rho: *By parity, $\rho = 2\rho_C - K\tau e^{-r\tau} = K\tau e^{-r\tau}\big[2N(d_2) - 1\big]$.*

#### `notes`

- *Time decay.* The straddle loses most when nothing happens. Desks size it by comparing the move they expect with the breakevens, $K \pm (C_0 + P_0)$, and by the decay they can afford while waiting.
- *Volatility crush.* Around scheduled events, implied volatility is bid up before the date and collapses right after. A straddle held through the event wins only if the realized move beats the move priced in.
- *Delta hedging.* Delta-hedged, the straddle earns about $\tfrac12\Gamma S^2\big(\sigma_{\text{realized}}^2 - \sigma^2\big)\,\delta t$ per period $\delta t$: it gains when the stock moves more than implied volatility predicted, whatever the direction.
- *Early exercise.* Deep in the money, the put can be worth exercising early, even without dividends (see the Long Put page).
- *Dividends.* With a continuous dividend yield $q$, each option is priced with $Se^{-q\tau}$ in place of $S$ and $r$ replaced by $r-q$ in $d_1$ and $d_2$, and the delta becomes $e^{-q\tau}\big[2N(d_1) - 1\big]$.

---

### C.6 Short Straddle (`explore/short-straddle.html`)

Leg form: $X = -\big[X_C(K) + X_P(K)\big]$, minus the long straddle's.

#### `definition`

A short straddle sells a call and a put with the same strike $K$, usually at the money, and the same expiry. You receive both premiums, $C_0 + P_0$, and keep them in full if the underlying ends at the strike; you lose if it moves further than the premiums in either direction.

#### `payoff`

$$\text{Payoff} = -\lvert S_T - K\rvert, \qquad \text{P\&L}_T = C_0 + P_0 - \lvert S_T - K\rvert .$$

#### `price`

$$V = -(C + P) = S\big[1 - 2N(d_1)\big] - Ke^{-r\tau}\big[1 - 2N(d_2)\big],$$

then the one-strike $d_{1,2}$ line.

Derivation box, title *Derivation*:

The seller receives the long straddle's value today and owes its payoff at expiry, so the position is worth minus the long straddle. Its price is derived on the [Long Straddle](long-straddle.html) page.

#### `after-plot`

Derivation box, title *Breakevens and the worst case*:

At expiry the position pays $-\lvert S_T - K\rvert$, so

$$\text{Max gain} = C_0 + P_0, \qquad \text{Breakevens} = K \pm (C_0 + P_0),$$

with the maximum gain at $S_T = K$. The loss is unlimited above the strike, and reaches $K - C_0 - P_0$ if the stock goes to zero.

#### `when`

- You expect the underlying to stay near the strike and implied volatility to fall.
- You are *short volatility*: the position earns time decay and, delta-hedged, gains when the stock moves less than implied volatility predicted.
- Selling straddles collects the *volatility risk premium*: implied volatility is on average above the volatility later realized, so the trade earns most of the time.
- The price is an *unlimited loss* above the strike and a large loss below it: one large move can erase many months of premium.
- Desks sell straddles when implied volatility is high relative to the move they expect, typically right before an event if they expect a smaller move than priced.

#### `exposure`

| Greek | Range | Effect |
|---|---|---|
| Delta | $(-1,\,1)$ | Long below the strike, short above it; close to zero at the money. |
| Gamma | $(-\infty,\,0)$ | Hedged, the position loses on large moves either way. |
| Vega | $(-\infty,\,0)$ | Loses when implied volatility rises. |
| Theta | $(-rKe^{-r\tau},\,+\infty)$ | Gains as time passes, fastest at the money. |
| Rho | $(-K\tau e^{-r\tau},\,K\tau e^{-r\tau})$ | Small at the money: the call's and the put's rhos offset. |

#### Greek articles

| Greek | Explicit form | Paragraph |
|---|---|---|
| Delta | $1 - 2N(d_1)$ | Between −1 and 1: slightly negative at the money, 1 far below the strike and −1 far above it. The seller is short the move in either direction. |
| Gamma | $-\dfrac{2N'(d_1)}{S\sigma\sqrt{\tau}}$ | Negative and twice the short call's: delta-hedged, the position loses about $\tfrac12\lvert\Gamma\rvert(\delta S)^2$ on a move in either direction, most at the strike and close to expiry. |
| Vega | $-2S\sqrt{\tau}\,N'(d_1)$ | Negative: the position gains when implied volatility falls. Largest at the money. |
| Theta | $\dfrac{S\sigma\,N'(d_1)}{\sqrt{\tau}} + rKe^{-r\tau}\big[2N(d_2) - 1\big]$ | Positive near the strike: the seller earns the decay of both options. Negative only far below the strike, where the put sold is mostly the present value of $K$. |
| Rho | $-K\tau e^{-r\tau}\big[2N(d_2) - 1\big]$ | Close to zero at the money, positive below the strike, negative above it. Small for short-dated options. |
| Vanna | $\dfrac{2N'(d_1)\,d_2}{\sigma}$ | Negative below the strike, positive above it: as for the long straddle, a rise in volatility pulls the delta toward zero on both sides. |
| Volga | $-\dfrac{2S\sqrt{\tau}\,N'(d_1)\,d_1 d_2}{\sigma}$ | Negative on both sides of the strike: large volatility moves hurt the seller more than vega alone suggests. Slightly positive only in a narrow band around $S = Ke^{-r\tau}$. |
| Charm | $N'(d_1)\,\dfrac{2r\tau - d_2\,\sigma\sqrt{\tau}}{\tau\,\sigma\sqrt{\tau}}$ | How the hedge drifts overnight with no move in the spot: delta moves toward 1 below the strike and toward −1 above it. |
| Veta | $-2S\,N'(d_1)\left(\dfrac{r\,d_1}{\sigma} - \dfrac{1 + d_1 d_2}{2\sqrt{\tau}}\right)$ | Typically positive: the short vega shrinks as expiry approaches. |
| Speed | $\dfrac{2N'(d_1)}{S^2\sigma\sqrt{\tau}}\left(1 + \dfrac{d_1}{\sigma\sqrt{\tau}}\right)$ | Negative below the gamma peak and positive above it: the short gamma deepens as the spot approaches the strike from below, then fades above it. |

#### Derivations (all ten, short pattern)

> The short straddle is worth $V = -(C + P)$, minus the long straddle, so its *[Greek]* is minus the long straddle's: $\;X = $ *[explicit form]*. The long straddle's *[Greek]* is derived on the [Long Straddle *[Greek]*](greek.html?s=long-straddle&g=*[key]*) page.

#### `notes`

- *Unlimited loss.* The loss grows without bound in a rally and can reach $K - C_0 - P_0$ in a crash; a gap on news jumps through any stop. The position requires margin, which rises as the market moves.
- *Delta hedging.* Delta-hedged, the short straddle earns about $\tfrac12\lvert\Gamma\rvert S^2\big(\sigma^2 - \sigma_{\text{realized}}^2\big)\,\delta t$ per period: it wins when the stock moves less than implied volatility predicted, and loses fast when it moves more.
- *Early assignment.* The put sold can be assigned early when deep in the money, even without dividends; the call sold, just before an ex-dividend date.
- *Dividends.* With a continuous dividend yield $q$, each option is priced with $Se^{-q\tau}$ in place of $S$ and $r$ replaced by $r-q$ in $d_1$ and $d_2$, and the delta becomes $e^{-q\tau}\big[1 - 2N(d_1)\big]$.

---

### C.7 Long Strangle (`explore/long-strangle.html`)

Leg form: $X = X_P(K_1) + X_C(K_2)$.

#### `definition`

A long strangle buys a put struck at $K_1$ and a call struck at $K_2 > K_1$, both usually out of the money, with the same expiry. You pay $D_0 = P_0(K_1) + C_0(K_2)$, less than for a straddle, but the position needs a larger move to pay: the underlying must leave the range between the strikes.

#### `payoff`

$$\text{Payoff} = (K_1 - S_T)^+ + (S_T - K_2)^+, \qquad \text{P\&L}_T = (K_1 - S_T)^+ + (S_T - K_2)^+ - D_0 .$$

#### `price`

$$V = P(K_1) + C(K_2) = S\Big[N\big(d_1^{(2)}\big) - N\big(-d_1^{(1)}\big)\Big] + e^{-r\tau}\Big[K_1N\big(-d_2^{(1)}\big) - K_2N\big(d_2^{(2)}\big)\Big],$$

then the $d$ line.

Derivation box, title *Derivation*:

The position holds one put at $K_1$ and one call at $K_2$, so $V = P(K_1) + C(K_2)$. With the prices from the [Long Put](long-put.html) and [Long Call](long-call.html) pages, each evaluated at its own strike:

$$V = K_1e^{-r\tau}N\big(-d_2^{(1)}\big) - S\,N\big(-d_1^{(1)}\big) + S\,N\big(d_1^{(2)}\big) - K_2e^{-r\tau}N\big(d_2^{(2)}\big),$$

and grouping the terms in $S$ and in $e^{-r\tau}$ gives the formula. $\blacksquare$

#### `after-plot`

Derivation box, title *Breakevens, and the straddle*:

At expiry the payoff is $K_1 - S_T$ below $K_1$, zero between the strikes, and $S_T - K_2$ above $K_2$. Hence

$$\text{Max loss} = D_0, \qquad \text{Breakevens} = K_1 - D_0 \;\text{ and }\; K_2 + D_0,$$

with the maximum loss anywhere between the strikes. The gain is unlimited above, and reaches $K_1 - D_0$ if the stock goes to zero.

Compared with a straddle struck halfway between the strikes, the strangle costs less and loses less if the spot stays in the middle, but its breakevens are further apart: it needs a larger move to pay.

#### `when`

- You expect a large move in either direction and want a cheaper position than the straddle.
- *Lower cost, wider breakevens*: both options are out of the money, so the premium is smaller, but the underlying must move beyond $K_1 - D_0$ or $K_2 + D_0$ for the position to pay.
- You are *long volatility*: long gamma and vega, with time decay against you, as for the straddle but with less of each in the middle of the range.
- *Volatility of volatility*: two out-of-the-money options carry large volga, so strangles are the standard trade on large moves in implied volatility itself.
- *Skew*: on equities the put at $K_1$ usually trades at a higher implied volatility than the call at $K_2$, so the downside half of the strangle costs more than a single Black-Scholes volatility suggests.

#### `exposure`

| Greek | Range | Effect |
|---|---|---|
| Delta | $(-1,\,1)$ | Short below the range, long above it; close to zero between the strikes. |
| Gamma | $(0,\,+\infty)$ | Hedged, the position gains from large moves either way. |
| Vega | $(0,\,+\infty)$ | Gains when implied volatility rises. |
| Theta | $(-\infty,\,rK_1e^{-r\tau})$ | Loses value as time passes. |
| Rho | $(-K_1\tau e^{-r\tau},\,K_2\tau e^{-r\tau})$ | Negative below the range, positive above it; small for short maturities. |

#### Greek articles

| Greek | Explicit form | Paragraph |
|---|---|---|
| Delta | $N\big(d_1^{(1)}\big) + N\big(d_1^{(2)}\big) - 1$ | Between −1 and 1: the put's delta plus the call's. Close to zero between the strikes, where both options are out of the money; −1 far below $K_1$ and 1 far above $K_2$. As expiry approaches: −1 below $K_1$, 0 between the strikes, 1 above $K_2$. |
| Gamma | $\dfrac{N'\big(d_1^{(1)}\big) + N'\big(d_1^{(2)}\big)}{S\sigma\sqrt{\tau}}$ | Positive everywhere, with a peak near each strike: the position is long convexity on both sides. Near expiry the two peaks separate, and gamma falls between the strikes, where neither option is close to the money. |
| Vega | $S\sqrt{\tau}\Big[N'\big(d_1^{(1)}\big) + N'\big(d_1^{(2)}\big)\Big]$ | Positive: the position gains when implied volatility rises. In the middle of the range it is smaller than the straddle's, since both options are out of the money. |
| Theta | $-\dfrac{S\sigma}{2\sqrt{\tau}}\Big[N'\big(d_1^{(1)}\big) + N'\big(d_1^{(2)}\big)\Big] + re^{-r\tau}\Big[K_1N\big(-d_2^{(1)}\big) - K_2N\big(d_2^{(2)}\big)\Big]$ | Negative except far below $K_1$: the cost of the long convexity, smaller than the straddle's in the middle of the range. Far below $K_1$ the put is mostly the present value of $K_1$, and theta turns positive. |
| Rho | $\tau e^{-r\tau}\Big[K_2N\big(d_2^{(2)}\big) - K_1N\big(-d_2^{(1)}\big)\Big]$ | Negative below $K_1$, where the put dominates, positive above $K_2$, where the call does. Small for short-dated options. |
| Vanna | $-\dfrac{N'\big(d_1^{(1)}\big)\,d_2^{(1)} + N'\big(d_1^{(2)}\big)\,d_2^{(2)}}{\sigma}$ | Positive below $K_1$, negative above $K_2$: as for the straddle, a rise in volatility pulls the delta toward zero on both sides. |
| Volga | $\dfrac{S\sqrt{\tau}}{\sigma}\Big[N'\big(d_1^{(1)}\big)\,d_1^{(1)}d_2^{(1)} + N'\big(d_1^{(2)}\big)\,d_1^{(2)}d_2^{(2)}\Big]$ | Positive except in narrow bands near each strike, and much larger than the straddle's between the strikes: two out-of-the-money options gain more from large volatility moves than vega alone suggests. |
| Charm | $-\dfrac{N'\big(d_1^{(1)}\big)\big(2r\tau - d_2^{(1)}\sigma\sqrt{\tau}\big) + N'\big(d_1^{(2)}\big)\big(2r\tau - d_2^{(2)}\sigma\sqrt{\tau}\big)}{2\tau\,\sigma\sqrt{\tau}}$ | How the hedge drifts overnight with no move in the spot: delta moves toward −1 below $K_1$, toward 1 above $K_2$, and toward 0 between the strikes. |
| Veta | $S\Big[N'\big(d_1^{(1)}\big)\Big(\dfrac{r\,d_1^{(1)}}{\sigma} - \dfrac{1 + d_1^{(1)}d_2^{(1)}}{2\sqrt{\tau}}\Big) + N'\big(d_1^{(2)}\big)\Big(\dfrac{r\,d_1^{(2)}}{\sigma} - \dfrac{1 + d_1^{(2)}d_2^{(2)}}{2\sqrt{\tau}}\Big)\Big]$ | Typically negative: the long vega shrinks as expiry approaches. |
| Speed | $-\dfrac{1}{S^2\sigma\sqrt{\tau}}\Big[N'\big(d_1^{(1)}\big)\Big(1 + \dfrac{d_1^{(1)}}{\sigma\sqrt{\tau}}\Big) + N'\big(d_1^{(2)}\big)\Big(1 + \dfrac{d_1^{(2)}}{\sigma\sqrt{\tau}}\Big)\Big]$ | Positive below $K_1$, negative above $K_2$, changing sign between the strikes as gamma moves from one peak to the other. |

#### Derivations (all ten, same pattern)

> The long strangle is worth $V = P(K_1) + C(K_2)$. Greeks add across legs, so its *[Greek]* is the put's at $K_1$ plus the call's at $K_2$: $\;X = X_P(K_1) + X_C(K_2) = $ *[explicit form]*. The put's and the call's *[Greek]* are derived on the [Long Put *[Greek]*](greek.html?s=long-put&g=*[key]*) and [Long Call *[Greek]*](greek.html?s=long-call&g=*[key]*) pages; here $d_1$ and $d_2$ are evaluated at each strike.

For delta, write the middle step: $\big(N(d_1^{(1)}) - 1\big) + N(d_1^{(2)})$.

#### `notes`

- *Time decay.* If the spot stays between the strikes, both options expire worthless and the loss is the full premium $D_0$.
- *Skew.* The cost of a strangle depends on the implied volatility at both strikes, not on a single volatility: on equities the put is the expensive half.
- *Early exercise.* Deep in the money, the put can be worth exercising early, even without dividends (see the Long Put page).
- *Dividends.* With a continuous dividend yield $q$, each option is priced with $Se^{-q\tau}$ in place of $S$ and $r$ replaced by $r-q$ in $d_1$ and $d_2$, and the delta becomes $e^{-q\tau}\big[N(d_1^{(1)}) + N(d_1^{(2)}) - 1\big]$.

---

### C.8 Short Strangle (`explore/short-strangle.html`)

Leg form: $X = -\big[X_P(K_1) + X_C(K_2)\big]$, minus the long strangle's.

#### `definition`

A short strangle sells a put struck at $K_1$ and a call struck at $K_2 > K_1$, both usually out of the money, with the same expiry. You receive $D_0 = P_0(K_1) + C_0(K_2)$ and keep all of it if the underlying ends between the strikes.

#### `payoff`

$$\text{Payoff} = -\big[(K_1 - S_T)^+ + (S_T - K_2)^+\big], \qquad \text{P\&L}_T = D_0 - (K_1 - S_T)^+ - (S_T - K_2)^+ .$$

#### `price`

$$V = -\big[P(K_1) + C(K_2)\big] = S\Big[N\big(-d_1^{(1)}\big) - N\big(d_1^{(2)}\big)\Big] - e^{-r\tau}\Big[K_1N\big(-d_2^{(1)}\big) - K_2N\big(d_2^{(2)}\big)\Big],$$

then the $d$ line.

Derivation box, title *Derivation*:

The seller receives the long strangle's value today and owes its payoff at expiry, so the position is worth minus the long strangle. Its price is derived on the [Long Strangle](long-strangle.html) page.

#### `after-plot`

Derivation box, title *Breakevens and the worst case*:

At expiry

$$\text{Max gain} = D_0, \qquad \text{Breakevens} = K_1 - D_0 \;\text{ and }\; K_2 + D_0,$$

with the maximum gain anywhere between the strikes. The loss is unlimited above, and reaches $K_1 - D_0$ if the stock goes to zero.

#### `when`

- You expect the underlying to stay within a range and implied volatility to fall.
- *A wider margin than the short straddle*: the full premium is kept anywhere between the strikes, but the premium is smaller.
- You are *short volatility*: the position earns time decay and, delta-hedged, gains when the stock moves less than implied volatility predicted.
- The price is an *unlimited loss* above $K_2 + D_0$ and a large loss below $K_1 - D_0$. Losses come in large moves, often together with a rise in implied volatility.
- On equity indices the put sold collects the rich downside skew; that premium pays for crash risk.

#### `exposure`

| Greek | Range | Effect |
|---|---|---|
| Delta | $(-1,\,1)$ | Long below the range, short above it; close to zero between the strikes. |
| Gamma | $(-\infty,\,0)$ | Hedged, the position loses on large moves either way. |
| Vega | $(-\infty,\,0)$ | Loses when implied volatility rises. |
| Theta | $(-rK_1e^{-r\tau},\,+\infty)$ | Gains as time passes. |
| Rho | $(-K_2\tau e^{-r\tau},\,K_1\tau e^{-r\tau})$ | Positive below the range, negative above it; small for short maturities. |

#### Greek articles

| Greek | Explicit form | Paragraph |
|---|---|---|
| Delta | $1 - N\big(d_1^{(1)}\big) - N\big(d_1^{(2)}\big)$ | Between −1 and 1: close to zero between the strikes, 1 far below $K_1$ and −1 far above $K_2$. The seller is short the move in either direction. |
| Gamma | $-\dfrac{N'\big(d_1^{(1)}\big) + N'\big(d_1^{(2)}\big)}{S\sigma\sqrt{\tau}}$ | Negative everywhere, most near each strike: delta-hedged, the position loses on large moves in either direction. |
| Vega | $-S\sqrt{\tau}\Big[N'\big(d_1^{(1)}\big) + N'\big(d_1^{(2)}\big)\Big]$ | Negative: the position gains when implied volatility falls. |
| Theta | $\dfrac{S\sigma}{2\sqrt{\tau}}\Big[N'\big(d_1^{(1)}\big) + N'\big(d_1^{(2)}\big)\Big] - re^{-r\tau}\Big[K_1N\big(-d_2^{(1)}\big) - K_2N\big(d_2^{(2)}\big)\Big]$ | Positive except far below $K_1$: the seller earns the decay of both options. Far below $K_1$ the put sold is mostly the present value of $K_1$, and theta turns negative. |
| Rho | $\tau e^{-r\tau}\Big[K_1N\big(-d_2^{(1)}\big) - K_2N\big(d_2^{(2)}\big)\Big]$ | Positive below $K_1$, negative above $K_2$. Small for short-dated options. |
| Vanna | $\dfrac{N'\big(d_1^{(1)}\big)\,d_2^{(1)} + N'\big(d_1^{(2)}\big)\,d_2^{(2)}}{\sigma}$ | Negative below $K_1$, positive above $K_2$: a rise in volatility pulls the delta toward zero on both sides. |
| Volga | $-\dfrac{S\sqrt{\tau}}{\sigma}\Big[N'\big(d_1^{(1)}\big)\,d_1^{(1)}d_2^{(1)} + N'\big(d_1^{(2)}\big)\,d_1^{(2)}d_2^{(2)}\Big]$ | Negative except in narrow bands near each strike: large volatility moves hurt the seller more than vega alone suggests, far more than for the short straddle between the strikes. The short strangle is short the volatility of volatility. |
| Charm | $\dfrac{N'\big(d_1^{(1)}\big)\big(2r\tau - d_2^{(1)}\sigma\sqrt{\tau}\big) + N'\big(d_1^{(2)}\big)\big(2r\tau - d_2^{(2)}\sigma\sqrt{\tau}\big)}{2\tau\,\sigma\sqrt{\tau}}$ | How the hedge drifts overnight with no move in the spot: delta moves toward 1 below $K_1$, toward −1 above $K_2$, and toward 0 between the strikes. |
| Veta | $-S\Big[N'\big(d_1^{(1)}\big)\Big(\dfrac{r\,d_1^{(1)}}{\sigma} - \dfrac{1 + d_1^{(1)}d_2^{(1)}}{2\sqrt{\tau}}\Big) + N'\big(d_1^{(2)}\big)\Big(\dfrac{r\,d_1^{(2)}}{\sigma} - \dfrac{1 + d_1^{(2)}d_2^{(2)}}{2\sqrt{\tau}}\Big)\Big]$ | Typically positive: the short vega shrinks as expiry approaches. |
| Speed | $\dfrac{1}{S^2\sigma\sqrt{\tau}}\Big[N'\big(d_1^{(1)}\big)\Big(1 + \dfrac{d_1^{(1)}}{\sigma\sqrt{\tau}}\Big) + N'\big(d_1^{(2)}\big)\Big(1 + \dfrac{d_1^{(2)}}{\sigma\sqrt{\tau}}\Big)\Big]$ | Negative below $K_1$, positive above $K_2$, changing sign between the strikes. |

#### Derivations (all ten, short pattern)

> The short strangle is worth $V = -\big[P(K_1) + C(K_2)\big]$, minus the long strangle, so its *[Greek]* is minus the long strangle's: $\;X = $ *[explicit form]*. The long strangle's *[Greek]* is derived on the [Long Strangle *[Greek]*](greek.html?s=long-strangle&g=*[key]*) page.

#### `notes`

- *Unlimited loss.* The loss grows without bound in a rally and can reach $K_1 - D_0$ in a crash. The position requires margin, which rises as the market moves away from the range.
- *Early assignment.* The put sold can be assigned early when deep in the money, even without dividends; the call sold, just before an ex-dividend date.
- *Skew.* The seller collects the implied volatility of both wings, richest on the downside on equities. It is earned most of the time and given back in sharp moves.
- *Dividends.* With a continuous dividend yield $q$, each option is priced with $Se^{-q\tau}$ in place of $S$ and $r$ replaced by $r-q$ in $d_1$ and $d_2$, and the delta becomes $e^{-q\tau}\big[1 - N(d_1^{(1)}) - N(d_1^{(2)})\big]$.

---

### C.9 Long Guts (`explore/long-guts.html`)

Leg form: $X = X_C(K_1) + X_P(K_2)$.

#### `definition`

A long guts buys a call struck at $K_1$ and a put struck at $K_2 > K_1$, both in the money, with the same expiry. You pay $D_0 = C_0(K_1) + P_0(K_2)$, exactly $(K_2 - K_1)e^{-r\tau}$ more than for the strangle on the same strikes, and receive at least $K_2 - K_1$ at expiry: the strangle's shape, shifted up.

#### `payoff`

$$\text{Payoff} = (S_T - K_1)^+ + (K_2 - S_T)^+, \qquad \text{P\&L}_T = (S_T - K_1)^+ + (K_2 - S_T)^+ - D_0 .$$

#### `price`

$$V = C(K_1) + P(K_2) = S\Big[N\big(d_1^{(1)}\big) - N\big(-d_1^{(2)}\big)\Big] - e^{-r\tau}\Big[K_1N\big(d_2^{(1)}\big) - K_2N\big(-d_2^{(2)}\big)\Big],$$

then the $d$ line.

Derivation box, title *Derivation*:

The position holds one call at $K_1$ and one put at $K_2$, so $V = C(K_1) + P(K_2)$. With the prices from the [Long Call](long-call.html) and [Long Put](long-put.html) pages, each evaluated at its own strike:

$$V = S\,N\big(d_1^{(1)}\big) - K_1e^{-r\tau}N\big(d_2^{(1)}\big) + K_2e^{-r\tau}N\big(-d_2^{(2)}\big) - S\,N\big(-d_1^{(2)}\big),$$

and grouping the terms in $S$ and in $e^{-r\tau}$ gives the formula. $\blacksquare$

#### `after-plot`

Derivation box, title *The guts is a strangle plus a bond*:

By put-call parity at each strike, $C(K_1) = P(K_1) + S - K_1e^{-r\tau}$ and $P(K_2) = C(K_2) - S + K_2e^{-r\tau}$, so

$$C(K_1) + P(K_2) = P(K_1) + C(K_2) + (K_2 - K_1)e^{-r\tau} .$$

The long guts is the long strangle on the same strikes plus a zero-coupon bond paying $K_2 - K_1$: the same Greeks, except theta and rho.

At expiry the payoff is $K_2 - S_T$ below $K_1$, $K_2 - K_1$ between the strikes, and $S_T - K_1$ above $K_2$. Hence

$$\text{Max loss} = D_0 - (K_2 - K_1), \qquad \text{Breakevens} = K_2 - D_0 \;\text{ and }\; K_1 + D_0,$$

and the gain is unlimited above.

#### `when`

- You expect a large move in either direction, like the strangle buyer.
- *The strangle's risk, with more cash*: by parity the guts is the strangle plus a bond, so every Greek except theta and rho is the strangle's. It costs $(K_2 - K_1)e^{-r\tau}$ more today and pays $K_2 - K_1$ more at expiry.
- The maximum loss is slightly smaller than the strangle's premium, because the extra cash paid today comes back with interest; the plot ignores the financing of premiums (see Basics).
- Traded when the in-the-money options are the more liquid or the better priced of the pair. On listed markets that is rare, which is why the strangle is far more common.

#### `exposure`

| Greek | Range | Effect |
|---|---|---|
| Delta | $(-1,\,1)$ | Short below the range, long above it; close to zero between the strikes. |
| Gamma | $(0,\,+\infty)$ | Hedged, the position gains from large moves either way. |
| Vega | $(0,\,+\infty)$ | Gains when implied volatility rises. |
| Theta | $(-\infty,\,rK_2e^{-r\tau})$ | Loses value as time passes. |
| Rho | $(-K_2\tau e^{-r\tau},\,K_1\tau e^{-r\tau})$ | Negative below the range, positive above it; small for short maturities. |

#### Greek articles

| Greek | Explicit form | Paragraph |
|---|---|---|
| Delta | $N\big(d_1^{(1)}\big) + N\big(d_1^{(2)}\big) - 1$ | Identical to the long strangle's: close to zero between the strikes, −1 far below $K_1$ and 1 far above $K_2$. |
| Gamma | $\dfrac{N'\big(d_1^{(1)}\big) + N'\big(d_1^{(2)}\big)}{S\sigma\sqrt{\tau}}$ | Identical to the long strangle's: positive everywhere, with a peak near each strike. |
| Vega | $S\sqrt{\tau}\Big[N'\big(d_1^{(1)}\big) + N'\big(d_1^{(2)}\big)\Big]$ | Identical to the long strangle's: positive, the position gains when implied volatility rises. |
| Theta | $-\dfrac{S\sigma}{2\sqrt{\tau}}\Big[N'\big(d_1^{(1)}\big) + N'\big(d_1^{(2)}\big)\Big] - re^{-r\tau}\Big[K_1N\big(d_2^{(1)}\big) - K_2N\big(-d_2^{(2)}\big)\Big]$ | The long strangle's theta plus $r(K_2 - K_1)e^{-r\tau}$, the bond's carry: negative except far below $K_1$, where the put is mostly the present value of $K_2$. |
| Rho | $\tau e^{-r\tau}\Big[K_1N\big(d_2^{(1)}\big) - K_2N\big(-d_2^{(2)}\big)\Big]$ | The long strangle's rho minus $(K_2 - K_1)\tau e^{-r\tau}$: negative below $K_1$, where the put dominates, positive above $K_2$. Small for short-dated options. |
| Vanna | $-\dfrac{N'\big(d_1^{(1)}\big)\,d_2^{(1)} + N'\big(d_1^{(2)}\big)\,d_2^{(2)}}{\sigma}$ | Identical to the long strangle's: positive below $K_1$, negative above $K_2$. |
| Volga | $\dfrac{S\sqrt{\tau}}{\sigma}\Big[N'\big(d_1^{(1)}\big)\,d_1^{(1)}d_2^{(1)} + N'\big(d_1^{(2)}\big)\,d_1^{(2)}d_2^{(2)}\Big]$ | Identical to the long strangle's: positive except in narrow bands near each strike. |
| Charm | $-\dfrac{N'\big(d_1^{(1)}\big)\big(2r\tau - d_2^{(1)}\sigma\sqrt{\tau}\big) + N'\big(d_1^{(2)}\big)\big(2r\tau - d_2^{(2)}\sigma\sqrt{\tau}\big)}{2\tau\,\sigma\sqrt{\tau}}$ | Identical to the long strangle's: delta moves toward −1 below $K_1$, toward 1 above $K_2$, and toward 0 between the strikes. |
| Veta | $S\Big[N'\big(d_1^{(1)}\big)\Big(\dfrac{r\,d_1^{(1)}}{\sigma} - \dfrac{1 + d_1^{(1)}d_2^{(1)}}{2\sqrt{\tau}}\Big) + N'\big(d_1^{(2)}\big)\Big(\dfrac{r\,d_1^{(2)}}{\sigma} - \dfrac{1 + d_1^{(2)}d_2^{(2)}}{2\sqrt{\tau}}\Big)\Big]$ | Identical to the long strangle's: typically negative. |
| Speed | $-\dfrac{1}{S^2\sigma\sqrt{\tau}}\Big[N'\big(d_1^{(1)}\big)\Big(1 + \dfrac{d_1^{(1)}}{\sigma\sqrt{\tau}}\Big) + N'\big(d_1^{(2)}\big)\Big(1 + \dfrac{d_1^{(2)}}{\sigma\sqrt{\tau}}\Big)\Big]$ | Identical to the long strangle's: positive below $K_1$, negative above $K_2$. |

#### Derivations

**All ten** (same pattern):

> The long guts is worth $V = C(K_1) + P(K_2)$. Greeks add across legs, so its *[Greek]* is the call's at $K_1$ plus the put's at $K_2$: $\;X = X_C(K_1) + X_P(K_2) = $ *[explicit form]*. The call's and the put's *[Greek]* are derived on the [Long Call *[Greek]*](greek.html?s=long-call&g=*[key]*) and [Long Put *[Greek]*](greek.html?s=long-put&g=*[key]*) pages; here $d_1$ and $d_2$ are evaluated at each strike.
>
> *Check.* *[check line]*

For delta, write the middle step: $N(d_1^{(1)}) + \big(N(d_1^{(2)}) - 1\big)$.

Check lines:
- delta, gamma, vega, vanna, volga, charm, veta, speed: *By parity, $V = P(K_1) + C(K_2) + (K_2 - K_1)e^{-r\tau}$, and the bond has no [Greek], so the long guts' [Greek] is the [long strangle's](greek.html?s=long-strangle&g=[key]).*
- theta: *By parity, $\Theta$ is the long strangle's plus $r(K_2 - K_1)e^{-r\tau}$. The decay terms are identical, and the rate terms give $re^{-r\tau}\big[K_1N(-d_2^{(1)}) - K_2N(d_2^{(2)}) + K_2 - K_1\big] = -re^{-r\tau}\big[K_1N(d_2^{(1)}) - K_2N(-d_2^{(2)})\big]$.*
- rho: *By parity, $\rho$ is the long strangle's minus $(K_2 - K_1)\tau e^{-r\tau}$: $\tau e^{-r\tau}\big[K_2N(d_2^{(2)}) - K_1N(-d_2^{(1)}) - K_2 + K_1\big] = \tau e^{-r\tau}\big[K_1N(d_2^{(1)}) - K_2N(-d_2^{(2)})\big]$.*

#### `notes`

- *Same risk, more cash.* The guts and the strangle on the same strikes differ by a bond: same Greeks except theta and rho, same P&L up to the interest on $K_2 - K_1$.
- *Early exercise.* Both options are in the money: the put can be worth exercising early when deep in the money (see the Long Put page); the call, only just before an ex-dividend date.
- *Liquidity.* In-the-money options usually trade with wider bid-ask spreads than out-of-the-money ones, which makes the guts more expensive to trade than the strangle.
- *Dividends.* With a continuous dividend yield $q$, each option is priced with $Se^{-q\tau}$ in place of $S$ and $r$ replaced by $r-q$ in $d_1$ and $d_2$, and the delta becomes $e^{-q\tau}\big[N(d_1^{(1)}) + N(d_1^{(2)}) - 1\big]$.

---

### C.10 Short Guts (`explore/short-guts.html`)

Leg form: $X = -\big[X_C(K_1) + X_P(K_2)\big]$, minus the long guts'.

#### `definition`

A short guts sells a call struck at $K_1$ and a put struck at $K_2 > K_1$, both in the money, with the same expiry. You receive $D_0 = C_0(K_1) + P_0(K_2)$ and owe at least $K_2 - K_1$ at expiry: the short strangle's shape, shifted down.

#### `payoff`

$$\text{Payoff} = -\big[(S_T - K_1)^+ + (K_2 - S_T)^+\big], \qquad \text{P\&L}_T = D_0 - (S_T - K_1)^+ - (K_2 - S_T)^+ .$$

#### `price`

$$V = -\big[C(K_1) + P(K_2)\big] = S\Big[N\big(-d_1^{(2)}\big) - N\big(d_1^{(1)}\big)\Big] + e^{-r\tau}\Big[K_1N\big(d_2^{(1)}\big) - K_2N\big(-d_2^{(2)}\big)\Big],$$

then the $d$ line.

Derivation box, title *Derivation*:

The seller receives the long guts' value today and owes its payoff at expiry, so the position is worth minus the long guts. Its price is derived on the [Long Guts](long-guts.html) page.

#### `after-plot`

Derivation box, title *Breakevens and the worst case*:

By parity (Long Guts page), the short guts is the short strangle on the same strikes minus a bond paying $K_2 - K_1$. At expiry

$$\text{Max gain} = D_0 - (K_2 - K_1), \qquad \text{Breakevens} = K_2 - D_0 \;\text{ and }\; K_1 + D_0,$$

with the maximum gain anywhere between the strikes, and an unlimited loss above.

#### `when`

- You expect the underlying to stay between the strikes and implied volatility to fall, like the strangle seller.
- *The short strangle's risk*, with more cash received today and $K_2 - K_1$ owed at expiry for certain.
- Both options sold are in the money, so early assignment is more likely than for the strangle.
- You are *short volatility*: the position earns time decay and loses on large moves.

#### `exposure`

| Greek | Range | Effect |
|---|---|---|
| Delta | $(-1,\,1)$ | Long below the range, short above it; close to zero between the strikes. |
| Gamma | $(-\infty,\,0)$ | Hedged, the position loses on large moves either way. |
| Vega | $(-\infty,\,0)$ | Loses when implied volatility rises. |
| Theta | $(-rK_2e^{-r\tau},\,+\infty)$ | Gains as time passes. |
| Rho | $(-K_1\tau e^{-r\tau},\,K_2\tau e^{-r\tau})$ | Positive below the range, negative above it; small for short maturities. |

#### Greek articles

| Greek | Explicit form | Paragraph |
|---|---|---|
| Delta | $1 - N\big(d_1^{(1)}\big) - N\big(d_1^{(2)}\big)$ | Identical to the short strangle's: close to zero between the strikes, 1 far below $K_1$ and −1 far above $K_2$. |
| Gamma | $-\dfrac{N'\big(d_1^{(1)}\big) + N'\big(d_1^{(2)}\big)}{S\sigma\sqrt{\tau}}$ | Identical to the short strangle's: negative everywhere, most near each strike. |
| Vega | $-S\sqrt{\tau}\Big[N'\big(d_1^{(1)}\big) + N'\big(d_1^{(2)}\big)\Big]$ | Identical to the short strangle's: negative, the position gains when implied volatility falls. |
| Theta | $\dfrac{S\sigma}{2\sqrt{\tau}}\Big[N'\big(d_1^{(1)}\big) + N'\big(d_1^{(2)}\big)\Big] + re^{-r\tau}\Big[K_1N\big(d_2^{(1)}\big) - K_2N\big(-d_2^{(2)}\big)\Big]$ | The short strangle's theta minus the bond's carry $r(K_2 - K_1)e^{-r\tau}$: positive except far below $K_1$. |
| Rho | $-\tau e^{-r\tau}\Big[K_1N\big(d_2^{(1)}\big) - K_2N\big(-d_2^{(2)}\big)\Big]$ | Positive below $K_1$, negative above $K_2$. Small for short-dated options. |
| Vanna | $\dfrac{N'\big(d_1^{(1)}\big)\,d_2^{(1)} + N'\big(d_1^{(2)}\big)\,d_2^{(2)}}{\sigma}$ | Identical to the short strangle's: negative below $K_1$, positive above $K_2$. |
| Volga | $-\dfrac{S\sqrt{\tau}}{\sigma}\Big[N'\big(d_1^{(1)}\big)\,d_1^{(1)}d_2^{(1)} + N'\big(d_1^{(2)}\big)\,d_1^{(2)}d_2^{(2)}\Big]$ | Identical to the short strangle's: negative except in narrow bands near each strike. |
| Charm | $\dfrac{N'\big(d_1^{(1)}\big)\big(2r\tau - d_2^{(1)}\sigma\sqrt{\tau}\big) + N'\big(d_1^{(2)}\big)\big(2r\tau - d_2^{(2)}\sigma\sqrt{\tau}\big)}{2\tau\,\sigma\sqrt{\tau}}$ | Identical to the short strangle's: delta moves toward 1 below $K_1$, toward −1 above $K_2$, and toward 0 between the strikes. |
| Veta | $-S\Big[N'\big(d_1^{(1)}\big)\Big(\dfrac{r\,d_1^{(1)}}{\sigma} - \dfrac{1 + d_1^{(1)}d_2^{(1)}}{2\sqrt{\tau}}\Big) + N'\big(d_1^{(2)}\big)\Big(\dfrac{r\,d_1^{(2)}}{\sigma} - \dfrac{1 + d_1^{(2)}d_2^{(2)}}{2\sqrt{\tau}}\Big)\Big]$ | Identical to the short strangle's: typically positive. |
| Speed | $\dfrac{1}{S^2\sigma\sqrt{\tau}}\Big[N'\big(d_1^{(1)}\big)\Big(1 + \dfrac{d_1^{(1)}}{\sigma\sqrt{\tau}}\Big) + N'\big(d_1^{(2)}\big)\Big(1 + \dfrac{d_1^{(2)}}{\sigma\sqrt{\tau}}\Big)\Big]$ | Identical to the short strangle's: negative below $K_1$, positive above $K_2$. |

#### Derivations (all ten, short pattern)

> The short guts is worth $V = -\big[C(K_1) + P(K_2)\big]$, minus the long guts, so its *[Greek]* is minus the long guts': $\;X = $ *[explicit form]*. The long guts' *[Greek]* is derived on the [Long Guts *[Greek]*](greek.html?s=long-guts&g=*[key]*) page.

#### `notes`

- *Unlimited loss.* The loss grows without bound in a rally and is large in a crash; the position requires margin.
- *Early assignment.* Both options sold are in the money: the put can be assigned early when deep in the money, even without dividends, and the call just before an ex-dividend date.
- *Same risk as the short strangle.* The two differ by a bond paying $K_2 - K_1$: same Greeks except theta and rho.
- *Dividends.* With a continuous dividend yield $q$, each option is priced with $Se^{-q\tau}$ in place of $S$ and $r$ replaced by $r-q$ in $d_1$ and $d_2$, and the delta becomes $e^{-q\tau}\big[1 - N(d_1^{(1)}) - N(d_1^{(2)})\big]$.

---

## Part D: tests and verification

Reference parameters: $S = S_0 = 100$, $\tau = 0.25$, $\sigma = 0.2$, $r = 0.04$, legs of C.0. Tolerance 1e-4 relative (absolute 1e-6 near zero).

### D.1 Values, breakevens, max loss and max gain

| Strategy | Value at inception | Breakevens | Max loss | Max gain |
|---|---|---|---|---|
| Call Ratio Spread | 2.764117 | 97.7641, 112.2359 | ∞ | 7.2359 |
| Call Backspread | −2.764117 | 97.7641, 112.2359 | 7.2359 | ∞ |
| Put Ratio Spread | 3.144899 | 88.1449, 101.8551 | 88.1449 | 6.8551 |
| Put Backspread | −3.144899 | 88.1449, 101.8551 | 6.8551 | 88.1449 |
| Long Straddle | 7.975456 | 92.0245, 107.9755 | 7.9755 | ∞ |
| Short Straddle | −7.975456 | 92.0245, 107.9755 | ∞ | 7.9755 |
| Long Strangle | 3.991482 | 91.0085, 108.9915 | 3.9915 | ∞ |
| Short Strangle | −3.991482 | 91.0085, 108.9915 | ∞ | 3.9915 |
| Long Guts | 13.891980 | 91.1080, 108.8920 | 3.8920 | ∞ |
| Short Guts | −13.891980 | 91.1080, 108.8920 | ∞ | 3.8920 |

Also: long guts − long strangle $= 10e^{-0.01} = 9.900498$.

### D.2 Greeks at S = 100 (raw units)

| Strategy | Δ | Γ | ν | Θ | ρ | vanna | volga | charm | veta | speed |
|---|---|---|---|---|---|---|---|---|---|---|
| Call Ratio Spread | 0.010876 | −0.043337 | −21.668411 | 8.734425 | −0.419131 | −2.551409 | 2.000027 | 1.193911 | 51.875711 | −0.004236 |
| Put Ratio Spread | −0.124908 | −0.026368 | −13.183938 | 5.899003 | −3.908921 | 2.627765 | −45.816284 | −0.945635 | 33.655973 | 0.005783 |
| Long Straddle | 0.119235 | 0.078896 | 39.447933 | −15.937097 | 0.987021 | −0.197240 | 1.479297 | −0.236688 | −77.120709 | −0.001972 |
| Long Strangle | 0.114032 | 0.069705 | 34.852349 | −14.237408 | 1.852927 | −0.076356 | 43.816257 | −0.248276 | −85.531684 | −0.001547 |
| Long Guts | 0.114032 | 0.069705 | 34.852349 | −13.841388 | −0.622197 | −0.076356 | 43.816257 | −0.248276 | −85.531684 | −0.001547 |

Call Backspread, Put Backspread, Short Straddle, Short Strangle and Short Guts: minus the row of their counterpart, for all ten Greeks.

### D.3 Mirrors and twins (on the existing test grid, value and all ten Greeks, 1e-12 absolute)

- Each backspread is minus its ratio spread; each short position is minus its long one.
- Long Guts − Long Strangle $= (K_2 - K_1)e^{-r\tau}$ in value; Greeks equal except theta ($+r(K_2-K_1)e^{-r\tau}$) and rho ($-(K_2-K_1)\tau e^{-r\tau}$).
- Long Straddle against `{ legs: [call K, side +1, qty 2], stock: −1 }` plus a bond $Ke^{-r\tau}$: value and Greeks equal, except theta ($+rKe^{-r\tau}$) and rho ($-K\tau e^{-r\tau}$).

### D.4 Exposure tags (classifier, reference legs, 3M and 1W)

| Greek | Call Ratio Spread | Put Ratio Spread |
|---|---|---|
| Delta | long below K₂, short above K₂ | long below K₁, short above K₁ |
| Gamma | long below K₁, short above K₁ | short below K₂, long above K₂ |
| Vega | long below K₁, short above K₁ | short below K₂, long above K₂ |
| Theta | short below K₁, long above K₁ | short far below K₁, long below K₂, short above K₂ |
| Rho | long below K₂, short above K₂ | long below K₁, short above K₁ |
| Vanna | long below K₁, short K₁ to K₂, long above K₂ | short below K₁, long K₁ to K₂, short above K₂ |
| Volga | long below K₁, short above K₂ | short below K₁, long above K₂ |
| Charm | short below K₁, long K₁ to K₂, short above K₂ | long below K₁, short K₁ to K₂, long above K₂ |
| Veta | short below K₁, long above K₁ | long below K₂, short above K₂ |
| Speed | long below K₁, short K₁ to K₂, long above K₂ | short below K₁, long K₁ to K₂, short above K₂ |

| Greek | Long Straddle | Long Strangle | Long Guts |
|---|---|---|---|
| Delta | short below K, long above K | short below K₁, long above K₂ | short below K₁, long above K₂ |
| Gamma | long | long | long |
| Vega | long | long | long |
| Theta | short, long far below K | short, long far below K₁ | short, long far below K₁ |
| Rho | short below K, long above K | short below K₁, long above K₂ | short below K₁, long above K₂ |
| Vanna | long below K, short above K | long below K₁, short above K₂ | long below K₁, short above K₂ |
| Volga | long | long | long |
| Charm | short below K, long above K | short below K₁, long above K₂ | short below K₁, long above K₂ |
| Veta | short | short | short |
| Speed | long below K, short above K | long below K₁, short above K₂ | long below K₁, short above K₂ |

The backspreads and short positions have every `long` swapped with `short`, zones unchanged (the existing long/short mirror test). The straddles have two legs on one strike, so their zones are named `below K` / `above K`, not ITM/OTM: this is expected. If the classifier gives anything else, report it with a screenshot of the curve; do not change the classifier to match.

### D.5 Screenshots

At 1440px, saved to `docs/screenshots/batch-03/`: for each of the ten strategies, the full strategy page and its Delta, Gamma and Theta Greek pages; plus one batch-02 page (`long-put-spread.png`) showing the marker-label halo of A.4. Check each against the reference pages before reporting.

### D.6 Docs and report

- `docs/strategy-template.md`, `CLAUDE.md`, `README.md`: update only what this batch changed (quantities in the leg form, straddle zone naming, marker halo, the live count).
- `docs/batch-03-report.md`: files changed per commit, test count and result, *Decisions* and *Blocked*, every disagreement between this spec and what you computed or saw (flag, do not change), and whether `main` was pushed.
