// Finite differences for the Black-Scholes PDE (Price page, section 03). Pure: no DOM,
// deterministic, testable in Node. Specification: price-spec.md 5.1.
//
// In x = ln S and tau = T - t:  V_tau = 1/2 sigma^2 V_xx + nu V_x - r V,  nu = r - sigma^2/2.
// Grid: M intervals in x with the strike on a node, N steps in tau. Theta-scheme (0 explicit,
// 1/2 Crank-Nicolson, 1 implicit, any value in between), tridiagonal systems by the Thomas
// algorithm, Rannacher start-up (implicit half steps), cell-averaged payoff, American put by
// Brennan-Schwartz or projection, Dirichlet boundaries.
//
// p = {S, K, T, sigma, r, type: 'call' | 'put', style: 'european' | 'american'}.
// An American call on a non-dividend stock is solved with the same constraint as the put
// (V >= payoff); it never binds, so it returns the European value.

const now = () => (globalThis.performance ? globalThis.performance.now() : Date.now());

// Payoff averaged over the cell [xl, xr] in x = ln S.
function cellAverage(type, K, xl, xr) {
  const dx = xr - xl;
  const lk = Math.log(K);
  if (type === 'call') {
    if (xr <= lk) return 0;
    const lo = Math.max(xl, lk);
    return (Math.exp(xr) - Math.exp(lo) - K * (xr - lo)) / dx;
  }
  if (xl >= lk) return 0;
  const hi = Math.min(xr, lk);
  return (K * (hi - xl) - (Math.exp(hi) - Math.exp(xl))) / dx;
}

const payoff = (type, S, K) => (type === 'call' ? Math.max(S - K, 0) : Math.max(K - S, 0));

// Dirichlet values [V_0, V_M] at tau.
function boundaryValues(p, american, Smin, Smax, tau) {
  const df = Math.exp(-p.r * tau);
  if (p.type === 'call') return [0, Smax - p.K * df];
  return american ? [p.K - Smin, 0] : [p.K * df - Smin, 0];
}

// The grid of 5.1: [x_min, x_max] around the display range, widened by width sigma sqrt(T)
// on each side, then shifted down (by less than one cell) so that ln K is a node.
export function pdeGrid(p, { M = 200, width = 5, display = null } = {}) {
  let Slo = 0.6 * p.K;
  let Shi = 1.4 * p.K;
  if (display && display.S && display.S.length) {
    Slo = Math.min(...display.S);
    Shi = Math.max(...display.S);
  }
  Slo = Math.min(Slo, p.S);
  Shi = Math.max(Shi, p.S);
  const spread = width * p.sigma * Math.sqrt(p.T);
  let xmin = Math.log(Slo) - spread;
  const xmax0 = Math.log(Shi) + spread;
  const dx = (xmax0 - xmin) / M;
  const j = (Math.log(p.K) - xmin) / dx;
  const shift = (Math.ceil(j - 1e-12) - j) * dx;
  xmin -= Math.max(shift, 0);
  const kIndex = Math.round((Math.log(p.K) - xmin) / dx);
  const x = new Float64Array(M + 1);
  const S = new Float64Array(M + 1);
  for (let i = 0; i <= M; i++) {
    x[i] = xmin + i * dx;
    S[i] = Math.exp(x[i]);
  }
  return { x, S, dx, kIndex };
}

// Four-point Lagrange interpolation of values v (on the uniform grid x) at the point xv.
function lagrangeAt(x, dx, v, xv, offset = 0) {
  const M = x.length - 1;
  let j = Math.floor((xv - x[0]) / dx);
  j = Math.min(Math.max(j, 1), M - 2);
  const t = (xv - x[j]) / dx;
  const w0 = (-t * (t - 1) * (t - 2)) / 6;
  const w1 = ((t + 1) * (t - 1) * (t - 2)) / 2;
  const w2 = (-(t + 1) * t * (t - 2)) / 2;
  const w3 = ((t + 1) * t * (t - 1)) / 6;
  const o = offset;
  return w0 * v[o + j - 1] + w1 * v[o + j] + w2 * v[o + j + 1] + w3 * v[o + j + 2];
}

