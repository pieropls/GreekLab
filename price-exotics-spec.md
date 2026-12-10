# GreekLab · Price, page 2 (exotics): specification

Owner: Romain Almeida. Branch: `romain`. Companion file: `price-exotics-batches.md`.

> **Temporary file.** Like `price-spec.md` and `price-batches.md`, this file sits at the repo root of the branch `romain` only so that it reaches the VM. Do not edit, move or delete it unless Romain asks. Romain removes it before anything is merged into `main`.

**This spec extends `price-spec.md`.** Its sections 0 (read first), 2 (hard rules), 5.0 (parameter object), 6.3 (placeholders), 6.4 (compute tiers and worker), 6.5 (3D surface), 6.6 (2D charts) and 8 (test style) apply unchanged here. Where this file is silent, `price-spec.md` decides. When the two disagree, stop and report.

---

## 1. Goal and central idea

Page 1 priced options whose payoff depends on S_T only. Page 2 prices two products whose payoff depends on the **path**, and shows that *what the payoff needs from the path decides which method works*:

- a **barrier option** needs to know whether the path touched H: a *boundary* in the space of prices;
- an **arithmetic Asian option** needs the average of the path: an *extra state variable*, one more dimension.

This page is applied, not theoretical: every method was introduced on page 1, and page 2 links back to the page 1 sections instead of re-deriving anything. The page opens with the answer (a computed table of what works where), then each section demonstrates it.

The planned page 3 (summary) is dropped: the table at the top of page 2 replaces it.

## 2. Decisions already taken (do not reopen)

- Barriers: two knock-out calls only, the *regular* down-and-out call (H < K) and the *reverse* up-and-out call (H > K). Knock-ins appear only in tests (in-out parity).
- Monitoring of barriers: continuous and discrete (daily), with a switch.
- Asian: the arithmetic average call and put on discrete dates, with the geometric average as control variate and as exact benchmark.
- Methods on page 2: PDE, binomial tree, Monte Carlo (plain, with Brownian bridge for barriers, with the geometric control for Asians), and the Turnbull-Wakeman approximation for Asians. Fourier is not used (it sees only the law of S_T): one line in Romain's legend.
- The one-dimensional PDE for Asians (Večeř) is cited by Romain, not implemented. Trees are not implemented for Asians: page 2 shows why they break.
- No interview questions anywhere on the page.

## 3. Files

| File | Role |
|---|---|
| `price/exotics.html` | Page 2: structure, Romain's content, `data-mount` slots. |
| `assets/js/price-exotics.js` | The page module of page 2 (DOM). Imports the shared page infrastructure from `price.js`. |
| `assets/js/price.js` | **Refactored** (batch price-11): the shared parts become exported functions (model bar, case chips, tier scheduler, worker client, `lineChart`, surface defaults). Page 1 behaves exactly as before. |
| `assets/js/price-worker.js` | New job types for page 2. |
| `assets/js/price-pde.js` | Adds barrier options (continuous and discrete monitoring). |
| `assets/js/price-tree.js` | Adds barrier options with optional Boyle-Lau alignment. |
| `assets/js/price-mc.js` | Adds barrier Monte Carlo (plain and Brownian bridge), the BGK shift helper, arithmetic and geometric Asian Monte Carlo with controls, the discrete geometric Asian closed form and Turnbull-Wakeman. |
| `scripts/price/build_reference.mjs` | Adds the page 2 references (section 6). |
| `_gen/price/exotics-reference.json` | Page 2 references. |
| `tests/price.test.mjs` | Adds the groups **Barriers** and **Asians** (section 7). |
| `docs/screenshots/price-02/` | Screenshots at 1440px (final batch). |

Page 1 files keep passing their tests unchanged.

## 4. Engines

### 4.1 Barrier parameters

```js
// added to p for barriers
{ barrier: { H, dir: 'down' | 'up', knock: 'out' | 'in', monitoring: 'continuous' | 'discrete', dates: n } }
// dates: number of equally spaced monitoring dates t_i = iT/n, i = 1..n (discrete only).
// Daily monitoring: n = round(T * 365).
```

Reference closed form (continuous monitoring): `barrierPrice` and `barrierGreeks` from `bs.js` (no rebate).

### 4.2 PDE (`price-pde.js`)

