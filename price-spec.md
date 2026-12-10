# GreekLab · Price, page 1 (theory and vanillas): specification

Owner: Romain Almeida. Branch: `romain`. Companion file: `price-batches.md` (execution plan, batches, acceptance criteria).

> **Temporary file.** This file and `price-batches.md` sit at the repo root of the branch `romain` only so that they reach the VM. Do not edit, move or delete them unless Romain asks. Romain removes them before anything is merged into `main`; they must never reach `main`.

This file says *what* to build and *how it must behave*. `price-batches.md` says *in which order* and *how to know a batch is done*. When the two disagree, stop and report; do not guess.

---

## 0. Read first

Before writing any code, read these files in the repo, in full:

- `CLAUDE.md` (standing rules: they all apply here, and they win over this spec unless this spec says explicitly that it overrides one).
- `README.md`.
- `assets/js/ui.js` (header, `controlRow`, `toc`, `formulaBox`, `fmt`, `renderMath`, `wrapDerivations`, `DAYS_PER_YEAR`).
- `assets/js/bs.js` (closed forms: `price`, `greeks`, `digitalPrice`, `digitalGreeks`, `barrierPrice`, `asianPrice`, `normCdf`, `normPdf`, `d1d2`, `toDesk`).
- `assets/js/mc.js` (`mulberry32`, `polar`, `normals`) and `assets/js/mc-worker.js` (the Web Worker pattern already used).
- `assets/js/greeks.js` (Greek order, units, `deskScale`).
- `assets/js/charts.js` (D3 conventions, chips, readouts, axis style: reuse what exists).
- `assets/css/greeklab.css` (design tokens: colors, spacing, classes; reuse them, add only what is missing).
- `trade/index.html` and the top of `assets/js/trade.js` (the closest model for this page: a page with its own engine, `data-mount` slots filled by a page module, a sticky bar).
- `basics/index.html` (definitions that Price must link to, never redefine).
- `tests/bs.test.mjs` (test style; it also checks every internal link of every page).

## 1. Context and goal

GreekLab is a static site (HTML, CSS, vanilla JS ES modules, D3 and KaTeX vendored, no build step). Every price on the site today comes from a closed form, except the autocalls (a small Monte Carlo). The Price section shows *how* prices are computed when there is no formula: "One option, every method".

Price has three pages:

1. **`price/index.html`: theory and vanillas.** This spec.
2. `price/exotics.html`: Asian and barrier options (separate spec, later).
3. `price/summary.html`: what works where (later, to be confirmed).

The common thread of page 1: the same European call (and put, and an American put) priced by every method, always compared with a reference, in the Black-Scholes model; then Heston via Fourier.

## 2. Hard rules for this work

1. **Educational content is written by Romain.** Do not write explanatory text, formulas shown to the reader, or derivations. Create the structure and put a visible placeholder where content goes (see section 6.3). UI text is allowed: control labels, one-line control definitions, axis titles, legends, readout headers, status messages ("unstable", "computing…").
2. **Do not modify existing modules**: `bs.js`, `mc.js`, `legs.js`, `strategy.js`, `greek-page.js`, `charts.js`, `trade*.js`, `backtest.js`, `autocall.js`, `replica.js`, existing pages. Import from them. If something there must change, do not change it: write it in the batch report (commit message body) and work around it.
   Allowed edits to existing files: `price/index.html` (replace the placeholder), `assets/css/greeklab.css` (append new rules in a clearly delimited `/* Price */` block), `README.md` (final batch only: Structure section and Test section).
3. **No new dependency.** D3 and KaTeX only. No three.js, no plotly, no math library.
4. **All existing tests keep passing**: `node tests/bs.test.mjs` and `node tests/backtest.test.mjs` (the first one checks every internal `href` and `src`, so new pages must have valid relative links).
5. **Style rules from CLAUDE.md**: desktop only (1280px and up, check at 1440px), one 1000px column, minimal and monochrome with one accent color, no chart background or border, headings never end with a dot, no em dashes anywhere (UI strings, comments, commit messages), emphasis italic never bold, numbers with a true minus (`fmt`).
6. **Pure engines**: the four pricer modules have no DOM access, are deterministic (fixed seeds), and are fully testable in Node.
7. **Units**: internally σ and r in decimals, times in years, 365 days per year. Greeks in raw units in the engines; convert to desk units with `deskScale` from `greeks.js` only for display.

## 3. Decisions already taken (do not reopen)

- Models: Black-Scholes everywhere; Heston only in the Fourier section. Local volatility and jumps are out of scope.
- Methods, in this order: PDE, finite differences, risk-neutral pricing, binomial trees, Monte Carlo, Greeks by simulation, Fourier and Heston.
- The American put is part of page 1.
- Every method shows a 3D price surface and a 3D error surface.
- Reference for errors: the closed form when it exists; otherwise a converged numerical solution; under Heston, COS with many terms.
- Fourier: COS is the method implemented for pricing. The Heston P1/P2 formula is used as a test cross-check only. Carr-Madan is not implemented.
- Greeks by simulation: kept short (finite differences with common random numbers, pathwise vs likelihood ratio on a digital).
- Heston calibration on market data: out of scope for this spec.

## 4. Files

| File | Role |
|---|---|
| `price/index.html` | Page 1: structure, Romain's content, `data-mount` slots. Replaces the current placeholder. |
| `assets/js/price-pde.js` | Finite differences: θ-scheme (explicit, implicit, Crank-Nicolson), Rannacher, American put. Pure. |
| `assets/js/price-tree.js` | Binomial trees: CRR (plain and extended), Leisen-Reimer, American put. Pure. |
| `assets/js/price-mc.js` | Monte Carlo: European, antithetic, control variate, surfaces, convergence, Longstaff-Schwartz, Greeks by simulation, Heston paths (QE and Euler). Pure. |
| `assets/js/price-fourier.js` | Complex arithmetic, characteristic functions (BS, Heston in two forms), COS, Heston P1/P2 (cross-check), implied volatility. Pure. |
| `assets/js/surface3d.js` | The 3D surface component (D3, SVG). DOM. |
| `assets/js/price.js` | The page module: model bar, controls, charts, section wiring, compute tiers, worker plumbing. DOM. |
| `assets/js/price-worker.js` | Web Worker for heavy jobs (module worker, same pattern as `mc-worker.js`). |
| `scripts/price/build_reference.mjs` | Precomputes high-resolution references into `_gen/price/`. Node. |
| `scripts/price/bench.mjs` | Timing benchmark of every engine call used by the page. Node. |
| `_gen/price/*.json` | Precomputed references (committed, small). |
| `tests/price.test.mjs` | Tests of the four engines. Plain Node, no dependency, exit code 1 on any failure, same style as `tests/bs.test.mjs`. |
| `docs/screenshots/price-01/` | Screenshots at 1440px (final batch). |