// Precomputed stencil (index and weights) for repeated interpolation at the same points.
function stencils(x, dx, points) {
  const M = x.length - 1;
  return points.map((xv) => {
    let j = Math.floor((xv - x[0]) / dx);
    j = Math.min(Math.max(j, 1), M - 2);
    const t = (xv - x[j]) / dx;
    return { j, w: [(-t * (t - 1) * (t - 2)) / 6, ((t + 1) * (t - 1) * (t - 2)) / 2, (-(t + 1) * t * (t - 2)) / 2, ((t + 1) * t * (t - 1)) / 6] };
  });
}
const applyStencil = (st, v, o = 0) => st.w[0] * v[o + st.j - 1] + st.w[1] * v[o + st.j] + st.w[2] * v[o + st.j + 1] + st.w[3] * v[o + st.j + 2];

// Delta and gamma at the nodes of one level (row offset o in V), central differences in x.
function nodeGreeks(V, o, M, dx, S, delta, gamma) {
  for (let i = 1; i < M; i++) {
    const vx = (V[o + i + 1] - V[o + i - 1]) / (2 * dx);
    const vxx = (V[o + i + 1] - 2 * V[o + i] + V[o + i - 1]) / (dx * dx);
    delta[i] = vx / S[i];
    gamma[i] = (vxx - vx) / (S[i] * S[i]);
  }
  delta[0] = delta[1];
  gamma[0] = gamma[1];
  delta[M] = delta[M - 1];
  gamma[M] = gamma[M - 1];
}

const finite = (v) => (Number.isFinite(v) ? v : NaN);

