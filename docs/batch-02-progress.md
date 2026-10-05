# Batch 02 progress

- [x] A   Map of the Greeks braces, Basics notation
- [x] B   Engine: stock legs, strike controls, plot centre
- [x] C1  Covered Call
- [x] C2  Protective Put
- [x] C3  Collar
- [x] C4  Long Call Spread
- [x] C5  Short Call Spread
- [x] C6  Long Put Spread
- [x] C7  Short Put Spread
- [x] D   Screenshots, docs, report

## Decisions

- A.2: "replace the row `$C_0$ | premium paid at inception` with the rows below, in this order, and add the other rows at the end" read as: the `$C_0$, $P_0$` row (same symbol) takes the place of the old `$C_0$` row; the other six rows follow at the end of the table, in the given order.
- A.3: the share-and-bond sentences are a new paragraph right after the paragraph that ends with "The Greeks of a strategy are the sum of the Greeks of its legs.", so the existing paragraph is untouched.
- A.1: header row height fixed at 38px (`--map-head`); the left bracket starts 1px lower to sit on the collapsed border between the header and the Value V row. Labels sit 2px clear of the centre ticks.
- B.1: CATALOGUE `strategy` is `{ name, ...LIVE[slug] }`, so `stock` is present only when the strategy holds shares.
- B.2: the chart components take the strategy object (`payoffChart(mount, { strategy })`, `greekChart(mount, greek, { strategy, state, onChange })`, `greekTiles(mount, GREEKS, { strategy, href })`) and build the re-struck legs themselves, instead of `build`/`greeksAt` callbacks in each page script.
- B.2: at the ends of the range the order rule needs room, so a strike is held back by one per neighbour (with two strikes K₁ ≤ 199 and K₂ ≥ 41); otherwise the push is exactly as specified. A Greek-page URL with K1 ≥ K2 is put back in order on load (K₂ pushed to K₁ + 1).
- B.2: a typed value applies while typing only when it is inside the range (typing "1" on the way to "105" no longer clamps to 40 and pushes the other strike); on Enter or blur it is clamped as before. Shared by every control row.
- B.2: strike labels use subscripts on sliders and markers alike (`K₁ 95`, `K₂ 105`; previously `K1`/`K2` on markers), matching the exposure tags. One strike is unchanged (`K 100`). More than two strikes (future): `K₁ … Kₙ`, titles lower strike, strike i, upper strike.
- B.5: the 4 strategy pages, their 40 Greek pages, the catalogue, Basics and an old `K=` Greek link were pixel-compared at 1440px against the commit before B: identical.
- C (all): pages are built from the spec text by the same verbatim generator as batch 01 (patterns filled per Greek: `[Greek]` lower case in sentences, capitalised in link text as on the batch-01 pages, `X` replaced by the Greek's symbol, `\text{vanna}` etc. for second-order Greeks; `*[formula above]*` is the right-hand side of the table formula).
- C1: the payoff chart's breakeven label sat on the max-gain line and the expiry curve (max gain 7.38 maps 9px under the top of the plot). Generic fix in the shared Plot (payoff chart only, `clearLabels`): where a curve or a horizontal marker would cross a vertical marker's label band (top or bottom of the plot), the y-domain is widened until it clears. The four batch-01 strategy pages render pixel-identical at their defaults.
- C3 (two-strike pages): the d-line of C.0 ("the price, then $d_{1,2}^{(i)} = …$, $i = 1, 2$") is a second display equation under the price, `$$d_{1,2}^{(i)} = \dfrac{…}{\sigma\sqrt{\tau}}, \qquad i = 1, 2.$$`, matching the one-strike price line (`, \qquad d_{1,2} = …`) and closing the sentence the price line opens with its comma.
- C3: KaTeX draws a two-line `aligned` formula 2px past its measured width, which gave the shrink-wrapped formula box a horizontal scroll range. CSS: `.formula-main .katex-display:has(.mtable) { padding: 2px 4px; }`, so one-line formulas (all batch-01 pages) are untouched.
- C4: with several strikes, the highest strike's payoff label sits right of its line (`K₁ 95` left, `K₂ 105` right), so strike labels spread outward and never overlap, and the breakeven line between the strikes no longer runs through `K₂ 105`. One strike is unchanged (label left of the line).
- D: the D.3 parity-twin test uses an absolute 1e-12 (the identities hold to 3e-14), as the spec states; it was first written with a relative tolerance.
- D.6: README's Explore status line and `docs/history/` line were updated with the structure lines (`LIVE` strategy objects, strike controls); the template page's instruction comment now says to add a strategy object to `LIVE`.

## Blocked