- **Continuous monitoring**: the barrier is a grid boundary with V = 0. Down-and-out: x_min = ln H; up-and-out: x_max = ln H. The other boundary is as in page 1. **Both ln H and ln K must be nodes**: take Δx = |ln K − ln H|/m with the integer m giving the M closest to the requested one, and report `mUsed`.
- **Discrete monitoring**: normal domain on both sides of H (as in page 1); at every time level that coincides with a monitoring date, set V = 0 at the nodes on the knocked-out side (S ≤ H down, S ≥ H up). N is rounded up to a multiple of n so that every monitoring date is a time level; report `nUsed`.
- **Payoff smoothing**: for the up-and-out call the payoff jumps from H − K to 0 at H; with `smoothing: 'average'`, the cell containing H uses the cell average (in addition to the strike cell).
- Knock-in: vanilla minus knock-out on the same grid.
- Greeks at the nodes as in page 1.

### 4.3 Tree (`price-tree.js`)

- CRR with the barrier checked at the nodes: V = 0 at nodes on the knocked-out side, at every step (continuous) or only at the steps that coincide with monitoring dates (discrete; N rounded up to a multiple of n, report `nUsed`).
- **Boyle-Lau alignment** (`alignN: true`): use N* = floor(m² σ² T / (ln(S/H))²) with m the smallest integer for which N* ≥ the requested N, so that a layer of nodes lies just on the barrier side. Report `nUsed`. Continuous monitoring only.
- No extended tree for barriers; Greeks are not needed from the tree on page 2.

### 4.4 Monte Carlo (`price-mc.js`)

**Barriers** (`mcBarrier(p, { N, seed, steps, bridge })`):
- Paths simulated exactly on `steps` equally spaced dates.
- Plain estimator: the option is knocked out if any simulated date is on the knocked-out side. With `steps` = n this *is* the discrete-monitoring price; used for a continuous barrier, it is biased upward for a knock-out.
- **Brownian bridge** (`bridge: true`, continuous monitoring): on each interval [t_i, t_{i+1}] where both ends are on the live side, the probability of not crossing is
  q_i = 1 − exp(−2 ln(S_i/H) ln(S_{i+1}/H) / (σ² Δt)).
  The estimator multiplies the payoff by Π q_i (conditional expectation, no extra random number), and by 0 if a simulated date is on the knocked-out side.
- Returns `{ price, se, ci, variancePerPayoff, ms }` as in page 1.

**BGK shift** (`bgkPrice(p)`): approximates a discretely monitored barrier price by the continuous closed form with a shifted barrier, H' = H·exp(+β σ √(T/n)) for an up barrier and H·exp(−β σ √(T/n)) for a down barrier, β = 0.5826 (Broadie, Glasserman and Kou 1997). Uses `barrierPrice` from `bs.js`.

**Asians** (`mcAsian(p, { N, seed, dates: n, average: 'arithmetic' | 'geometric', antithetic, control: 'none' | 'geometric' })`):
- Averaging dates t_i = iT/n, i = 1..n (t = 0 excluded), paths simulated exactly on the dates.
- Arithmetic A = (1/n) Σ S_{t_i}, geometric G = exp((1/n) Σ ln S_{t_i}); payoffs (A − K)⁺, (K − A)⁺ and the same with G.
- **Geometric control** (`control: 'geometric'`, arithmetic only): Y = e^{−rT} payoff(G), 𝔼[Y] from the discrete geometric closed form below; β̂ = Cov/Var on the same sample (as in page 1).
- Same output object and the same rule for antithetic standard errors as in page 1.

**Discrete geometric Asian closed form** (`geometricAsianDiscrete(p, n)`), exact:
ln G is normal with mean μ_G = ln S + (r − ½σ²) t̄, t̄ = (1/n) Σ t_i, and variance σ_G² = (σ²/n²) Σ_i Σ_j min(t_i, t_j).
Call = e^{−rT} [e^{μ_G + ½σ_G²} N(d₁) − K N(d₂)], put = e^{−rT} [K N(−d₂) − e^{μ_G + ½σ_G²} N(−d₁)], d₁ = (μ_G − ln K + σ_G²)/σ_G, d₂ = d₁ − σ_G.

**Turnbull-Wakeman** (`turnbullWakeman(p, n)`), discrete form (moment matching to a log-normal):
M₁ = (1/n) Σ S e^{r t_i}, M₂ = (1/n²) Σ_i Σ_j S² e^{r(t_i + t_j) + σ² min(t_i, t_j)},
s² = ln M₂ − 2 ln M₁, m = ln M₁ − ½s²,
call = e^{−rT}[M₁ N(d₁) − K N(d₂)], put = e^{−rT}[K N(−d₂) − M₁ N(−d₁)], d₁ = (m − ln K + s²)/s, d₂ = d₁ − s.

**Distinct averages** (`distinctAverages(N)`, for the "why trees break" chart): enumerate the 2^N paths of a CRR tree with N steps (N ≤ 20), count the distinct arithmetic averages (values rounded to a relative 1e−12). Compare with N + 1 distinct terminal prices.

