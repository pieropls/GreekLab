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
- Strategy page order: Introduction (what it is, payoff + chart, price) · Tradability
  (when to use it, Greek exposure table) · Greeks (tiles, one panel open at a time) ·
  Practical notes. Nothing else.
- Controls sit directly under the chart they drive. No global parameter panels.
- Greek charts: vs spot only. Maturity colors (Okabe-Ito): 3M #0072B2, 1M #009E73,
  1W #E69F00, 1D #D55E00. Chips are the legend; no end-of-line labels. Default 3M + 1W.
- Tags: direction filled (bullish green, bearish red, neutral gray); vol outlined.
- Catalogue groups pair each long position with its short counterpart.