export function solvePDE(p, {
  M: M0 = 200, N: N0 = 100, theta = 0.5, rannacher = 2, width = 5,
  smoothing = 'average', exercise = 'brennan-schwartz', display = null,
} = {}) {
  const t0 = now();
  const M = Math.max(4, Math.round(M0)); // whole numbers of intervals and steps
  const N = Math.max(1, Math.round(N0));
  const { K, T, sigma, r, type } = p;
  const american = p.style === 'american';
  const { x, S, dx, kIndex } = pdeGrid(p, { M, width, display });
  const dt = T / N;
  const nu = r - 0.5 * sigma * sigma;
  const a = (sigma * sigma) / (2 * dx * dx) - nu / (2 * dx);
  const b = -(sigma * sigma) / (dx * dx) - r;
  const c = (sigma * sigma) / (2 * dx * dx) + nu / (2 * dx);
  const Smin = S[0];
  const Smax = S[M];

  const tau = new Float64Array(N + 1);
  for (let n = 0; n <= N; n++) tau[n] = n * dt;
  const V = new Float64Array((N + 1) * (M + 1));
  const g = new Float64Array(M + 1); // exercise value (American)
  for (let i = 0; i <= M; i++) g[i] = payoff(type, S[i], K);

  // Level 0: the payoff, cell-averaged or at the nodes; boundary nodes take the boundary values.
  for (let i = 1; i < M; i++) {
    V[i] = smoothing === 'average' ? cellAverage(type, K, x[i] - dx / 2, x[i] + dx / 2) : g[i];
  }
  const [b00, b0M] = boundaryValues(p, american, Smin, Smax, 0);
  V[0] = b00;
  V[M] = b0M;

  const rhs = new Float64Array(M + 1);
  const cp = new Float64Array(M + 1);
  const dp = new Float64Array(M + 1);
  const useBS = american && exercise === 'brennan-schwartz';

  // One step of size h with parameter th, from vector `old` (offset oo, tau0) to row `on`.
  function step(oo, on, tau0, h, th, scratch) {
    const [n0, nM] = boundaryValues(p, american, Smin, Smax, tau0 + h);
    const src = scratch || V;
    const ex = (1 - th) * h;
    for (let i = 1; i < M; i++) {
      rhs[i] = src[oo + i] + ex * (a * src[oo + i - 1] + b * src[oo + i] + c * src[oo + i + 1]);
    }
    rhs[1] += th * h * a * n0;
    rhs[M - 1] += th * h * c * nM;
    const out = V;
    out[on] = n0;
    out[on + M] = nM;
    if (th === 0) {
      for (let i = 1; i < M; i++) out[on + i] = rhs[i];
      if (american) for (let i = 1; i < M; i++) if (!(out[on + i] >= g[i])) out[on + i] = Math.max(out[on + i], g[i]);
      return;
    }
    const lo = -th * h * a;
    const di = 1 - th * h * b;
    const up = -th * h * c;
    if (useBS) {
      // Brennan-Schwartz: eliminate from the top, substitute upward with the constraint.
      cp[M - 1] = di;
      dp[M - 1] = rhs[M - 1];
      for (let i = M - 2; i >= 1; i--) {
        cp[i] = di - (up * lo) / cp[i + 1];
        dp[i] = rhs[i] - (up * dp[i + 1]) / cp[i + 1];
      }
      out[on + 1] = Math.max(dp[1] / cp[1], g[1]);
      for (let i = 2; i < M; i++) out[on + i] = Math.max((dp[i] - lo * out[on + i - 1]) / cp[i], g[i]);
      return;
    }
    // Thomas, top-down elimination.
    cp[1] = up / di;
    dp[1] = rhs[1] / di;
    for (let i = 2; i < M; i++) {
      const m = di - lo * cp[i - 1];
      cp[i] = up / m;
      dp[i] = (rhs[i] - lo * dp[i - 1]) / m;
    }
    out[on + M - 1] = dp[M - 1];
    for (let i = M - 2; i >= 1; i--) out[on + i] = dp[i] - cp[i] * out[on + i + 1];
    if (american) for (let i = 1; i < M; i++) if (out[on + i] < g[i]) out[on + i] = g[i];
  }

  const R = theta === 0.5 ? Math.max(0, Math.floor(rannacher)) : 0;
  const half = R > 0 ? new Float64Array(M + 1) : null;
  for (let n = 0; n < N; n++) {
    const oo = n * (M + 1);
    const on = (n + 1) * (M + 1);
    if (n < R) {
      // Two fully implicit half steps; the intermediate level is written to the target row,
      // copied out, then the second half step overwrites it.
      step(oo, on, tau[n], dt / 2, 1);
      half.set(V.subarray(on, on + M + 1));
      step(0, on, tau[n] + dt / 2, dt / 2, 1, half);
    } else {
      step(oo, on, tau[n], dt, theta);
    }
  }

  // Exercise boundary: at each level, the largest interior S_i < K where V_i - g_i < 1e-9 K.
  let boundary = null;
  if (american && type === 'put') {
    boundary = new Float64Array(N + 1);
    for (let n = 0; n <= N; n++) {
      const o = n * (M + 1);
      let s = NaN;
      for (let i = Math.min(kIndex, M) - 1; i >= 1; i--) {
        if (S[i] < K && V[o + i] - g[i] < 1e-9 * K) {
          s = S[i];
          break;
        }
      }
      boundary[n] = s;
    }
  }

  // Greeks at the nodes of the last level (today); theta in calendar time.
  const oN = N * (M + 1);
  const oP = (N - 1) * (M + 1);
  const delta = new Float64Array(M + 1);
  const gamma = new Float64Array(M + 1);
  nodeGreeks(V, oN, M, dx, S, delta, gamma);
  const thetaNodes = new Float64Array(M + 1);
  for (let i = 0; i <= M; i++) thetaNodes[i] = -(V[oN + i] - V[oP + i]) / dt;
  const xs = Math.log(p.S);
  const out = {
    x, S, tau, V,
    price: finite(lagrangeAt(x, dx, V, xs, oN)),
    delta: finite(lagrangeAt(x, dx, delta, xs)),
    gamma: finite(lagrangeAt(x, dx, gamma, xs)),
    theta: finite(lagrangeAt(x, dx, thetaNodes, xs)),
    boundary,
    surface: display ? resample(V, x, dx, S, tau, dt, M, N, display) : null,
    stabilityRatio: theta < 0.5 ? (sigma * sigma * dt * (1 - 2 * theta)) / (dx * dx) : 0,
    positive: a >= 0 && c >= 0,
  };
  out.stable = out.stabilityRatio <= 1;
  out.ms = now() - t0;
  return out;
}

