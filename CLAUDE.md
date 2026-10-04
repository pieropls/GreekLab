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
