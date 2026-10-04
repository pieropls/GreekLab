# GreekLab: standing rules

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
  in basics/index.html. Strategy pages never redefine them; they link to Basics.
- Tags: direction filled (bullish green, bearish red, neutral gray); vol outlined.
- Catalogue groups pair each long position with its short counterpart.
- Scalability first: every strategy page is rendered by assets/js/strategy.js from content
  slots in explore/<slug>.html (contract in docs/fix-02.md, section 3.2). No per-strategy
  layout or chart code. New strategy = CATALOGUE entry with legs + copy of _template.html.
- Strategy page order: Introduction (Definition, Payoff, Black-Scholes price, Plot) ·
  Tradability (When to use it, Greek exposure table) · Greeks (10 cards, 2-column grid,
  shared sticky controls) · Practical notes.
- The ten Greeks and their order come from GREEKS in assets/js/greeks.js.
- Text, equations, tables and charts share one 1000px column and one left edge.
- Headings never end with a dot. Body emphasis in italic, never bold.
- Tables: borders on every cell, bold header, no background fills.
- Maturity curves: blue ramp with dash patterns (fix-02 section 1). Default 3M + 1W.