// Values, delta and gamma on a display grid {S: [...], tau: [...]}: cubic in x at each time
// level, linear in tau between levels. Arrays [tau][S], row-major; non-finite values are NaN.
function resample(V, x, dx, S, tau, dt, M, N, display) {
  const nx = display.S.length;
  const ny = display.tau.length;
  const st = stencils(x, dx, display.S.map((s) => Math.log(s)));
  const out = { S: Float64Array.from(display.S), tau: Float64Array.from(display.tau), V: new Float64Array(nx * ny), delta: new Float64Array(nx * ny), gamma: new Float64Array(nx * ny) };
  const d0 = new Float64Array(M + 1), g0 = new Float64Array(M + 1), d1 = new Float64Array(M + 1), g1 = new Float64Array(M + 1);
  let last0 = -1;
  let last1 = -1;
  for (let jy = 0; jy < ny; jy++) {
    const f = Math.min(Math.max(display.tau[jy] / dt, 0), N);
    let n0 = Math.floor(f);
    if (n0 >= N) n0 = N - 1;
    const w = f - n0;
    const n1 = n0 + 1;
    if (n0 !== last0) {
      nodeGreeks(V, n0 * (M + 1), M, dx, S, d0, g0);
      last0 = n0;
    }
    if (n1 !== last1) {
      nodeGreeks(V, n1 * (M + 1), M, dx, S, d1, g1);
      last1 = n1;
    }
    for (let ix = 0; ix < nx; ix++) {
      const s = st[ix];
      const k = jy * nx + ix;
      out.V[k] = finite((1 - w) * applyStencil(s, V, n0 * (M + 1)) + w * applyStencil(s, V, n1 * (M + 1)));
      out.delta[k] = finite((1 - w) * applyStencil(s, d0) + w * applyStencil(s, d1));
      out.gamma[k] = finite((1 - w) * applyStencil(s, g0) + w * applyStencil(s, g1));
    }
  }
  return out;
}

// Value of one level (row n of V) at spot s: the cubic interpolation used for the price.
export function pdeValueAt(res, n, s) {
  const M = res.S.length - 1;
  const dx = res.x[1] - res.x[0];
  return finite(lagrangeAt(res.x, dx, res.V, Math.log(s), n * (M + 1)));
}

// The time step that puts an explicit run at a given multiple of its stability limit, for a
// grid of M intervals (used by the section's convergence chart and by the tests).
export function explicitSteps(p, { M = 200, width = 5, display = null, ratio = 1 } = {}) {
  const { dx } = pdeGrid(p, { M, width, display });
  return Math.max(1, Math.ceil((p.sigma * p.sigma * p.T) / (ratio * dx * dx)));
}

// ---------------------------------------------------------------------------
// Barrier options (Price page 2; price-exotics-spec.md 4.2). p.barrier = {H, dir: 'down' | 'up',
// knock: 'out' | 'in', monitoring: 'continuous' | 'discrete', dates: n}; the monitoring dates are
// t_i = iT/n, i = 1..n (today excluded, expiry included), so in tau = T - t the levels
// tau_k = kT/n, k = 0..n-1.
//
// Continuous monitoring: the barrier is a grid boundary with V = 0 (x_min = ln H for a down
// barrier, x_max = ln H for an up barrier), the other boundary as on page 1. Both ln H and ln K are
// nodes: dx = |ln K - ln H| / m, with the integer m whose M is closest to the requested one.
// Discrete monitoring: page 1's domain (widened to contain H, ln K on a node); at every level that
// is a monitoring date, V = 0 on the knocked-out side (S <= H down, S >= H up); N is rounded up to
// a multiple of n so that every date is a level. After each date the Rannacher start is repeated
// (two implicit half steps), as after the payoff. With smoothing 'average', the payoff is averaged
// over each cell on the live side (the strike cell and the cell containing H), and at each date
// the node whose cell contains H keeps the live fraction of its value.
// Knock-in: the vanilla on the same nodes (extended past H for continuous monitoring) minus the
// knock-out. keep: 'all' keeps every level (surfaces, the gamma at any tau); 'last' keeps two
// (price and Greeks today only, for the long reference runs).