The four engine modules import only from `bs.js`, `mc.js` and each other where stated. Nothing else.

## 5. Engines: exact specifications

### 5.0 Common parameter object

```js
// p: the model and the contract
{ S, K, T, sigma, r, type: 'call' | 'put', style: 'european' | 'american' }
// T in years, sigma and r in decimals. 'american' is supported for puts; an American call
// on a non-dividend stock must return the European value (tests check it).
```

Every engine function returns plain objects with numbers and typed arrays. No classes, no closures holding state across calls (the caches of `mc.js` excepted).

### 5.1 `price-pde.js`

**Equation.** In x = ln S and τ = T − t:
V_τ = ½σ² V_xx + ν V_x − r V, with ν = r − ½σ².

**Grid.**
- Space: M intervals of width Δx on [x_min, x_max]. Default domain: from ln(S_lo) − w·σ√T to ln(S_hi) + w·σ√T, where [S_lo, S_hi] is the display range of the surface (0.6 K to 1.4 K, widened to contain S) and w = `width` (default 5).
- **Strike on a node**: after choosing Δx = (x_max − x_min)/M, shift x_min down by the fractional part so that (ln K − x_min)/Δx is an integer.
- Time: N steps of width Δτ = T/N.

**Spatial operator.** For interior nodes i = 1, …, M−1:
(𝓛V)_i = a V_{i−1} + b V_i + c V_{i+1}, with
a = σ²/(2Δx²) − ν/(2Δx), b = −σ²/Δx² − r, c = σ²/(2Δx²) + ν/(2Δx).

**θ-scheme** (vectors over interior nodes, boundary values in a vector β that is zero except in its first and last components):
(I − θΔτ𝓛) V^{n+1} = (I + (1−θ)Δτ𝓛) V^n + Δτ (θ β^{n+1} + (1−θ) β^n),
with β_1 = a·V_0, β_{M−1} = c·V_M at the corresponding time level.
- θ = 0: explicit (no system to solve). θ = 1: implicit. θ = ½: Crank-Nicolson. Any θ in [0, 1] must work.
- Tridiagonal systems solved by the Thomas algorithm, O(M) per step.

**Boundary values (Dirichlet), at τ with S_min = e^{x_min}, S_max = e^{x_max}:**
- European call: V_0 = 0, V_M = S_max − K e^{−rτ}.
- European put: V_0 = K e^{−rτ} − S_min, V_M = 0.
- American put: V_0 = K − S_min, V_M = 0.

**Initial condition (payoff at τ = 0)**, option `smoothing`:
- `'none'`: payoff at the nodes.
- `'average'` (default): cell average of the payoff over [x_i − Δx/2, x_i + Δx/2]. For a call: on a cell entirely above ln K, (e^{x_r} − e^{x_l})/Δx − K; on the cell containing ln K, (e^{x_r} − K − K(x_r − ln K))/Δx; zero below. Same idea for a put. With the strike on a node, the strike cell is centered on ln K.

**Rannacher** (option `rannacher`, an integer R ≥ 0, default 2): the first R time steps are each replaced by two fully implicit half steps (θ = 1, Δτ/2). R = 0 disables it. Applies only when θ = ½ (ignored otherwise).

**American put** (option `exercise`):
- `'brennan-schwartz'` (default for θ > 0): solve each step with the Brennan-Schwartz variant of Thomas. Write row i of the system as α_i V_{i−1} + β_i V_i + γ_i V_{i+1} = δ_i. Eliminate from the top: β'_{M−1} = β_{M−1}, δ'_{M−1} = δ_{M−1}; for i = M−2 down to 1: β'_i = β_i − γ_i α_{i+1}/β'_{i+1}, δ'_i = δ_i − γ_i δ'_{i+1}/β'_{i+1}. Then substitute upward with the constraint: V_1 = max(δ'_1/β'_1, g_1), and for i = 2 to M−1: V_i = max((δ'_i − α_i V_{i−1})/β'_i, g_i), where g = K − S is the exercise value.
- `'projection'`: solve the unconstrained step, then V = max(V, g). Always used for θ = 0.
- **Exercise boundary**: at each time level, the largest S_i < K with V_i − g_i < 1e−9·K. Returned as an array over τ (NaN where none).

**Greeks at the nodes**: Δ = V_x/S, Γ = (V_xx − V_x)/S², with central differences in x. Θ (calendar time) = −(V^N − V^{N−1})/Δτ at the last level.

**Stability diagnostics** (returned):
- `stabilityRatio` = σ² Δτ (1 − 2θ) / Δx² for θ < ½ (stable if ≤ 1), and 0 for θ ≥ ½.
- `positive` = (a ≥ 0 and c ≥ 0), i.e. Δx ≤ σ²/|ν|.
- `stable` = stabilityRatio ≤ 1.

**API.**

```js
solvePDE(p, { M = 200, N = 100, theta = 0.5, rannacher = 2, width = 5,
              smoothing = 'average', exercise = 'brennan-schwartz',
              display = null /* {S: [...], tau: [...]} optional resampling grid */ })
// returns {
//   x, S: Float64Array(M+1), tau: Float64Array(N+1),
//   V: Float64Array((N+1)*(M+1)),            // row n = time level n, all nodes
//   price, delta, gamma, theta,               // at p.S, by cubic (4-point Lagrange) interpolation in x
//   boundary: Float64Array(N+1) | null,        // American only
//   surface: { S, tau, V, delta, gamma } | null,  // resampled to display grid if given
//   stable, stabilityRatio, positive, ms       // ms: elapsed time
// }
```