## 5. Page 2: `price/exotics.html`

### 5.1 Layout

Same shell as page 1 (`price-spec.md` 6.1), `h1` "Exotics" with the breadcrumb "Price / Exotics" (same breadcrumb style as the strategy pages), `p.lede` placeholder. Sections:

| # | id | Title |
|---|---|---|
| 01 | `what-works` | What works where |
| 02 | `barriers` | Barrier options |
| 03 | `asians` | Asian options |
| 04 | `in-practice` | In practice |

At the bottom of page 1, add a link "Next: Exotics →" to `exotics.html`; at the bottom of page 2, "← Theory and vanillas" back to `index.html` (UI navigation, allowed).

Each method mentioned on page 2 links to its page 1 section (`index.html#finite-differences`, `#trees`, `#monte-carlo`). Romain writes the sentences; Claude Code keeps the anchors valid.

**Model bar**: the same shared bar as page 1 (S, K, T, σ, r, case chips) without the product chips; each section has its own product chips.

### 5.2 Section 01 · What works where

**The table**: rows are methods, columns are products. Each cell shows the **error of the method for the same compute budget** at the current model, computed live, colored by size; clicking a cell scrolls to the panel that demonstrates it.

| Method \ Product | European call | American put | Down-and-out call | Up-and-out call | Geometric Asian | Arithmetic Asian |
|---|---|---|---|---|---|---|
| PDE (Crank-Nicolson + Rannacher) | ✓ | ✓ | ✓ | ✓ | n.a. | n.a. (Večeř, cited) |
| Binomial tree (CRR, not aligned) | ✓ | ✓ | ✓ | ✓ | n.a. | breaks |
| Monte Carlo (LSM for the American put; daily steps for barriers) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Monte Carlo + Brownian bridge | n.a. | n.a. | ✓ | ✓ | n.a. | n.a. |
| Monte Carlo + geometric control | n.a. | n.a. | n.a. | n.a. | n.a. | ✓ |
| Turnbull-Wakeman | n.a. | n.a. | n.a. | n.a. | n.a. | ✓ |

- **Budget**: each method runs with parameters calibrated to take about 50 ms at the reference case (the calibration is done once in `scripts/price/bench.mjs` and stored as a constant table in `price-exotics.js`; the table is printed in the commit message).
- **Cells**: |error| against the product's reference (6 below); for Monte Carlo methods, |bias| with ± 1.96 se. Barriers use continuous monitoring; Asians use n = 50 dates.
- **Colors**: three levels of the accent color by thresholds 1e−3 and 1e−2 (absolute, in price units), grey for n.a., a hatched grey for "breaks". The thresholds are shown in the legend line (UI text); the verdict words of the legend are Romain's (placeholder `what-works-legend`).
- **Computation**: in the worker (tier 3), recomputed on release of any slider of the bar; cells show "…" while computing.

### 5.3 Section 02 · Barrier options

**Section controls**: chips Down-and-out (regular) · Up-and-out (reverse), H slider (50 to 99 for down, 101 to 150 for up; defaults 90 and 120), chips Continuous · Daily monitoring, method chips PDE · Tree · Monte Carlo (for the surfaces).

**Panels:**
1. **Price and error surfaces** on (S, τ) for the chosen method; the knocked-out region is NaN (not drawn). Reference: closed form (continuous) or the discrete reference (daily). Tier 1 for PDE and tree, tier 2 for Monte Carlo.
2. **The barrier zigzag** (continuous only): signed error of the CRR tree against N for every N from 50 to 500, with the Boyle-Lau aligned N* marked as points on the same chart. Tier 2.
3. **Monte Carlo bias** (continuous only): price minus closed form against the number of steps (5 to 500, log x), for plain and Brownian bridge, each with its 95% band; N = 10⁵ paths. Tier 3.
4. **Discrete monitoring**: price against the number of monitoring dates n (5 to 500, log x): discrete reference (PDE), Monte Carlo with exactly n dates (band), BGK shifted formula, and the continuous closed form as a horizontal line. Tier 3.
5. **Gamma near the barrier** (reverse case): Γ against S from 0.8K to H, PDE vs `barrierGreeks`, at τ = T and τ = 7 days. Tier 1.

### 5.4 Section 03 · Asian options

**Section controls**: chips Call · Put, averaging dates n (slider 2 to 250, default 50), paths N (log₁₀ from 3 to 6), seed, chips antithetic and geometric control.