function barrierGrid(p, { M, width, display }) {
  const { H, dir, monitoring } = p.barrier;
  const lnH = Math.log(H);
  const lnK = Math.log(p.K);
  const dS = display && display.S && display.S.length ? display.S : [0.6 * p.K, 1.4 * p.K];
  if (monitoring === 'discrete') {
    const g = pdeGrid(p, { M, width, display: { S: [Math.min(...dS), Math.max(...dS), H] } });
    return { ...g, M };
  }
  const spread = width * p.sigma * Math.sqrt(p.T);
  let xlo = Math.log(Math.min(Math.min(...dS), p.S)) - spread;
  let xhi = Math.log(Math.max(Math.max(...dS), p.S)) + spread;
  if (dir === 'down') {
    xlo = lnH;
    xhi = Math.max(xhi, lnH + spread);
  } else {
    xhi = lnH;
    xlo = Math.min(xlo, lnH - spread);
  }
  const range = xhi - xlo;
  const L = Math.abs(lnK - lnH);
  let dx = range / M;
  let Mu = M;
  if (L > 1e-9) {
    // The m whose number of intervals is closest to M.
    const m0 = Math.max(1, Math.round(L / dx));
    let best = null;
    for (const m of [m0 - 1, m0, m0 + 1]) {
      if (m < 1) continue;
      const Mm = Math.max(4, Math.ceil(range / (L / m) - 1e-9));
      if (!best || Math.abs(Mm - M) < Math.abs(best.M - M)) best = { m, M: Mm };
    }
    dx = L / best.m;
    Mu = best.M;
  }
  const x0 = dir === 'down' ? lnH : lnH - Mu * dx;
  const x = new Float64Array(Mu + 1);
  const S = new Float64Array(Mu + 1);
  for (let i = 0; i <= Mu; i++) {
    x[i] = x0 + i * dx;
    S[i] = Math.exp(x[i]);
  }
  return { x, S, dx, M: Mu, kIndex: Math.round((lnK - x0) / dx) };
}

// The payoff averaged over the cell [xl, xr], counting only its part on the live side.
function liveCellAverage(type, K, xl, xr, lnH, dir) {
  const a = dir === 'down' ? Math.max(xl, lnH) : xl;
  const b = dir === 'up' ? Math.min(xr, lnH) : xr;
  if (b <= a) return 0;
  return (cellAverage(type, K, a, b) * (b - a)) / (xr - xl);
}