Resampling to a display grid: cubic interpolation in x at each time level, linear interpolation in τ between levels. Non-finite values (unstable explicit runs) are passed through as NaN, never thrown.

### 5.2 `price-tree.js`

**CRR.** Δt = T/N, u = e^{σ√Δt}, d = 1/u, q = (e^{rΔt} − d)/(u − d). If q is not in (0, 1), return `valid: false` with the price still computed (the page shows a warning). Backward induction from the N+1 terminal nodes; one column in memory (O(N)), except when nodes are requested.

**Extended CRR for lattice Greeks** (`extended: true`, default for CRR): build N+2 steps starting at t = −2Δt with root S, so that the three nodes of step 2 are S u², S, S d² at t = 0 and the middle node of step 4 is S at t = 2Δt.
- price = V(2, middle)
- Δ = (V(2, up) − V(2, down)) / (S u² − S d²)
- Γ = [ (V(2, up) − V(2, mid))/(S u² − S) − (V(2, mid) − V(2, down))/(S − S d²) ] / ((S u² − S d²)/2)
- Θ (calendar) = (V(4, mid) − V(2, mid)) / (2Δt)
Here Δt = T/N and the extended tree runs to T, so it has N+2 steps of width Δt.

**Leisen-Reimer** (`method: 'lr'`). N must be odd: if even, use N+1 and return `nUsed`. With d₁, d₂ of Black-Scholes at (S, K, T):
h(z) = ½ + sign(z)·½·√(1 − exp(−(z / (N + 1/3 + 0.1/(N+1)))² · (N + 1/6))) (Peizer-Pratt, method 2),
q = h(d₂), q' = h(d₁), u = e^{rΔt} q'/q, d = (e^{rΔt} − q u)/(1 − q).
Greeks for LR: from steps 1 and 2 of the plain tree (no extension), documented as biased by O(Δt).

**American put**: at every node V = max(continuation, K − S). Exercise boundary: at each step, the highest node where exercise is optimal (NaN if none).

**Nodes for display** (`keepNodes: true`): arrays per step of S and V (and an `exercised` flag for American). Used by the small N = 4 tree and by the surface.

**Surface from the tree**: the nodes cover a cone in (t, S). Resample onto the display grid: for each display τ, take the time level t = T − τ rounded to the nearest step, interpolate linearly in ln S between the nodes of that level; cells outside the cone are NaN (not drawn).

**Convergence helper**:

```js
treeConvergence(p, { Ns /* array of N */, methods = ['crr', 'crr-avg', 'lr'] })
// crr-avg: mean of the CRR prices at N and N+1. Returns {N: [...], crr: [...], 'crr-avg': [...], lr: [...]}
```

**API.**

```js
tree(p, { N = 100, method = 'crr', extended = true, keepNodes = false, display = null })
// returns { price, delta, gamma, theta, valid, nUsed, nodes | null, boundary | null, surface | null, ms }
```

Cost is O(N²): N up to 2000 must run in well under 100 ms in Node.

### 5.3 `price-mc.js`

**Random numbers.** Use `mulberry32`, `polar` and `normals` from `mc.js` (seed 7 by default). Uniforms (needed by QE) come from a separate `mulberry32(seed + 1000)` stream. Fixed seeds everywhere; results are reproducible to the last digit.

**Sample size convention.** N always counts *payoff evaluations*. With antithetic variates, N/2 normals are drawn and paired (Z, −Z), and **the standard error is computed on the N/2 pair averages**, never on the N individual payoffs.

**European, exact simulation.** S_T = S exp((r − ½σ²)T + σ√T Z). Payoffs: call, put, straddle (call + put), digital call (pays 1).

**Control variate** (`control: 'stock'`): Y = e^{−rT} S_T, 𝔼[Y] = S. β̂ = Cov(X, Y)/Var(Y) from the same sample; estimator X̄ − β̂(Ȳ − S); standard error from the sample standard deviation of X − β̂Y. With antithetic and control together, apply the control on the pair averages.

**Outputs of every estimator**: `{ price, se, ci: [lo, hi] /* ±1.96 se */, variancePerPayoff, ms }`. `variancePerPayoff` = se² × N, the number used to compare methods at equal N.

**Convergence** (`mcConvergence`): one run of N_max payoffs; report the running estimate and its standard error at N = 2^k for k from 7 to log₂(N_max).

**Surface** (`mcSurface`): the same N normals for every grid point (common random numbers): for each display τ_j and S_i, S_T = S_i exp((r − ½σ²)τ_j + σ√τ_j Z_k). Returns price and standard error per cell.

**Longstaff-Schwartz** (`lsm`):
- Dates t_m = mT/D, m = 1, …, D (default D = 50), paths simulated exactly on the dates.
- Basis in x = S/K: `'poly2'` {1, x, x²} (default), `'poly3'` {1, x, x², x³}, `'laguerre3'` (weighted Laguerre L₀, L₁, L₂ in x).
- Backward over dates: cash flow CF = payoff at T; at each date, regress the discounted CF on the basis using in-the-money paths only (normal equations, solved by Gaussian elimination with partial pivoting); exercise where intrinsic > fitted continuation; update CF and its date.
- **Two independent path sets**: set A (seed) estimates the regression coefficients at every date; set B (seed + 1) prices with those fixed coefficients. Price = max(K − S, mean over B of discounted CF).
- Returns `{ price, se, boundary /* estimated exercise boundary per date */, scatter /* at a requested date index: ITM S, discounted CF, fitted curve, intrinsic */ }`.

