# Batch 02 progress

- [x] A   Map of the Greeks braces, Basics notation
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

- A.2: "replace the row `$C_0$ | premium paid at inception` with the rows below, in this order, and add the other rows at the end" read as: the `$C_0$, $P_0$` row (same symbol) takes the place of the old `$C_0$` row; the other six rows follow at the end of the table, in the given order.
- A.3: the share-and-bond sentences are a new paragraph right after the paragraph that ends with "The Greeks of a strategy are the sum of the Greeks of its legs.", so the existing paragraph is untouched.
- A.1: header row height fixed at 38px (`--map-head`); the left bracket starts 1px lower to sit on the collapsed border between the header and the Value V row. Labels sit 2px clear of the centre ticks.

## Blocked