// The theta-scheme on given nodes: payoff row V0, Dirichlet values bv(tau) = [V_0, V_M], an
// optional knock(row, level) applied after the levels that are monitoring dates (which also
// restarts Rannacher). Returns the last two rows, or every row with keepAll.
function marchBarrier({ x, dx, V0, bv, sigma, r, T, N, theta, rannacher, knock, isDate, keepAll }) {
  const M = x.length - 1;
  const dt = T / N;
  const nu = r - 0.5 * sigma * sigma;
  const a = (sigma * sigma) / (2 * dx * dx) - nu / (2 * dx);
  const b = -(sigma * sigma) / (dx * dx) - r;
  const c = (sigma * sigma) / (2 * dx * dx) + nu / (2 * dx);
  const rhs = new Float64Array(M + 1);
  const cp = new Float64Array(M + 1);
  const dp = new Float64Array(M + 1);
  function step(old, out, tau0, h, th) {
    const [n0, nM] = bv(tau0 + h);
    const ex = (1 - th) * h;
    for (let i = 1; i < M; i++) rhs[i] = old[i] + ex * (a * old[i - 1] + b * old[i] + c * old[i + 1]);
    rhs[1] += th * h * a * n0;
    rhs[M - 1] += th * h * c * nM;
    out[0] = n0;
    out[M] = nM;
    if (th === 0) {
      for (let i = 1; i < M; i++) out[i] = rhs[i];
      return;
    }
    const lo = -th * h * a;
    const di = 1 - th * h * b;
    const up = -th * h * c;
    cp[1] = up / di;
    dp[1] = rhs[1] / di;
    for (let i = 2; i < M; i++) {
      const m = di - lo * cp[i - 1];
      cp[i] = up / m;
      dp[i] = (rhs[i] - lo * dp[i - 1]) / m;
    }
    out[M - 1] = dp[M - 1];
    for (let i = M - 2; i >= 1; i--) out[i] = dp[i] - cp[i] * out[i + 1];
  }
  const R = theta === 0.5 ? Math.max(0, Math.floor(rannacher)) : 0;
  const all = keepAll ? new Float64Array((N + 1) * (M + 1)) : null;
  let cur = Float64Array.from(V0);
  let nxt = new Float64Array(M + 1);
  const half = new Float64Array(M + 1);
  let prev = null;
  if (all) all.set(cur, 0);
  let left = R;
  for (let n = 0; n < N; n++) {
    const tau0 = n * dt;
    if (left > 0) {
      step(cur, half, tau0, dt / 2, 1);
      step(half, nxt, tau0 + dt / 2, dt / 2, 1);
      left--;
    } else {
      step(cur, nxt, tau0, dt, theta);
    }
    if (isDate && isDate(n + 1)) {
      knock(nxt);
      left = R;
    }
    if (n === N - 1) prev = Float64Array.from(cur);
    [cur, nxt] = [nxt, cur];
    if (all) all.set(cur, (n + 1) * (M + 1));
  }
  return { last: cur, prev, all, dt };
}