**Greeks by simulation** (`mcGreeks(p, { N, seed, method, h, payoff })`), each value with its standard error:
- `'fd-crn'`: central differences with h (spot units) on the same normals: Δ = (V(S+h) − V(S−h))/(2h), Γ = (V(S+h) − 2V(S) + V(S−h))/h².
- `'fd-indep'`: same formulas with independent normals for each of the three prices (seeds seed, seed+1, seed+2).
- `'pathwise'`: Δ = 𝔼[e^{−rT} f'(S_T) S_T/S], ν = 𝔼[e^{−rT} f'(S_T) S_T(√T Z − σT)], with f' = 1{S_T > K} for a call, −1{S_T < K} for a put, and **f' = 0 for a digital** (implemented honestly: the pathwise digital delta is exactly 0). No pathwise gamma.
- `'lr'`: Δ = 𝔼[e^{−rT} f(S_T) Z/(Sσ√T)], Γ = 𝔼[e^{−rT} f(S_T) (Z² − 1 − Zσ√T)/(S²σ²T)], ν = 𝔼[e^{−rT} f(S_T) ((Z² − 1)/σ − Z√T)].

**Heston paths** (`mcHeston(p, heston, { N, steps, scheme = 'qe', seed })`), European call or put:
- `heston = { v0, kappa, theta, xi, rho }` (θ here is the long-run variance, not the PDE parameter).
- `'qe'` (Andersen 2008), ψ_c = 1.5, γ₁ = γ₂ = ½, Δ = T/steps:
  - m = θ + (v − θ)e^{−κΔ}; s² = v ξ² e^{−κΔ}(1 − e^{−κΔ})/κ + θ ξ² (1 − e^{−κΔ})²/(2κ); ψ = s²/m².
  - If ψ ≤ ψ_c: b² = 2/ψ − 1 + √(2/ψ)·√(2/ψ − 1), a = m/(1 + b²), v' = a(b + Z_v)².
  - Else: p = (ψ − 1)/(ψ + 1), β = (1 − p)/m, v' = 0 if U ≤ p, else ln((1 − p)/(1 − U))/β.
  - ln S' = ln S + rΔ + K₀ + K₁ v + K₂ v' + √(K₃ v + K₄ v') Z_s, with K₀ = −ρκθΔ/ξ, K₁ = γ₁Δ(κρ/ξ − ½) − ρ/ξ, K₂ = γ₂Δ(κρ/ξ − ½) + ρ/ξ, K₃ = γ₁Δ(1 − ρ²), K₄ = γ₂Δ(1 − ρ²); Z_s independent of Z_v.
- `'euler-ft'` (full truncation): v⁺ = max(v, 0); v' = v + κ(θ − v⁺)Δ + ξ√(v⁺Δ) Z_v; ln S' = ln S + (r − ½v⁺)Δ + √(v⁺Δ)(ρ Z_v + √(1 − ρ²) Z_⊥).
- Returns `{ price, se, ci, ms }`.

### 5.4 `price-fourier.js`

**Complex arithmetic.** Small internal helpers on pairs `[re, im]`: add, sub, mul, div, exp, log (principal branch), sqrt (principal branch), and scalar operations. Keep them allocation-light (they run hundreds of thousands of times for a surface).

**Characteristic functions of X = ln(S_T/S)** (u real):
- BS: φ(u) = exp(iu(r − ½σ²)T − ½σ²u²T).
- Heston, **corrected form** (`form: 'trap'`, default; Albrecher et al. 2007):
  d = √((ρξ iu − κ)² + ξ²(iu + u²)), g = (κ − ρξ iu − d)/(κ − ρξ iu + d),
  C = r iu T + (κθ/ξ²)[(κ − ρξ iu − d)T − 2 ln((1 − g e^{−dT})/(1 − g))],
  D = ((κ − ρξ iu − d)/ξ²)·(1 − e^{−dT})/(1 − g e^{−dT}),
  φ(u) = exp(C + D v₀).
- Heston, **original form** (`form: 'original'`; Heston 1993): g₂ = (κ − ρξ iu + d)/(κ − ρξ iu − d), with e^{+dT} and ln((1 − g₂ e^{dT})/(1 − g₂)) in C and D, principal branch of the logarithm. It is implemented on purpose, to show its discontinuity.

**COS** (Fang and Oosterlee 2008), European put, call by put-call parity (more stable):
- x = ln(S/K). Truncation interval, **centered on x + c₁** (the mean of y = ln(S_T/K)): [a, b] = [x + c₁ − L√(c₂ + √c₄), x + c₁ + L√(c₂ + √c₄)] with L = 10 for BS and L = 12 for Heston. An interval centered on c₁ alone misses the density at short maturities away from the money (T = 7 days, K = 70: x = 0.36 while L√c₂ = 0.28), so the price would be wrong there. The width b − a does not depend on x, so u_k and φ(u_k) are the same for every strike and spot at one maturity.
  - BS: c₁ = (r − ½σ²)T, c₂ = σ²T, c₄ = 0.
  - Heston: write X_T = rT − I/2 + M with I = ∫₀ᵀ v dt and M = ∫₀ᵀ √v dW₁. Then c₁ = rT − E[I]/2 and c₂ = E[I] − ρξA + ¼ξ²B, with m(s) = θ + (v₀ − θ)e^{−κs}, h(s) = (1 − e^{−κ(T−s)})/κ, E[I] = θT + (v₀ − θ)(1 − e^{−κT})/κ, A = ∫₀ᵀ m h ds = [θ(T − (1 − e^{−κT})/κ) + (v₀ − θ)((1 − e^{−κT})/κ − T e^{−κT})]/κ, B = ∫₀ᵀ m h² ds = [θ(T − 2(1 − e^{−κT})/κ + (1 − e^{−2κT})/(2κ)) + (v₀ − θ)((1 − e^{−κT})/κ − 2T e^{−κT} + (e^{−κT} − e^{−2κT})/κ)]/κ². Cross-checked in the tests against numerical derivatives of ln φ at u = 0 (c₁ = −i ψ'(0), c₂ = −ψ''(0), ψ = ln φ). The c₂ of Table 11 of Fang and Oosterlee (2008), as transcribed in a first implementation, fails that check (off by 1% at κ = 2 and by 40% at κ = 0.5). c₄ = ψ''''(0) by a fourth central difference of ln φ (step 0.05): with c₄ ignored, L = 12 leaves a truncation error of about 3e−6 at the default Heston parameters and 3e−4 at v₀ = θ = 0.005, whatever N.
- With u_k = kπ/(b − a):
  V = K e^{−rT} Σ'_{k=0}^{N−1} Re[ φ(u_k) e^{iu_k(x − a)} ] U_k, the prime meaning the k = 0 term is halved.
- Put: the payoff K(1 − e^y) is positive for y < 0, so its coefficients integrate over [a, d] with d = min(b, 0): U_k = (2/(b − a))(−χ_k(a, d) + ψ_k(a, d)), and U_k = 0 for every k when a ≥ 0 (the put is worth nothing on the whole interval). Here
  χ_k(c, d) = [cos(u_k(d − a))e^d − cos(u_k(c − a))e^c + u_k sin(u_k(d − a))e^d − u_k sin(u_k(c − a))e^c] / (1 + u_k²),
  ψ_k(c, d) = [sin(u_k(d − a)) − sin(u_k(c − a))]/u_k for k ≥ 1, and d − c for k = 0.
- Call = Put + S − K e^{−rT}.
- Default N = 128 terms. φ(u_k) does not depend on K, S: when pricing a grid of strikes or spots at one maturity, compute φ(u_k) once.

**Heston P1/P2** (cross-check only, used in tests):
C = S P₁ − K e^{−rT} P₂, P_j = ½ + (1/π)∫₀^∞ Re[e^{−iu ln K} f_j(u)/(iu)] du, with f₂(u) = Φ(u), f₁(u) = Φ(u − i)/Φ(−i), Φ the characteristic function of ln S_T (Φ(u) = e^{iu ln S} φ(u)). Gauss-Legendre on [0, 200] with 256 nodes (or adaptive Simpson to 1e−10).

**Implied volatility** (`impliedVol(price, { S, K, T, r, type })`): Newton on vega from the Brenner-Subrahmanyam guess √(2π/T)·C/S, with a bisection fallback on [1e−4, 5]; tolerance 1e−10 on the price. Returns NaN if the price is outside the no-arbitrage bounds (call: (max(S − K e^{−rT}, 0), S); put: (max(K e^{−rT} − S, 0), K e^{−rT})).

**API.**

```js
cfBS(u, p); cfHeston(u, p, heston, { form = 'trap' })
cos(p, { model = 'bs' | 'heston', heston, N = 128, L })      // {price, a, b, ms}
cosGrid(p, { model, heston, N, Ks | Ss, Ts })                 // reuses phi per maturity
hestonP1P2(p, heston)                                          // tests only
impliedVol(price, { S, K, T, r, type })
sigmaEff(heston, T)  // sqrt(theta + (v0 - theta)(1 - e^{-kappa T})/(kappa T)): BS vol with the same expected average variance
```

### 5.5 Precomputed references (`scripts/price/build_reference.mjs` → `_gen/price/`)

- `american-put-reference.json`: the American put at the reference parameters (S = K = 100, σ = 0.2, r = 0.04, T = 0.25) and at the "High rate" case (r = 0.10): price at S = K and the full curve over S ∈ [60, 140] (81 points), plus the exercise boundary over τ (101 points). Computed by `solvePDE` with M = N = 8000, Brennan-Schwartz, θ = ½, Rannacher 2. The script also runs an LR tree with N = 10001 and writes both values; it fails (exit 1) if they differ by more than 2e−4.
- `heston-reference.json`: COS prices with N = 1024 on the Heston default parameters, a grid K ∈ {70, 80, …, 130} × T ∈ {1/12, 0.25, 0.5, 1, 2}, and the "trap case" preset (section 6.10).
- Files are small (well under 1 MB) and committed. The page loads them with `fetch` relative to the page.

## 6. Page 1: `price/index.html`

### 6.1 Layout

Same shell as `trade/index.html` and `basics/index.html`: `.container.doc`, sticky `nav.toc` on the left, `main.doc-main.price` on the right, `header.strat-head` with `h1` "Price" and a `p.lede` (lede text: placeholder for Romain). KaTeX and D3 loaded like the Trade page. `injectHeader()` from `ui.js`.

Sections, numbered in the order shown (two-digit numbers as on every page, `h2` with `<span class="n">`):

| # | id | Title |
|---|---|---|
| 01 | `overview` | Overview |
| 02 | `pde` | The Black-Scholes PDE |
| 03 | `finite-differences` | Finite differences |
| 04 | `risk-neutral` | Risk-neutral pricing |
| 05 | `trees` | Binomial trees |
| 06 | `monte-carlo` | Monte Carlo |
| 07 | `mc-greeks` | Greeks by simulation |
| 08 | `fourier` | Fourier and Heston |

**Standard subsections of a method section** (`h3`, unnumbered, no trailing dot), in this order: *The idea*, *Derivation* (one or more `<details class="derivation">`, collapsed), *Algorithm*, *Explore* (the interactive part), *Where it breaks*, *In practice*. Sections 01, 02 and 04 have their own subsections (below).

### 6.2 The model bar

A sticky bar under the site header (same pattern and styling as Trade's `.trade-bar`), shared by every section:

- **Product chips**: Call · Put · American put.
- **Case chips** (presets: one click sets the sliders; any slider move afterwards deselects the chip):
  - Reference: S = 100, K = 100, σ = 20%, r = 4%, T = 91 days.
  - Deep ITM: S = 140 (call) or S = 60 (put), other values as Reference.
  - Deep OTM: S = 60 (call) or S = 140 (put).
  - 1 week: T = 7 days.
  - High vol: σ = 60%.
  - High rate: r = 10%.
- **Sliders** (via `controlRow`): S (50 to 150, step 1), K (50 to 150, step 1), T (1 to 730 days, step 1), σ (5% to 80%, step 1), r (0% to 15%, step 0.25).
- Every input has a one-line definition in its `title` (CLAUDE.md: every input has a visible definition).

Every section reads the model from the bar. Each section's own control row holds only the parameters of its method. The Fourier section adds the Heston parameters; the risk-neutral section adds μ.

The product drives the reference: European call and put use `bs.js`; the American put uses the PDE reference (see 6.4).

### 6.3 Placeholders for Romain's content

Wherever explanatory content goes, insert:

```html
<div class="todo" data-todo="fd-idea">Romain: the idea of finite differences in one or two sentences.</div>
```

- `data-todo` is a unique key: `<section id>-<subsection>` (for example `trees-algorithm`, `mc-where-it-breaks`).
- The text says *what* goes there, in one line, nothing more.
- CSS (in the Price block of `greeklab.css`): dashed 1px border in the accent color, muted text, small padding. Clearly visible so nothing ships unfinished.
- Derivations: `<details class="derivation"><summary>Derivation: …title…</summary><div class="todo" data-todo="…">…</div></details>`.
- The final batch lists every remaining `data-todo` key in its report.

### 6.4 Compute tiers and the worker

| Tier | Budget | When it runs | Used for |
|---|---|---|---|
| 1 | < 50 ms per update | on every slider `input` event | BS, PDE, trees up to N = 1000, COS, densities, small MC (≤ 2·10⁴ payoffs at one point) |
| 2 | < 100 ms coarse, < 1 s fine | coarse grid (15 × 15) during drag, fine grid (41 × 31) on release (debounce 150 ms after the last input) | trees above N = 1000, MC surfaces, convergence charts |
| 3 | seconds | in `price-worker.js`, with a progress line and a result that replaces a "computing…" state | LSM, MC Greeks vs h sweeps, Heston MC validation, American reference recomputation off the reference parameters |

Worker protocol: messages `{ id, job, args }` in, `{ id, progress }` and `{ id, result }` out. The page keeps the latest `id` per mount and ignores stale results; a new tier 3 job for the same mount terminates the running worker and starts a new one.

**American reference on the page**: at the reference parameters, read `_gen/price/american-put-reference.json`. Elsewhere, compute a reference live with `solvePDE` (M = N = 2000, Brennan-Schwartz, θ = ½, Rannacher 2) in the worker (tier 3) and label it "reference (PDE, 2000 × 2000)".

### 6.5 The 3D surface component (`surface3d.js`)

```js
const s = surface3d(mount, {
  x, y,              // grid axes (arrays), e.g. x = S, y = tau (shown in days)
  z,                 // 2D array [y][x] or Float64Array, NaN cells are not drawn
  xLabel, yLabel, zLabel,
  mode: 'value' | 'diverging',  // diverging: symmetric color scale around 0 (errors)
  lines: [ { points: [[x, y, z], ...], style: 'boundary' } ],  // optional overlays (exercise boundary)
  readout: (xv, yv, zv) => string,  // header and value for the hover readout
});
s.update({ z, lines });   // fast path: same grid, new values
s.update({ x, y, z });    // new grid
```

- **Rendering**: SVG, one `path` per quad, orthographic projection with azimuth and elevation, painter's algorithm (sort quads by depth). Up to 41 × 41 grid (1600 quads) must render in under 30 ms.
- **Interaction**: drag rotates (elevation clamped to 10° to 80°), double click resets the view. Default view: azimuth −50°, elevation 30°. All surfaces of the page share the same default view.
- **Color**: `value` mode: a sequential ramp from the page background tone to the accent color; `diverging` mode: two hues around a neutral 0, symmetric bounds ±max|z| (CSS tokens from `greeklab.css`). Thin wireframe in `--line`.
- **Axes**: three axes with ticks and titles, styled like `charts.js` (gridlines and axes in `--line`, titles never over a tick label). z axis title: "price" or "error".
- **Readout**: on hover, the nearest grid node is highlighted and a readout shows x, y, z (same style as the site readouts: no KaTeX, at most 40% of the plot width).
- **Robustness**: non-finite z values are NaN cells; if all values are NaN, show "no finite values" in the plot area.
- **Size**: full column width (1000px), height 420px. Price surface and error surface sit side by side (two 490px panels) when a section shows both.
- Projection and depth sorting live in pure exported helpers (`project`, `sortQuads`) so they can be unit tested in Node.

### 6.6 2D charts

Line charts with linear or log axes, optional confidence band, optional dashed guide lines (slopes 1 and 2 on log-log charts), legend through chips as on the site. Reuse `charts.js` helpers if a suitable one exists; otherwise write a small `lineChart` in `price.js` following the same visual rules (CLAUDE.md, Charts). Readouts: header + 3-column rows, no KaTeX.

### 6.7 Section 01 · Overview

Subsections: *Two routes to a price*, *The map of methods*.
- Placeholders: `overview-routes` (the two routes and Feynman-Kac, Romain), `overview-map` (the map of methods, Romain).
- **Figure** (built by `price.js`, inline SVG, static): two columns, "PDE route" (PDE → finite differences) and "expectation route" (risk-neutral expectation → trees, Monte Carlo, Fourier), joined by a "Feynman-Kac" link between the two heads. Each method box links to its section anchor. Monochrome, labels only (no explanatory text).

### 6.8 Section 02 · The Black-Scholes PDE

Subsections: *The hedging argument*, *Terminal and boundary conditions*, *The PDE in τ and in ln S*, *The American put*, *Explore*.
- Placeholders for each subsection except *Explore*. The derivation of the PDE goes in `<details class="derivation">` (placeholder). The page must link to `basics/index.html#greeks` for "theta pays for gamma" and must not redefine it (Romain writes the sentence; Claude Code keeps the link target valid).
- **Explore**: the BS price surface on (S, τ) for the product of the bar (European call or put; for the American put, the PDE reference surface, tier 3 off-reference). Display grid S ∈ [0.6K, 1.4K], τ ∈ [1 day, T]. Tier 1.

### 6.9 Section 03 · Finite differences

**Controls** (section row): θ (0 to 1, step 0.05, default 0.5), M (20 to 800, default 200), N (5 to 800, default 100), domain width w (2 to 8, default 5, in units of σ√T), Rannacher (chip on/off, default on), payoff smoothing (chip on/off, default on), exercise method for the American put (chips Brennan-Schwartz / projection).

**Status line** (UI text): scheme name from θ ("explicit", "implicit", "Crank-Nicolson", or "θ = 0.65"), stability ratio and "stable" / "unstable", positivity of the coefficients.

**Panels:**
1. Price surface and error surface (vs `bs.price` for European, vs the American reference for the American put). Exercise boundary drawn on the American surface (`lines`). Tier 1.
2. **Gamma slice**: Γ against S at τ = 7 days (or T if shorter), PDE vs closed form. This is where the Crank-Nicolson oscillations show (θ = ½, Rannacher off, N small) and disappear (Rannacher on). Tier 1.
3. **Convergence (log-log)**: error at S = K against M, with N = M/2 for implicit, Crank-Nicolson and Crank-Nicolson + Rannacher, and N chosen to satisfy the stability limit for explicit; guide lines of slope 1 and 2. M ∈ {25, 50, 100, 200, 400, 800}. European only. Tier 2, computed on release.

**Where it breaks** (interactive hooks, Romain writes the text): explicit beyond the stability limit (θ = 0, N small: the surface blows up, values clipped and NaN cells skipped, status "unstable"); Crank-Nicolson without Rannacher at 1 week (gamma oscillations); a domain too narrow (w = 2: error grows near the edges).

### 6.10 Section 04 · Risk-neutral pricing

Subsections: *Changing the measure*, *The pricing formula*, *Feynman-Kac*, *Two numéraires*, *Optimal stopping*, *Explore*.
- The call derivation already exists on `vanillas/long-call.html`: the page links to it (Romain's sentence, Claude Code keeps the link valid).
- **Explore**, two panels, tier 1:
  1. **Paths under ℙ and ℚ**: 20 paths each over [0, T], from the same normals, under drift μ (slider μ, −20% to +40%, default 10%) and under r. A label shows the BS price, which does not change with μ.
  2. **Density of S_T under ℚ**: log-normal density, vertical line at K, the area S_T > K shaded and labeled "N(d₂) = …". A chip switches to the stock measure ℚ^S (drift r + σ²), whose shaded area is N(d₁).

### 6.11 Section 05 · Binomial trees

**Controls**: N (2 to 2000, default 100), method chips CRR / Leisen-Reimer, chip "average N and N+1" (CRR only).

**Panels:**
1. **A small tree** (N = 4, fixed): nodes with S and V, exercised nodes marked for the American put. SVG. Tier 1.
2. Price surface and error surface on the cone of the tree (NaN outside), exercise boundary on the American surface. Tier 1 up to N = 1000, tier 2 above.
3. **The zigzag** (signed error, linear y axis): CRR, CRR average N and N+1, and Leisen-Reimer, for N from 10 to 300 (every N for CRR and the average, odd N for LR), at the current model. A chip switches to log |error|. Tier 2, on release.
4. Readout line: price, delta, gamma, theta of the tree vs the reference (desk units).

**Where it breaks**: the zigzag of CRR; q outside (0, 1) (high r with low σ and small N: warning).

### 6.12 Section 06 · Monte Carlo

**Controls**: paths N (slider on log₁₀ N from 3 to 6, step 0.25, readout shows N), seed (1 to 100, default 7), chips antithetic on/off, control variate on/off. The product chips of the bar apply; this section adds a **Straddle** chip (local to the section) for the antithetic failure case.

**Panels:**
1. **Convergence**: running estimate against N (log x axis) with its 95% band, reference line. Tier 2.
2. **Variance reduction table**: plain, antithetic, control variate, both: price, standard error, variance per payoff, time (ms), efficiency relative to plain = (var_plain × t_plain)/(var × t). Fixed N = 10⁵. Tier 2.
3. Price surface and error surface (common random numbers; the error surface shows noise, not structure). Tier 2.
4. **Longstaff-Schwartz** (shown when the product is American put; otherwise a line says it applies to the American put): controls paths (10⁴ to 2·10⁵), dates D (10 to 100), basis chips (poly2, poly3, Laguerre). Result: LSM price ± standard error vs the reference; scatter at a date chosen with a slider (ITM paths: S vs discounted cash flow, fitted continuation curve, intrinsic line); estimated exercise boundary vs the PDE boundary. Tier 3.

**Where it breaks**: antithetic on the straddle (efficiency ≈ 1 or below); deep OTM call (most payoffs zero, large relative error).

### 6.13 Section 07 · Greeks by simulation

Short section. **Controls**: N (log₁₀ from 3 to 6), seed.

**Panels** (tier 3, in the worker):
1. **Error vs h** (log-log): |error| of Δ and Γ (vs `bs.greeks`) against h ∈ {0.01, 0.03, 0.1, 0.3, 1, 3, 10}, for `fd-crn` and `fd-indep`, with error bars of ±1.96 standard errors. Shows the bias at large h and the variance blow-up at small h (and for Γ even with common random numbers).
2. **Digital delta**: pathwise (exactly 0) vs likelihood ratio (with its 95% band) vs the closed form (`digitalGreeks`), against N.

### 6.14 Section 08 · Fourier and Heston

Subsections: *The Heston model*, *The characteristic function*, *COS*, *Explore*, *Where it breaks*, *In practice*. The Heston P1/P2 formula (the analogue of N(d₁), N(d₂)) goes in a derivation placeholder.

**Controls**: v₀ (0.005 to 0.25, default 0.04), κ (0.1 to 10, default 2), θ (0.005 to 0.25, default 0.04), ξ (0.05 to 1.5, default 0.5), ρ (−0.95 to 0.5, default −0.7), COS terms N (slider on log₂ N from 4 to 9, default 128). S, r and T come from the bar. **Feller indicator**: "2κθ = …, ξ² = …, Feller satisfied / violated".

**Panels:**
1. **Implied volatility surface** on (K, T): K ∈ [0.7S, 1.3S] (25 points), T ∈ [1 month, 2 years] (20 points), COS then `impliedVol`. Tier 1. A chip switches to the BS surface (flat at σ_eff) for contrast.
2. **Price surface** on (S, τ) under Heston, and a chip "Heston − BS(σ_eff)" (diverging mode). Tier 1.
3. **COS convergence**: |error| against N (log y), BS vs closed form and Heston vs COS N = 1024; next to it the Monte Carlo error 1/√N curve at the same model for contrast (two small charts side by side, each with its own x axis). Tier 1.
4. **The trap**: price against T (0.1 to 10 years) for the original and the corrected characteristic functions, on a preset "trap case" (a chip loads it). The preset must be chosen so that the original form visibly jumps: find parameters where the original form deviates from the corrected one by more than 1% of the price at some T in (0, 10], and store them in `heston-reference.json`. Tier 1.
5. **Validation**: a button "Check with Monte Carlo" runs `mcHeston` (QE, N = 2·10⁵, 100 steps per year) in the worker and shows COS vs MC ± 1.96 se. Tier 3.

## 7. Performance targets (checked by `scripts/price/bench.mjs` in Node)

| Call | Target |
|---|---|
| `solvePDE` M = 200, N = 100, with a 41 × 31 display grid | < 15 ms |
| `tree` CRR N = 1000 (price and Greeks) | < 20 ms |
| `tree` with nodes, N = 200, resampled to 41 × 31 | < 20 ms |
| `mcSurface` 15 × 15, N = 2·10⁴ | < 100 ms |
| `mcSurface` 41 × 31, N = 2·10⁴ | < 1 s |
| `cosGrid` Heston 25 × 20, N = 128 + `impliedVol` | < 50 ms |
| `lsm` 5·10⁴ paths, 50 dates, poly2 | < 3 s |
| `surface3d` render 41 × 41 (browser) | < 30 ms (checked by eye in the screenshot batch with `performance.now()` logs) |

## 8. Tests (`tests/price.test.mjs`)

Same structure as `tests/bs.test.mjs`: groups printed as `ok    <group>` or `FAIL  <group>: <detail>`, a final count, exit code 1 on any failure. Tolerances are absolute unless stated; reference parameters R = (S 100, K 100, σ 0.2, r 0.04, T 0.25).

**PDE**
- Crank-Nicolson + Rannacher, M = 400, N = 200, at R: |call − BS| < 1e−3, |put − BS| < 1e−3.
- Order: CN + Rannacher error ratio when (M, N) doubles from (100, 50) to (200, 100) to (400, 200): each ratio in [3, 5]. Implicit with M = 800 fixed, N doubling 25 → 50 → 100: ratios in [1.6, 2.4].
- Greeks at R (M = 400, N = 200): |Δ − BS| < 1e−3, |Γ − BS| < 2e−4, |Θ − BS| < 0.05 per year.
- Put-call parity of PDE prices at R: < 2e−3.
- Explicit at 2× the stability limit: `stable === false` and (non-finite price or |error| > 1). Explicit at 0.9× the limit: `stable === true` and |error| < 5e−3.
- Every θ in {0.5, 0.6, 0.75, 1} with M = 400, N = 400: error < 5e−3; output never throws.
- American put ≥ European put and ≥ K − S on the whole grid; with r = 0, American put = European put within 1e−4; American call (style american, type call) = European call within 1e−4.
- American put at R vs `american-put-reference.json`: < 5e−4 (M = N = 2000).
- Brennan-Schwartz vs projection: both within 2e−3 of the reference at M = N = 800.
- Exercise boundary is non-decreasing in t (non-increasing in τ) and below K.

**Trees**
- CRR N = 1000 at R: |error| < 5e−3. LR N = 101: |error| < 1e−4. LR order: |err(51)|/|err(101)| in [3, 5].
- Mean |error| of crr-avg over N = 50..60 is below the mean |error| of crr over the same N.
- Extended CRR Greeks at R, N = 500: |Δ − BS| < 2e−3, |Γ − BS| < 5e−4, |Θ − BS| < 0.1 per year.
- American put LR N = 1001 vs the reference: < 5e−4. American call = European call.
- q in (0, 1) at R; `valid === false` for σ = 0.05, r = 0.15, T = 2, N = 2.
- LR with even N uses N + 1 (`nUsed`).

**Monte Carlo**
- European call, N = 2·10⁵, seed 7: |price − BS| < 3 se.
- The reported se is right: 200 runs of N = 2000 with seeds 1..200; the standard deviation of the 200 estimates is within 20% of the mean reported se. Same check with antithetic on (se on pair averages).
- Antithetic, call at R: variancePerPayoff < 0.6 × plain. Straddle at R: antithetic variancePerPayoff > 0.8 × plain.
- Control variate (stock), call at R: variancePerPayoff < 0.4 × plain.
- `mcSurface` cells within 4 se of BS on a 5 × 5 grid.
- LSM American put at R (5·10⁴ paths, 50 dates, poly2, separate paths): price in [reference − 0.05, reference + 3 se].
- Greeks: pathwise Δ and ν of the call within 3 se of BS; LR Δ and Γ within 3 se; fd-crn Δ with h = 0.5 within 3 se + 1e−3; pathwise digital Δ === 0 exactly; LR digital Δ within 3 se of `digitalGreeks`.
- Heston QE, N = 2·10⁵, 100 steps per year, default Heston parameters, T = 0.5, K ∈ {90, 100, 110}: within 3 se + 0.02 of COS N = 1024. Euler full truncation: within 3 se + 0.05.

**Fourier**
- COS BS vs `bs.price`: N = 128 at T ∈ {0.25, 1, 5}: < 1e−8; T = 7/365: N = 256, < 1e−6. Calls and puts, K ∈ {70, 100, 130}.
- Heston COS N = 256 vs P1/P2 integration: < 1e−6 on the reference grid.
- Heston with ξ = 1e−4: equal to BS at σ_eff within 1e−5.
- Heston cumulants: closed forms vs numerical derivatives of ln φ: < 1e−6.
- Original vs corrected form: equal within 1e−10 for T ≤ 1 at the default parameters; on the trap preset, they differ by more than 1% of the price at some T.
- Put-call parity of COS prices: < 1e−10.
- Implied volatility round trip (BS price → iv → price) on K ∈ [60, 140], T ∈ {7/365, 0.25, 2}, σ ∈ {0.05, 0.2, 0.8}: < 1e−9; NaN outside the bounds.

**3D helpers**
- `project` of the 8 corners of a unit cube at a few view angles matches hand-computed values.
- `sortQuads` returns quads in non-increasing depth.

## 9. Things to flag, not to decide

Write these in the batch report (commit message body) if they come up:
- any tolerance above that cannot be met, with the measured value and a hypothesis;
- any place where `charts.js`, `ui.js` or the CSS would need a change;
- any formula in this spec that seems wrong (do not silently "fix" it: test both and report);
- any performance target missed.