**Panels:**
1. **Monte Carlo with and without the geometric control**: running estimate against N with 95% bands (plain, control), reference line; and the efficiency table (plain, antithetic, control, both) as on page 1. Tier 2.
2. **Turnbull-Wakeman**: its error against the reference as a 3D surface on (σ, T) with σ ∈ [5%, 80%] and T ∈ [1 month, 3 years], at S = K = 100, r = 4%, weekly dates (52 per year). **Precomputed** (6 below) and labeled with its fixed parameters; a readout line also shows the live Turnbull-Wakeman price vs the Monte Carlo control price at the current model.
3. **Geometric check**: price against n (2 to 1000, log x): Monte Carlo geometric (band), the exact discrete formula, and the continuous formula (`asianPrice` of `bs.js`) as a horizontal line. Tier 2.
4. **Why trees break**: number of distinct averages against N (1 to 20, log y) next to N + 1 distinct terminal prices. Precomputed.

### 5.5 Section 04 · In practice

Placeholder only (`in-practice-desks`), for Romain.

## 6. References (`scripts/price/build_reference.mjs` → `_gen/price/exotics-reference.json`)

- **Discrete barrier reference** at the reference case, both barrier types at their default H, for n ∈ {5, 10, 20, 50, 91, 200, 500}: PDE with discrete monitoring, M = 4000, N = 40·n rounded to a multiple of n (at least 8000), Crank-Nicolson + Rannacher, smoothing on. Cross-check: Monte Carlo with exactly n dates, 10⁶ paths, within 3 se (the script fails otherwise). Off the reference case the page recomputes the discrete reference with the PDE at M = 1500 in the worker.
- **Arithmetic Asian reference** at the reference case, call and put, n = 50: Monte Carlo with geometric control, 10⁷ paths (standard error written too). Off the reference case: 10⁶ paths in the worker.
- **Turnbull-Wakeman error surface**: 15 × 15 grid (σ, T) of section 5.4, reference by Monte Carlo with geometric control, 10⁶ paths per point (write the standard errors too).
- **Distinct averages**: counts for N = 1 to 20.

## 7. Tests (`tests/price.test.mjs`, new groups)

Reference case R as in page 1; barrier defaults H = 90 (down) and H = 120 (up).

**Barriers**
- PDE continuous, M = 400, N = 200: down-and-out call vs `barrierPrice` < 2e−3; up-and-out call < 5e−3. Knock-ins via parity vs `barrierPrice(..., 'in')`: same tolerances.
- PDE grid has ln H and ln K on nodes (`mUsed` reported).
- PDE discrete (n = 10 and n = 91) vs Monte Carlo with the same dates (2·10⁵ paths): within 3 se.
- Knock-out prices decrease toward the continuous price as n increases (n = 5, 20, 91, 500), all above the continuous price.
- BGK at n = 91 vs the discrete reference: relative error < 2% for the down-and-out call.
- Tree, continuous, down-and-out: error at the Boyle-Lau N* closest to 300 < 5e−3; mean |error| over the non-aligned N in [280, 320] is more than 3 times the aligned error.
- Monte Carlo continuous down-and-out with 10 steps: plain price above the closed form by more than 3 se; with the bridge, within 3 se.
- Reverse gamma: for S on the PDE grid with 0.85K ≤ S ≤ H − 2, |Γ_PDE − Γ_closed| < 0.1·|Γ_closed| + 1e−3.

**Asians**
- `geometricAsianDiscrete` vs Monte Carlo geometric (2·10⁵ paths, n = 50): within 3 se; at n = 5000 vs `asianPrice` (continuous): < 1e−3.
- Arithmetic call price (Monte Carlo) ≥ geometric call price (formula).
- Geometric control at R, n = 50: variancePerPayoff < 0.05 × plain.
- Put-call parity of arithmetic Asians on the same normals: C − P = e^{−rT}(M₁ − K) within 3 se.
- Turnbull-Wakeman at R, n = 50, vs the arithmetic reference: < 0.02; its error at σ = 60%, T = 2 is larger than at R.
- `distinctAverages`: non-decreasing in N; count(10) > 10 × 11 and count(20) > 1000 × 21. (N steps give at most 2^N averages, so count(10) ≤ 1024; the counts are 338 and 51,941.)

## 8. Performance targets (added to `scripts/price/bench.mjs`)

| Call | Target |
|---|---|
| PDE barrier continuous M = 200, N = 100, with display grid | < 15 ms |
| PDE barrier daily, M = 200, N = 182 (T = 91 days) | < 25 ms |
| `mcBarrier` 2·10⁴ paths, 91 steps, bridge | < 100 ms |
| `mcAsian` 10⁵ paths, 50 dates, geometric control | < 300 ms |
| Whole "what works where" table (worker) | < 3 s |