export function solveBarrierPDE(p, {
  M: M0 = 200, N: N0 = 100, theta = 0.5, rannacher = 2, width = 5,
  smoothing = 'average', display = null, keep = 'all',
} = {}) {
  const t0 = now();
  const { K, T, sigma, r, type } = p;
  const { H, dir, knock = 'out', monitoring = 'continuous' } = p.barrier;
  const discrete = monitoring === 'discrete';
  const nDates = discrete ? Math.max(1, Math.round(p.barrier.dates)) : 0;
  const M1 = Math.max(4, Math.round(M0));
  let N = Math.max(1, Math.round(N0));
  if (discrete) N = nDates * Math.ceil(N / nDates);
  const lnH = Math.log(H);
  const keepAll = keep === 'all';
  const grid = barrierGrid(p, { M: M1, width, display });
  const { x, S, dx } = grid;
  const M = grid.M;
  const knockedX = (xv) => (dir === 'down' ? xv <= lnH + 1e-12 : xv >= lnH - 1e-12);

  // The knock-out.
  const V0 = new Float64Array(M + 1);
  for (let i = 1; i < M; i++) {
    V0[i] = smoothing === 'average'
      ? liveCellAverage(type, K, x[i] - dx / 2, x[i] + dx / 2, lnH, dir)
      : (knockedX(x[i]) ? 0 : payoff(type, S[i], K));
  }
  const bvOut = (tau) => {
    const df = Math.exp(-r * tau);
    const lo = dir === 'down' ? 0 : (type === 'call' ? 0 : K * df - S[0]);
    const hi = dir === 'up' ? 0 : (type === 'call' ? S[M] - K * df : 0);
    return [lo, hi];
  };
  [V0[0], V0[M]] = bvOut(0);
  const frac = new Float64Array(M + 1); // live fraction of each node's cell (discrete dates)
  for (let i = 0; i <= M; i++) {
    const f = dir === 'down' ? (x[i] + dx / 2 - lnH) / dx : (lnH - (x[i] - dx / 2)) / dx;
    frac[i] = smoothing === 'average' ? Math.min(1, Math.max(0, f)) : (knockedX(x[i]) ? 0 : 1);
  }
  const perDate = discrete ? N / nDates : 0;
  const out = marchBarrier({
    x, dx, V0, bv: bvOut, sigma, r, T, N, theta, rannacher, keepAll,
    isDate: discrete ? (level) => level % perDate === 0 && level < N : null,
    knock: (row) => {
      for (let i = 0; i <= M; i++) row[i] *= frac[i];
    },
  });
  const dt = out.dt;

  // Price and Greeks today, at the nodes then at S.
  const delta = new Float64Array(M + 1);
  const gamma = new Float64Array(M + 1);
  nodeGreeks(out.last, 0, M, dx, S, delta, gamma);
  const xs = Math.log(p.S);
  const dead = !discrete && knockedX(xs);
  const at = (row) => (dead ? 0 : finite(lagrangeAt(x, dx, row, xs)));
  let price = at(out.last);
  let dl = at(delta);
  let gm = at(gamma);
  let th = dead ? 0 : -(at(out.last) - at(out.prev)) / dt;

  if (knock === 'in') {
    // The vanilla on the same nodes, extended past H for continuous monitoring.
    let xv = x;
    let off = 0;
    if (!discrete) {
      const spread = width * sigma * Math.sqrt(T);
      const far = dir === 'down' ? Math.min(p.S, 0.6 * K) : Math.max(p.S, 1.4 * K);
      const ext = Math.max(4, Math.ceil(spread / dx) + Math.ceil(Math.abs(Math.log(far) - lnH) / dx));
      xv = new Float64Array(M + 1 + ext);
      off = dir === 'down' ? ext : 0;
      for (let i = 0; i < xv.length; i++) xv[i] = x[0] + (i - off) * dx;
    }
    const Mv = xv.length - 1;
    const Sv = Float64Array.from(xv, Math.exp);
    const W0 = new Float64Array(Mv + 1);
    for (let i = 1; i < Mv; i++) W0[i] = smoothing === 'average' ? cellAverage(type, K, xv[i] - dx / 2, xv[i] + dx / 2) : payoff(type, Sv[i], K);
    const bvVan = (tau) => boundaryValues(p, false, Sv[0], Sv[Mv], tau);
    [W0[0], W0[Mv]] = bvVan(0);
    const van = marchBarrier({ x: xv, dx, V0: W0, bv: bvVan, sigma, r, T, N, theta, rannacher, keepAll: false });
    const dv = new Float64Array(Mv + 1);
    const gv = new Float64Array(Mv + 1);
    nodeGreeks(van.last, 0, Mv, dx, Sv, dv, gv);
    const atv = (row) => finite(lagrangeAt(xv, dx, row, xs));
    price = atv(van.last) - price;
    dl = atv(dv) - dl;
    gm = atv(gv) - gm;
    th = -(atv(van.last) - atv(van.prev)) / dt - th;
  }

  let surface = null;
  if (keepAll && display && knock === 'out') {
    const tau = new Float64Array(N + 1);
    for (let n = 0; n <= N; n++) tau[n] = n * dt;
    surface = resample(out.all, x, dx, S, tau, dt, M, N, display);
    const nx = display.S.length;
    display.S.forEach((s, ix) => {
      if (!knockedX(Math.log(s)) && s >= S[0] * (1 - 1e-12) && s <= S[M] * (1 + 1e-12)) return;
      for (let jy = 0; jy < display.tau.length; jy++) {
        const k = jy * nx + ix;
        surface.V[k] = NaN;
        surface.delta[k] = NaN;
        surface.gamma[k] = NaN;
      }
    });
  }
  return {
    x, S, V: out.all, price, delta: dl, gamma: gm, theta: th,
    nodeGamma: knock === 'out' ? gamma : null,
    surface, mUsed: M, nUsed: N, dt, kIndex: grid.kIndex,
    ms: now() - t0,
  };
}
