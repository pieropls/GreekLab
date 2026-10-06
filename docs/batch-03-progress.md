# Batch 03 progress

- [x] A   Batch-02 follow-ups
- [x] C1  Call Ratio Spread
- [x] C2  Call Backspread
- [x] C3  Put Ratio Spread
- [x] C4  Put Backspread
- [x] C5  Long Straddle
- [x] C6  Short Straddle
- [x] C7  Long Strangle
- [x] C8  Short Strangle
- [x] C9  Long Guts
- [ ] C10 Short Guts
- [ ] D   Screenshots, docs, report

## Decisions

- A.3: the three theta Check lines were edited in place in `explore/collar.html`, `long-put-spread.html` and `short-put-spread.html` (the batch-02 spec, now in `docs/history/`, keeps its original text).
- A.4: the halo is CSS on `.marker-label` (`paint-order: stroke; stroke: var(--bg); stroke-width: 3px; stroke-linejoin: round`), so it applies to every marker label on payoff and Greek charts alike.
- C (all): pages are generated verbatim from the spec, as in batch 02 (`[Greek]` lower case in sentences, capitalised in link text; `X` replaced by the Greek's symbol, quantities kept: `2\Delta_C(K_2)`). Short patterns written `$\;X = $ *[explicit form]*` (short straddle, strangle, guts) keep that form: no leg form in the derivation line.
- C1: the payoff chart missed the call ratio spread's max-gain marker: the maximum is a peak at K₂ = 105, which the spot grid (centred on 100) did not contain, so the expiry line was cut just below the peak. Generic fix in `payoffChart`: the strikes inside the plotted range are added to the grid, so every kink is drawn exactly. Single-strike pages are pixel-identical; the batch-02 two-strike pages change by a pixel or two at their kinks.
- Tests: the batch-02 per-strategy checks became a shared `checkStrategy` (legs rows take an optional quantity, twins an optional stock leg, and a `mirror` field checks "minus another page" on the grid); batch 03 has its own table `B3`.
- C5 (straddles): the price slot's "one-strike $d_{1,2}$ line" is a second display, `$$d_{1,2} = \frac{\ln(S/K) + \left(r \pm \tfrac12\sigma^2\right)\tau}{\sigma\sqrt{\tau}}.$$`, the exact expression of the single-option pages' price line. The *[step]* of each derivation is inserted as its own sentence after the explicit form, as the pattern places it.

## Blocked
