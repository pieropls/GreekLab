# GreekLab fix 06: final polish on the Greek page

> Authored by the team (received as a message; saved here for the record). It overrides the content rule in `CLAUDE.md` where relevant.

1. **Greek page headings:** replace the numbered h2 sections ("01 Introduction", "02 Closed form", "03 Plot") with small bold subtitles in exactly the same style as the strategy page subsections ("Definition", "Black-Scholes price"): same h3 class, no numbers. Titles: "Introduction", "Closed form", "Plot". Keep the strategy page's own numbered sections unchanged.

2. **Closed form and derivation in one box:** on the Greek page, merge the boxed formula and the separate Derivation box into a single component. One 1px `--line` frame, transparent background: formula centered; a small muted toggle at the bottom right inside the frame, "Derivation ↓". On click, the derivation expands inside the same frame below a 1px `--line` divider and the arrow turns to ↑. Collapsed by default. Build it as a reusable component (formula + optional derivation); if a slot has no derivation, show the framed formula only with no toggle. Do not change the strategy page's Black-Scholes price block.

3. **Readout headers:** use the Greek's name, not its glyph, in the readout header for every Greek (fixes vega's ν looking like a v), with a short unit code:
   `delta · S = …` · `gamma · S = …` · `vega /vol pt · S = …` · `theta /day · S = …` · `rho /1% · S = …` ·
   `vanna Δ/vol pt · S = …` · `volga vega/vol pt² · S = …` · `charm Δ/day · S = …` · `veta vega/vol pt/day · S = …` · `speed · S = …`.
   Keep the full unit wording in `greeks.js` for anywhere else it is used; only the readout uses the short codes (add a `readoutUnit` field to `GREEKS`). The header must fit on one line at 375px.

4. **Phones:** at widths below 600px, sliders sit two per row (min-width 140px, 16px gap). The payoff plot's six sliders become three rows.

5. The fix-05 report's interpretations are all accepted as implemented (readout offset from the top gridline, today before expiry, empty sections omitted and renumbered on strategy pages, the `CLAUDE.md` fetch rule kept).

6. **Update `CLAUDE.md`:** Greek page subtitles are unnumbered h3; closed form and derivation share one frame with an inline toggle; readout headers use the Greek name plus `readoutUnit`.

Verify with screenshots of the Charm, Vega and Volga pages at 1440px and 375px (save to `docs/screenshots/fix-06/`), run `node tests/bs.test.mjs`, and report files changed, test results, and anything that looks wrong.
