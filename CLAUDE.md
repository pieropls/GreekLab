# GreekLab: standing rules

- Desktop only: reference width 1280px and up, with a sanity check at 1440px. No
  phone-specific work or requirements. Keep existing responsive CSS only where it costs
  nothing; add none.
- Static site: HTML + CSS + vanilla JS ES modules. No frameworks, no build step, no Streamlit.
- Charts: D3 (vendored). Math: KaTeX (vendored). Font: JetBrains Mono (self-hosted).
- Educational content (explanations, formulas, derivations) is authored by the team.
  Never add, rewrite or remove it. Flag suspected errors instead of editing.
- Every formula used in code must be covered by tests/bs.test.mjs
  (closed form vs finite differences, parity, reference values).
- Derivations are always complete, step by step, never "it can be shown".
  They live in collapsed <details class="derivation"> blocks.
- Design: minimal, monochrome, one accent color, generous whitespace, no chart junk.
- Writing style in UI text: short, precise, plain. No em dashes.
- Keep the codebase small: few files, no unnecessary abstraction.
- Units on every number: vega per vol point, theta per calendar day, rho per 1% rate.
- Definitions (Greeks, notation, conventions, Black-Scholes, parity, identity) live once,
  in basics/index.html.
- Tags: direction filled (bullish green, bearish red, neutral gray); vol outlined.
- Catalogue groups pair each long position with its short counterpart.
- Scalability first: every strategy page is rendered by assets/js/strategy.js from content
  slots in explore/<slug>.html (contract in docs/fix-02.md, section 3.2). No per-strategy
  layout or chart code. New strategy = CATALOGUE entry with legs + copy of _template.html.
- Strategy page order: Introduction (Definition, Payoff, Black-Scholes price, Plot) ·
  Tradability (When to use it, Greek exposure table) · Greeks (ten tiles) · Practical notes.
- The ten Greeks and their order come from GREEKS in assets/js/greeks.js. Fields: key,
  name, symbol, definition, readoutUnit, deskScale. No unused fields.
- Text, equations, tables and charts share one 1000px column and one left edge.
- Headings never end with a dot. Body emphasis in italic, never bold.
- Strategy page, section 03 Greeks: ten tiles (5×2) in GREEKS order. Tile = name + symbol,
  definition as a derivative, thumbnail plot. Each tile links to explore/greek.html?s=&g=.
- Greek page: one renderer for every strategy and Greek. It fetches the <article data-greek>
  slot from explore/<slug>.html (the strategy file stays the single source).
- Strategy pages never redefine Greeks: each Greek page links to its Basics definition.
- Maturity curves: 3M #7490E8 dashed, 1M #2F5BEA dotted, 1W #1E3FA8 solid,
  1D #0B1F66 solid 2.5px. Every line at least 3:1 contrast on white. Default 3M + 1W.
- Tables: table-layout fixed with explicit column widths; tables of the same kind share
  widths; math-only cells centered, text cells left-aligned. No fills, except the Map of
  the Greeks, whose fills encode the order of the Greek.
- Every element has the page background. Only exceptions: filled tags, Map of the Greeks
  cells, slider thumbs. Borders are 1px --line.
- Charts: y-axis label is the Greek symbol (or name), x-axis label is S (S_T for payoffs).
  Units only in the hover readout. No chart background or outer border.
- Greek page order: breadcrumb · title · chips (exposure tags + definition chip linking to
  Basics) · Introduction · Closed form · Plot (controls, chart) · bottom nav (prev ·
  ten-Greek row · next, then Back to strategy). No top switcher. Arrow keys navigate.
  Parameters persist in the URL.
- Greek page subtitles are unnumbered h3, the same style as the strategy page subsections.
  The strategy page keeps its numbered h2 sections.
- Closed form and derivation share one frame (formulaBox in assets/js/ui.js). The formula
  is centered horizontally and vertically in its own area (24px padding top and bottom).
  The toggle ("Derivation ↓/↑", small, muted, collapsed by default) is out of the layout
  flow, 12px from the right and bottom edges, so it never shifts the formula. The
  derivation opens below a 1px --line divider, left-aligned; only the formula is centered.
  No derivation: framed formula only.
- Exposure tags: "long"/"short" only; zone tags use desk moneyness (ITM/OTM for single-option
  strategies, strike zones for multi-strike). Computed by the classifier (area share > 1%).
- Exposure table Sign column is computed; Range and Effect are authored.
- Charts: one control-row component everywhere; tracks 2px #D2D2CC. Readout: header = the
  Greek's name plus its readoutUnit (greeks.js), once; at most 40% of the plot width; rows in
  a 3-column grid, no KaTeX inside. Axis titles never overlap ticks.
