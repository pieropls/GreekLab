# GreekLab fix 08: tiles, put theta sign, batch-01 review items

> Authored by the team (received as a message; saved here for the record). It overrides the content rule in `CLAUDE.md` for the text it specifies. Generic changes only: no strategy-specific code.

1. **Zero line on every Greek chart.** Tiles and Greek pages always draw the faint horizontal zero line (same style as now), and the y-domain always includes 0. Today it is missing whenever the curve stays on one side of zero (e.g. Long Call delta, Short Call veta). When the curve touches zero at one end, the line sits on the edge of the plot: that is expected.

2. **Mixed zones: show where the sign flips instead of dropping the zone.** Today a zone that is mixed at both maturities gets no tag, so Long Put theta shows only "− OTM", although theta turns positive deep in the money.
   - Generic rule: split a zone that is mixed at both maturities at the zero crossing of the 3M curve. The part next to the strike keeps the zone name (ITM / OTM, or the strike-zone name for multi-strike strategies); the part further away is named "deep ITM" / "deep OTM" (for multi-strike: "far below K₁", "far above Kₙ").
   - Then simplify: if every part except the deep one shares one sign, show that sign as a plain tag plus the deep part as an exception.
   - Expected: Long Put theta, tags "short" and "long deep ITM", Sign column "− · + deep ITM". Short Put theta, tags "long" and "short deep ITM", Sign column "+ · − deep ITM". Every other tag of the four live strategies is unchanged; add these two to the tests.

3. **Max-loss and max-gain labels:** place the label at the end of its line where the P&L curve touches it (the side of the flat segment), not always at the left. Calls keep the left; puts move to the right.

4. **Long Put derivations:** replace the five parity-based derivation texts with exactly these:
   - Vanna: By put-call parity, $P = C - S + Ke^{-r\tau}$, so the put's delta is the call's delta minus 1, a constant. Its derivative with respect to $\sigma$ is therefore the call's vanna. The closed form is derived on the Long Call Vanna page.
   - Charm: By put-call parity, $P = C - S + Ke^{-r\tau}$, so the put's delta is the call's delta minus 1, a constant. Its derivative with respect to $t$ is therefore the call's charm. The closed form is derived on the Long Call Charm page.
   - Volga: By put-call parity, $P = C - S + Ke^{-r\tau}$. The terms $-S$ and $Ke^{-r\tau}$ do not depend on $\sigma$, so the put's vega equals the call's, and its derivative with respect to $\sigma$ is the call's volga. The closed form is derived on the Long Call Volga page.
   - Veta: By put-call parity, $P = C - S + Ke^{-r\tau}$. The terms $-S$ and $Ke^{-r\tau}$ do not depend on $\sigma$, so the put's vega equals the call's at every date, and its derivative with respect to $t$ is the call's veta. The closed form is derived on the Long Call Veta page.
   - Speed: By put-call parity, $P = C - S + Ke^{-r\tau}$. The term $-S$ is linear in $S$ and $Ke^{-r\tau}$ does not depend on $S$, so the put's gamma equals the call's, and its derivative with respect to $S$ is the call's speed. The closed form is derived on the Long Call Speed page.
   (Each "Long Call X page" is a link to `greek.html?s=long-call&g=<key>`.)

5. **Short Put, "The seller's worst case":** keep the first paragraph (max loss K − P₀) and replace the second with:
   Deep in the money, the put tends to $Ke^{-r\tau} - S$ (see the Long Put page), which is less than its intrinsic value $K - S$. The seller's position, $-P$, is then worth more than $-(K - S)$, its value if assigned immediately. The holder of an American put prefers to exercise in that situation, which is why the seller of an American put can be assigned early.

6. **Speed paragraphs, Short Call and Short Put:** replace with
   Negative below the gamma peak, which sits slightly below the strike, and positive above it: the short gamma deepens as the spot rises toward the peak, then fades above it.

7. **strategy-template.md, B.0 wording:** "Put pages derive delta, theta and rho in full, since they differ from the call; vega is derived directly as a check, although it equals the call's. The Greeks identical to the call's are derived from put-call parity."

8. Accepted as implemented, no change: the generic max-gain marker; breakeven values (the page uses T = 91 days, the spec figures used 0.25 years; both correct).

Run `node tests/bs.test.mjs`. Screenshot the Greeks tiles of all four strategies and the Long Put and Short Put theta pages at 1440px (`docs/screenshots/fix-08/`). Report files changed, test results, the computed theta tags and Sign cells for both puts, and anything that looks wrong.
