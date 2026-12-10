// Monte Carlo (Price page, sections 04, 06, 07 and the Heston check of 08). Pure: no DOM,
// deterministic (fixed seeds, reproducible to the last digit), testable in Node.
// Specification: price-spec.md 5.3.
//
// Normals: mulberry32 and the Marsaglia polar method of mc.js, drawn in one stream per seed
// (the same numbers as normals(n, 1, seed) of mc.js, without its cache, so the page can try
// many sizes and seeds without keeping every block). Uniforms (QE) from mulberry32(seed + 1000).
// N always counts payoff evaluations: with antithetic variates N/2 normals are drawn and
// paired (Z, -Z), and the standard error is computed on the N/2 pair averages.
// Every estimator returns {price, se, ci: [lo, hi] (+-1.96 se), variancePerPayoff (se^2 N), ms}.

import { mulberry32, polar } from './mc.js';
import { barrierPrice, normCdf, price as bsPrice } from './bs.js';

const now = () => (globalThis.performance ? globalThis.performance.now() : Date.now());

export function drawNormals(n, seed = 7) {
  const next = polar(mulberry32(seed));
  const Z = new Float64Array(n);
  for (let k = 0; k < n; k++) Z[k] = next();
  return Z;
}

// Payoffs at expiry: call, put, straddle (call + put), digital call (pays 1).
function payoffFn(kind, K) {
  if (kind === 'call') return (s) => (s > K ? s - K : 0);
  if (kind === 'put') return (s) => (s < K ? K - s : 0);
  if (kind === 'straddle') return (s) => Math.abs(s - K);
  if (kind === 'digital') return (s) => (s > K ? 1 : 0);
  throw new Error(`unknown payoff ${kind}`);
}

// Running sums of a sample X (and a control Y): mean and standard error, with or without the
// control variate (beta from the same sample, se from the sample deviation of X - beta Y).
function accumulator() {
  let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  return {
    add(x, y = 0) {
      n++;
      sx += x;
      sy += y;
      sxx += x * x;
      syy += y * y;
      sxy += x * y;
    },
    result(control = false, mean = 0) {
      const mx = sx / n;
      if (n < 2) return { price: mx, se: NaN, n };
      const vx = (sxx - n * mx * mx) / (n - 1);
      if (!control) return { price: mx, se: Math.sqrt(Math.max(vx, 0) / n), n };
      const my = sy / n;
      const vy = (syy - n * my * my) / (n - 1);
      const cxy = (sxy - n * mx * my) / (n - 1);
      const beta = vy > 0 ? cxy / vy : 0;
      const v = vx - 2 * beta * cxy + beta * beta * vy;
      return { price: mx - beta * (my - mean), se: Math.sqrt(Math.max(v, 0) / n), n, beta };
    },
    get n() {
      return n;
    },
  };
}

const withCI = (price, se, N, t0) => ({ price, se, ci: [price - 1.96 * se, price + 1.96 * se], variancePerPayoff: se * se * N, N, ms: now() - t0 });

// European option by exact simulation of S_T.
export function mcEuropean(p, { N = 100000, seed = 7, antithetic = false, control = null, payoff = p.type } = {}) {
  const t0 = now();
  const { S, K, T, sigma, r } = p;
  const f = payoffFn(payoff, K);
  const n = antithetic ? Math.max(1, Math.floor(N / 2)) : N;
  const Z = drawNormals(n, seed);
  const drift = (r - 0.5 * sigma * sigma) * T;
  const vol = sigma * Math.sqrt(T);
  const df = Math.exp(-r * T);
  const acc = accumulator();
  for (let k = 0; k < n; k++) {
    const st = S * Math.exp(drift + vol * Z[k]);
    if (antithetic) {
      const sa = S * Math.exp(drift - vol * Z[k]);
      acc.add((df * (f(st) + f(sa))) / 2, (df * (st + sa)) / 2);
    } else {
      acc.add(df * f(st), df * st);
    }
  }
  const { price, se } = acc.result(control === 'stock', S);
  return withCI(price, se, antithetic ? 2 * n : n, t0);
}

// One run of Nmax payoffs: the running estimate and its standard error at N = 2^k,
// k = 7 .. log2(Nmax).
export function mcConvergence(p, { Nmax = 1 << 20, seed = 7, antithetic = false, control = null, payoff = p.type } = {}) {
  const t0 = now();
  const { S, K, T, sigma, r } = p;
  const f = payoffFn(payoff, K);
  const n = antithetic ? Math.floor(Nmax / 2) : Nmax;
  const Z = drawNormals(n, seed);
  const drift = (r - 0.5 * sigma * sigma) * T;
  const vol = sigma * Math.sqrt(T);
  const df = Math.exp(-r * T);
  const acc = accumulator();
  const out = { N: [], price: [], se: [] };
  let next = 1 << 7;
  for (let k = 0; k < n; k++) {
    const st = S * Math.exp(drift + vol * Z[k]);
    if (antithetic) {
      const sa = S * Math.exp(drift - vol * Z[k]);
      acc.add((df * (f(st) + f(sa))) / 2, (df * (st + sa)) / 2);
    } else {
      acc.add(df * f(st), df * st);
    }
    const payoffs = antithetic ? 2 * (k + 1) : k + 1;
    if (payoffs === next) {
      const { price, se } = acc.result(control === 'stock', S);
      out.N.push(payoffs);
      out.price.push(price);
      out.se.push(se);
      next *= 2;
    }
  }
  out.ms = now() - t0;
  return out;
}

// Price and standard error on a display grid {S, tau}, with the same N normals for every cell
// (common random numbers): S_T = S_i exp((r - sigma^2/2) tau_j + sigma sqrt(tau_j) Z_k).
const KIND = { call: 0, put: 1, straddle: 2, digital: 3 };

// Sums of the discounted payoff X (and of the control Y = discounted S_T) over the k-loop of one
// surface cell, written out (no closures) because it runs N times per cell.
function cellSums(S, K, kind, E, Ea, n, df, sums) {
  let sx = 0, sxx = 0, sy = 0, syy = 0, sxy = 0;
  for (let k = 0; k < n; k++) {
    const st = S * E[k];
    let x;
    switch (kind) {
      case 0: x = st > K ? st - K : 0; break;
      case 1: x = st < K ? K - st : 0; break;
      case 2: x = st > K ? st - K : K - st; break;
      default: x = st > K ? 1 : 0;
    }
    let y = st;
    if (Ea) {
      const sa = S * Ea[k];
      let xa;
      switch (kind) {
        case 0: xa = sa > K ? sa - K : 0; break;
        case 1: xa = sa < K ? K - sa : 0; break;
        case 2: xa = sa > K ? sa - K : K - sa; break;
        default: xa = sa > K ? 1 : 0;
      }
      x = (x + xa) / 2;
      y = (st + sa) / 2;
    }
    x *= df;
    y *= df;
    sx += x;
    sxx += x * x;
    sy += y;
    syy += y * y;
    sxy += x * y;
  }
  sums[0] = sx; sums[1] = sxx; sums[2] = sy; sums[3] = syy; sums[4] = sxy;
}

function fromSums([sx, sxx, sy, syy, sxy], n, control, mean) {
  const mx = sx / n;
  const vx = (sxx - n * mx * mx) / (n - 1);
  if (!control) return { price: mx, se: Math.sqrt(Math.max(vx, 0) / n) };
  const my = sy / n;
  const vy = (syy - n * my * my) / (n - 1);
  const cxy = (sxy - n * mx * my) / (n - 1);
  const beta = vy > 0 ? cxy / vy : 0;
  const v = vx - 2 * beta * cxy + beta * beta * vy;
  return { price: mx - beta * (my - mean), se: Math.sqrt(Math.max(v, 0) / n) };
}

export function mcSurface(p, { N = 20000, seed = 7, display, antithetic = false, control = null, payoff = p.type } = {}) {
  const t0 = now();
  const { K, sigma, r } = p;
  const kind = KIND[payoff];
  const n = antithetic ? Math.max(1, Math.floor(N / 2)) : N;
  const Z = drawNormals(n, seed);
  const nx = display.S.length;
  const ny = display.tau.length;
  const V = new Float64Array(nx * ny);
  const SE = new Float64Array(nx * ny);
  const E = new Float64Array(n);
  const Ea = antithetic ? new Float64Array(n) : null;
  for (let jy = 0; jy < ny; jy++) {
    const tau = display.tau[jy];
    const drift = (r - 0.5 * sigma * sigma) * tau;
    const vol = sigma * Math.sqrt(tau);
    const df = Math.exp(-r * tau);
    for (let k = 0; k < n; k++) {
      E[k] = Math.exp(drift + vol * Z[k]);
      if (Ea) Ea[k] = Math.exp(drift - vol * Z[k]);
    }
    const sums = new Float64Array(5);
    for (let ix = 0; ix < nx; ix++) {
      const S = display.S[ix];
      cellSums(S, K, kind, E, Ea, n, df, sums);
      const { price, se } = fromSums(sums, n, control === 'stock', S);
      V[jy * nx + ix] = price;
      SE[jy * nx + ix] = se;
    }
  }
  return { S: Float64Array.from(display.S), tau: Float64Array.from(display.tau), V, se: SE, ms: now() - t0 };
}

// ---------------------------------------------------------------------------
// Longstaff-Schwartz for the American put (any payoff type works the same way).

const BASES = {
  poly2: (x) => [1, x, x * x],
  poly3: (x) => [1, x, x * x, x * x * x],
  laguerre3: (x) => {
    const w = Math.exp(-x / 2);
    return [w, w * (1 - x), w * (1 - 2 * x + (x * x) / 2)];
  },
};

// Gaussian elimination with partial pivoting on a small dense system A c = y (A is n x n,
// row-major). Returns null if singular.
function solveDense(A, y, n) {
  const M = A.slice();
  const b = y.slice();
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(M[row * n + col]) > Math.abs(M[piv * n + col])) piv = row;
    if (Math.abs(M[piv * n + col]) < 1e-300) return null;
    if (piv !== col) {
      for (let k = 0; k < n; k++) [M[col * n + k], M[piv * n + k]] = [M[piv * n + k], M[col * n + k]];
      [b[col], b[piv]] = [b[piv], b[col]];
    }
    for (let row = col + 1; row < n; row++) {
      const m = M[row * n + col] / M[col * n + col];
      if (m === 0) continue;
      for (let k = col; k < n; k++) M[row * n + k] -= m * M[col * n + k];
      b[row] -= m * b[col];
    }
  }
  const c = new Array(n).fill(0);
  for (let row = n - 1; row >= 0; row--) {
    let s = b[row];
    for (let k = row + 1; k < n; k++) s -= M[row * n + k] * c[k];
    c[row] = s / M[row * n + row];
  }
  return c;
}

// Spot paths on the dates t_m = m T / D (m = 1..D), exact simulation, path-major.
function datePaths(p, paths, D, seed) {
  const { S, T, sigma, r } = p;
  const dt = T / D;
  const mu = (r - 0.5 * sigma * sigma) * dt;
  const sd = sigma * Math.sqrt(dt);
  const Z = drawNormals(paths * D, seed);
  const out = new Float64Array(paths * D);
  for (let q = 0; q < paths; q++) {
    let x = Math.log(S);
    for (let m = 0; m < D; m++) {
      x += mu + sd * Z[q * D + m];
      out[q * D + m] = Math.exp(x);
    }
  }
  return out;
}

export function lsm(p, { paths = 50000, dates = 50, basis = 'poly2', seed = 7, scatterDate = null } = {}) {
  const t0 = now();
  const { S, K, T, r } = p;
  const D = Math.max(2, Math.round(dates));
  const dt = T / D;
  const phi = BASES[basis];
  const nb = phi(1).length;
  const intrinsic = p.type === 'call' ? (s) => Math.max(s - K, 0) : (s) => Math.max(K - s, 0);

  // Set A: regression coefficients at every date, backward from maturity.
  const A = datePaths(p, paths, D, seed);
  const cf = new Float64Array(paths);
  const cfDate = new Int32Array(paths);
  for (let q = 0; q < paths; q++) {
    cf[q] = intrinsic(A[q * D + D - 1]);
    cfDate[q] = D - 1;
  }
  const coefs = new Array(D).fill(null);
  // scatterDate: one date (up to 4000 points) or 'all' (every date, up to 600 points each, so
  // the page can move along the dates without running the regression again).
  const all = scatterDate === 'all';
  let scatter = all ? [] : null;
  for (let m = D - 2; m >= 0; m--) {
    const AtA = new Array(nb * nb).fill(0);
    const Aty = new Array(nb).fill(0);
    let count = 0;
    for (let q = 0; q < paths; q++) {
      const s = A[q * D + m];
      if (intrinsic(s) <= 0) continue;
      const y = cf[q] * Math.exp(-r * (cfDate[q] - m) * dt);
      const f = phi(s / K);
      for (let i = 0; i < nb; i++) {
        Aty[i] += f[i] * y;
        for (let j = 0; j < nb; j++) AtA[i * nb + j] += f[i] * f[j];
      }
      count++;
    }
    const c = count > nb ? solveDense(AtA, Aty, nb) : null;
    coefs[m] = c;
    if (all || (scatterDate !== null && m === scatterDate - 1)) {
      const pts = { S: [], cf: [] };
      const cap = all ? 600 : 4000;
      for (let q = 0; q < paths && pts.S.length < cap; q++) {
        const s = A[q * D + m];
        if (intrinsic(s) <= 0) continue;
        pts.S.push(s);
        pts.cf.push(cf[q] * Math.exp(-r * (cfDate[q] - m) * dt));
      }
      const lo = Math.min(...pts.S, K);
      const hi = p.type === 'call' ? Math.max(...pts.S, K) : K;
      const grid = Array.from({ length: 101 }, (_, i) => lo + ((hi - lo) * i) / 100);
      const sc = {
        date: m + 1,
        t: (m + 1) * dt,
        S: pts.S,
        cf: pts.cf,
        curve: { S: grid, V: grid.map((s) => (c ? phi(s / K).reduce((a, v, i) => a + v * c[i], 0) : NaN)) },
        intrinsic: { S: grid, V: grid.map(intrinsic) },
      };
      if (all) scatter[m + 1] = sc;
      else scatter = sc;
    }
    if (!c) continue;
    for (let q = 0; q < paths; q++) {
      const s = A[q * D + m];
      const g = intrinsic(s);
      if (g <= 0) continue;
      const f = phi(s / K);
      let cont = 0;
      for (let i = 0; i < nb; i++) cont += f[i] * c[i];
      if (g > cont) {
        cf[q] = g;
        cfDate[q] = m;
      }
    }
  }

  // Set B: price with the coefficients fixed.
  const B = datePaths(p, paths, D, seed + 1);
  const acc = accumulator();
  for (let q = 0; q < paths; q++) {
    let value = 0;
    let done = false;
    for (let m = 0; m < D - 1 && !done; m++) {
      const c = coefs[m];
      if (!c) continue;
      const s = B[q * D + m];
      const g = intrinsic(s);
      if (g <= 0) continue;
      const f = phi(s / K);
      let cont = 0;
      for (let i = 0; i < nb; i++) cont += f[i] * c[i];
      if (g > cont) {
        value = g * Math.exp(-r * (m + 1) * dt);
        done = true;
      }
    }
    if (!done) value = intrinsic(B[q * D + D - 1]) * Math.exp(-r * T);
    acc.add(value);
  }
  const { price: mean, se } = acc.result();

  // Estimated exercise boundary per date: the highest spot below K where the intrinsic value
  // beats the fitted continuation (put; for a call, the lowest spot above K).
  const t = new Float64Array(D);
  const boundary = new Float64Array(D).fill(NaN);
  const G = 600;
  for (let m = 0; m < D; m++) {
    t[m] = (m + 1) * dt;
    if (m === D - 1) {
      boundary[m] = K;
      continue;
    }
    const c = coefs[m];
    if (!c) continue;
    for (let i = 1; i <= G; i++) {
      const s = p.type === 'call' ? K * (1 + (2 * i) / G) : K * (1 - (0.7 * i) / G);
      const g = intrinsic(s);
      const cont = phi(s / K).reduce((a, v, j) => a + v * c[j], 0);
      if (g > cont) {
        boundary[m] = s;
        break;
      }
    }
  }
  const price = Math.max(intrinsic(S), mean);
  return { ...withCI(price, se, paths, t0), boundary: { t, S: boundary }, scatter, coefs };
}

// ---------------------------------------------------------------------------
// Greeks by simulation.

function meanSe(sum, sum2, n) {
  const m = sum / n;
  const v = n > 1 ? (sum2 - n * m * m) / (n - 1) : NaN;
  return { value: m, se: Math.sqrt(Math.max(v, 0) / n) };
}
const NONE = { value: NaN, se: NaN };

// One Greek estimate set ({delta, gamma, vega}, each {value, se}) by method:
// 'fd-crn' (central differences on the same normals), 'fd-indep' (independent normals for
// the three prices, seeds seed, seed + 1, seed + 2), 'pathwise' (no gamma; the pathwise
// digital delta is exactly 0), 'lr' (likelihood ratio).
export function mcGreeks(p, { N = 100000, seed = 7, method = 'fd-crn', h = 0.5, payoff = p.type } = {}) {
  const t0 = now();
  const { S, K, T, sigma, r } = p;
  const f = payoffFn(payoff, K);
  const drift = (r - 0.5 * sigma * sigma) * T;
  const vol = sigma * Math.sqrt(T);
  const sqT = Math.sqrt(T);
  const df = Math.exp(-r * T);
  const out = { delta: NONE, gamma: NONE, vega: NONE };
  if (method === 'fd-indep') {
    const at = (s, sd) => mcEuropean({ ...p, S: s }, { N, seed: sd, payoff });
    const up = at(S + h, seed);
    const mid = at(S, seed + 1);
    const dn = at(S - h, seed + 2);
    out.delta = { value: (up.price - dn.price) / (2 * h), se: Math.sqrt(up.se ** 2 + dn.se ** 2) / (2 * h) };
    out.gamma = { value: (up.price - 2 * mid.price + dn.price) / (h * h), se: Math.sqrt(up.se ** 2 + 4 * mid.se ** 2 + dn.se ** 2) / (h * h) };
    out.ms = now() - t0;
    return out;
  }
  const Z = drawNormals(N, seed);
  let d1 = 0, d2 = 0, g1 = 0, g2 = 0, v1 = 0, v2 = 0;
  for (let k = 0; k < N; k++) {
    const z = Z[k];
    const E = Math.exp(drift + vol * z);
    let dk = 0, gk = 0, vk = 0;
    if (method === 'fd-crn') {
      const fu = f((S + h) * E);
      const fm = f(S * E);
      const fd = f((S - h) * E);
      dk = (df * (fu - fd)) / (2 * h);
      gk = (df * (fu - 2 * fm + fd)) / (h * h);
    } else if (method === 'pathwise') {
      const st = S * E;
      let fp = 0;
      if (payoff === 'call') fp = st > K ? 1 : 0;
      else if (payoff === 'put') fp = st < K ? -1 : 0;
      else if (payoff === 'straddle') fp = st > K ? 1 : -1;
      // digital: f' = 0 almost everywhere, so the pathwise delta is exactly 0.
      dk = (df * fp * st) / S;
      vk = df * fp * st * (sqT * z - sigma * T);
    } else if (method === 'lr') {
      const fv = df * f(S * E);
      dk = (fv * z) / (S * sigma * sqT);
      gk = (fv * (z * z - 1 - z * sigma * sqT)) / (S * S * sigma * sigma * T);
      vk = fv * ((z * z - 1) / sigma - z * sqT);
    } else {
      throw new Error(`unknown method ${method}`);
    }
    d1 += dk;
    d2 += dk * dk;
    g1 += gk;
    g2 += gk * gk;
    v1 += vk;
    v2 += vk * vk;
  }
  out.delta = meanSe(d1, d2, N);
  if (method !== 'pathwise') out.gamma = meanSe(g1, g2, N);
  if (method !== 'fd-crn') out.vega = meanSe(v1, v2, N);
  out.ms = now() - t0;
  return out;
}

// Delta and gamma by central differences against h, with common and independent normals.
export function mcGreeksSweep(p, { N = 100000, seed = 7, hs = [0.01, 0.03, 0.1, 0.3, 1, 3, 10], payoff = p.type } = {}) {
  const t0 = now();
  const crn = hs.map((h) => mcGreeks(p, { N, seed, method: 'fd-crn', h, payoff }));
  const indep = hs.map((h) => mcGreeks(p, { N, seed, method: 'fd-indep', h, payoff }));
  return { h: hs, crn, indep, ms: now() - t0 };
}

// Running pathwise and likelihood-ratio deltas (with standard errors) at N = 2^k from one run.
export function mcDeltaConvergence(p, { Nmax = 1 << 18, seed = 7, payoff = 'digital' } = {}) {
  const t0 = now();
  const { S, K, T, sigma, r } = p;
  const f = payoffFn(payoff, K);
  const drift = (r - 0.5 * sigma * sigma) * T;
  const vol = sigma * Math.sqrt(T);
  const sqT = Math.sqrt(T);
  const df = Math.exp(-r * T);
  const Z = drawNormals(Nmax, seed);
  const out = { N: [], pathwise: [], lr: [] };
  let p1 = 0, p2 = 0, l1 = 0, l2 = 0;
  let next = 1 << 7;
  for (let k = 0; k < Nmax; k++) {
    const z = Z[k];
    const st = S * Math.exp(drift + vol * z);
    let fp = 0;
    if (payoff === 'call') fp = st > K ? 1 : 0;
    else if (payoff === 'put') fp = st < K ? -1 : 0;
    const pk = (df * fp * st) / S;
    const lk = (df * f(st) * z) / (S * sigma * sqT);
    p1 += pk;
    p2 += pk * pk;
    l1 += lk;
    l2 += lk * lk;
    if (k + 1 === next) {
      out.N.push(k + 1);
      out.pathwise.push(meanSe(p1, p2, k + 1));
      out.lr.push(meanSe(l1, l2, k + 1));
      next *= 2;
    }
  }
  out.ms = now() - t0;
  return out;
}

// ---------------------------------------------------------------------------
// Heston paths, European call or put: Andersen's QE scheme (2008; psi_c = 1.5, gamma1 =
// gamma2 = 1/2) or Euler with full truncation. heston = {v0, kappa, theta, xi, rho}. Z_v and
// Z_s (independent) alternate in one normal stream from seed; the uniforms of QE come from
// mulberry32(seed + 1000).
export function mcHeston(p, heston, { N = 200000, steps = 50, scheme = 'qe', seed = 7 } = {}) {
  const t0 = now();
  const { S, K, T, r } = p;
  const { v0, kappa, theta, xi, rho } = heston;
  const n = Math.max(1, Math.round(steps));
  const dt = T / n;
  const normal = polar(mulberry32(seed));
  const unif = mulberry32(seed + 1000);
  const ek = Math.exp(-kappa * dt);
  const PSI_C = 1.5;
  const g1 = 0.5;
  const g2 = 0.5;
  const K0 = (-rho * kappa * theta * dt) / xi;
  const K1 = g1 * dt * ((kappa * rho) / xi - 0.5) - rho / xi;
  const K2 = g2 * dt * ((kappa * rho) / xi - 0.5) + rho / xi;
  const K3 = g1 * dt * (1 - rho * rho);
  const K4 = g2 * dt * (1 - rho * rho);
  const s2a = (xi * xi * ek * (1 - ek)) / kappa;
  const s2b = (theta * xi * xi * (1 - ek) ** 2) / (2 * kappa);
  const sq = Math.sqrt(1 - rho * rho);
  const df = Math.exp(-r * T);
  const isCall = p.type !== 'put';
  const acc = accumulator();
  for (let q = 0; q < N; q++) {
    let v = v0;
    let x = Math.log(S);
    for (let i = 0; i < n; i++) {
      const zv = normal();
      const zs = normal();
      if (scheme === 'qe') {
        const m = theta + (v - theta) * ek;
        const s2 = v * s2a + s2b;
        const psi = s2 / (m * m);
        let vn;
        if (psi <= PSI_C) {
          const t = 2 / psi;
          const b2 = t - 1 + Math.sqrt(t) * Math.sqrt(t - 1);
          const a = m / (1 + b2);
          const bz = Math.sqrt(b2) + zv;
          vn = a * bz * bz;
        } else {
          const pp = (psi - 1) / (psi + 1);
          const beta = (1 - pp) / m;
          const u = unif();
          vn = u <= pp ? 0 : Math.log((1 - pp) / (1 - u)) / beta;
        }
        x += r * dt + K0 + K1 * v + K2 * vn + Math.sqrt(Math.max(K3 * v + K4 * vn, 0)) * zs;
        v = vn;
      } else {
        const vp = v > 0 ? v : 0;
        const sv = Math.sqrt(vp * dt);
        x += (r - 0.5 * vp) * dt + sv * (rho * zv + sq * zs);
        v = v + kappa * (theta - vp) * dt + xi * sv * zv;
      }
    }
    const st = Math.exp(x);
    acc.add(df * (isCall ? Math.max(st - K, 0) : Math.max(K - st, 0)));
  }
  const { price, se } = acc.result();
  return withCI(price, se, N, t0);
}

// Paths under the real-world drift mu and under r from the same normals (section 04).
export function pathsPQ(p, { mu = 0.1, count = 20, steps = 100, seed = 7 } = {}) {
  const { S, T, sigma, r } = p;
  const dt = T / steps;
  const Z = drawNormals(count * steps, seed);
  const t = Array.from({ length: steps + 1 }, (_, i) => i * dt);
  const walk = (drift) => Array.from({ length: count }, (_, c) => {
    const path = new Float64Array(steps + 1);
    let x = Math.log(S);
    path[0] = S;
    for (let i = 0; i < steps; i++) {
      x += (drift - 0.5 * sigma * sigma) * dt + sigma * Math.sqrt(dt) * Z[c * steps + i];
      path[i + 1] = Math.exp(x);
    }
    return path;
  });
  return { t, P: walk(mu), Q: walk(r) };
}

// ---------------------------------------------------------------------------
// Barrier options (Price page 2; price-exotics-spec.md 4.4). p.barrier = {H, dir: 'down' | 'up',
// knock: 'out' | 'in', monitoring: 'continuous' | 'discrete', dates: n}. Paths are simulated
// exactly on `steps` equally spaced dates (default: the n monitoring dates if discrete, daily if
// continuous). Plain: knocked out if a simulated date is on the knocked-out side (the
// discrete-monitoring price when steps = n; biased upward for a continuous knock-out). Bridge
// (continuous only): the payoff is multiplied by the probability that the Brownian bridge does
// not cross H between two dates on the live side, q_i = 1 - exp(-2 ln(S_i/H) ln(S_{i+1}/H) /
// (sigma^2 dt)), and by 0 if a date is on the knocked-out side. Knock-in: payoff minus the
// knock-out on the same path. Every normal is drawn on every path (common random numbers across
// barriers and spots).

// The stream of polar(mulberry32(seed)) (the same numbers, in the same order), written out in
// one function for the long path loops of page 2: fill(Z, n) writes the next n normals into Z.
// About twice as fast as calling the generator once per normal.
export function normalStream(seed = 7) {
  let a = seed >>> 0;
  let spare = 0;
  let has = false;
  return function fill(Z, n = Z.length) {
    let i = 0;
    if (has && n > 0) {
      Z[i++] = spare;
      has = false;
    }
    while (i < n) {
      let x, y, s;
      do {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        x = (2 * ((t ^ (t >>> 14)) >>> 0)) / 4294967296 - 1;
        a = (a + 0x6d2b79f5) >>> 0;
        t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        y = (2 * ((t ^ (t >>> 14)) >>> 0)) / 4294967296 - 1;
        s = x * x + y * y;
      } while (s >= 1 || s === 0);
      const m = Math.sqrt((-2 * Math.log(s)) / s);
      Z[i++] = x * m;
      if (i < n) Z[i++] = y * m;
      else {
        spare = y * m;
        has = true;
      }
    }
  };
}

// Paths are followed in the signed distance to the barrier, d = +-(ln S - ln H), positive on the
// live side. The crossing factor exp(-k2 d_i d_{i+1}) is skipped below 1e-16 (k2 d d > 37).
const SKIP = 37;

// control 'vanilla': the vanilla payoff on the same path as control variate (its mean is the
// Black-Scholes price), for the page's charts; the knock-out differs from the vanilla only on
// the paths that touch H, so the variance falls a lot.
const vanillaMean = (p) => bsPrice(p.type, p.S, p.K, p.T, p.sigma, p.r);

export function mcBarrier(p, { N = 100000, seed = 7, steps = null, bridge = false, control = 'none' } = {}) {
  const t0 = now();
  const { S, K, T, sigma, r } = p;
  const b = p.barrier;
  const discrete = b.monitoring === 'discrete';
  const n = Math.max(1, Math.round(steps ?? (discrete ? b.dates : T * 365)));
  const dt = T / n;
  const sg = b.dir === 'down' ? 1 : -1;
  const drift = sg * (r - 0.5 * sigma * sigma) * dt;
  const vol = sg * sigma * Math.sqrt(dt);
  const df = Math.exp(-r * T);
  const f = payoffFn(p.type, K);
  const lnH = Math.log(b.H);
  const useBridge = bridge && !discrete;
  const k2 = 2 / (sigma * sigma * dt);
  const d0 = sg * (Math.log(S) - lnH);
  const fill = normalStream(seed);
  const Z = new Float64Array(n);
  const acc = accumulator();
  for (let k = 0; k < N; k++) {
    fill(Z);
    let x = d0;
    let alive = d0 > 0;
    let w = 1;
    for (let i = 0; i < n; i++) {
      const xn = x + drift + vol * Z[i];
      if (alive) {
        if (xn <= 0) alive = false;
        else if (useBridge) {
          const e = k2 * x * xn;
          if (e < SKIP) w *= 1 - Math.exp(-e);
        }
      }
      x = xn;
    }
    const pay = f(Math.exp(lnH + sg * x));
    const out = alive ? w * pay : 0;
    acc.add(df * (b.knock === 'in' ? pay - out : out), df * pay);
  }
  const useControl = control === 'vanilla';
  const { price, se } = acc.result(useControl, useControl ? vanillaMean(p) : 0);
  return { ...withCI(price, se, N, t0), steps: n };
}

// The Monte Carlo bias against the number of steps (continuous knock-out): one set of N paths on
// the finest grid, read at every coarser number of steps (each must divide the finest), plain and
// with the bridge (control 'vanilla' as in mcBarrier). Returns {steps, plain: [{price, se, ci}],
// bridge: [...]}.
export function mcBarrierBias(p, { N = 100000, seed = 7, steps = [5, 10, 20, 50, 100, 250, 500], control = 'none' } = {}) {
  const t0 = now();
  const { S, K, T, sigma, r } = p;
  const nF = Math.max(...steps);
  const dtF = T / nF;
  const sg = p.barrier.dir === 'down' ? 1 : -1;
  const drift = sg * (r - 0.5 * sigma * sigma) * dtF;
  const vol = sg * sigma * Math.sqrt(dtF);
  const df = Math.exp(-r * T);
  const f = payoffFn(p.type, K);
  const lnH = Math.log(p.barrier.H);
  const d0 = sg * (Math.log(S) - lnH);
  const fill = normalStream(seed);
  const Z = new Float64Array(nF);
  const X = new Float64Array(nF + 1);
  const accP = steps.map(() => accumulator());
  const accB = steps.map(() => accumulator());
  const k2s = steps.map((s) => (2 * s) / (sigma * sigma * T));
  for (let k = 0; k < N; k++) {
    fill(Z);
    X[0] = d0;
    for (let i = 1; i <= nF; i++) X[i] = X[i - 1] + drift + vol * Z[i - 1];
    const pay = df * f(Math.exp(lnH + sg * X[nF]));
    for (let l = 0; l < steps.length; l++) {
      const stride = nF / steps[l];
      const k2 = k2s[l];
      let alive = d0 > 0;
      let w = 1;
      for (let i = stride; i <= nF && alive; i += stride) {
        if (X[i] <= 0) alive = false;
        else {
          const e = k2 * X[i - stride] * X[i];
          if (e < SKIP) w *= 1 - Math.exp(-e);
        }
      }
      accP[l].add(alive ? pay : 0, pay);
      accB[l].add(alive ? w * pay : 0, pay);
    }
  }
  const useControl = control === 'vanilla';
  const mean = useControl ? vanillaMean(p) : 0;
  const res = (a) => {
    const { price, se } = a.result(useControl, mean);
    return { price, se, ci: [price - 1.96 * se, price + 1.96 * se] };
  };
  return { steps: steps.slice(), plain: accP.map(res), bridge: accB.map(res), N, ms: now() - t0 };
}

// Price and standard error of a knock-out on a display grid {S, tau}: plain Monte Carlo with
// daily steps (round(tau * 365) dates for each tau), the same normals for every spot (one
// simulation per tau: the terminal log return and its running extreme, then every spot).
// NaN on the knocked-out side.
export function mcBarrierSurface(p, { N = 10000, seed = 7, display } = {}) {
  const t0 = now();
  const { K, sigma, r } = p;
  const b = p.barrier;
  const lnH = Math.log(b.H);
  const down = b.dir === 'down';
  const f = payoffFn(p.type, K);
  const nx = display.S.length;
  const ny = display.tau.length;
  const V = new Float64Array(nx * ny).fill(NaN);
  const se = new Float64Array(nx * ny).fill(NaN);
  const XT = new Float64Array(N);
  const EX = new Float64Array(N);
  const lnS = display.S.map((s) => Math.log(s));
  for (let jy = 0; jy < ny; jy++) {
    const tau = display.tau[jy];
    const n = Math.max(1, Math.round(tau * 365));
    const dt = tau / n;
    const drift = (r - 0.5 * sigma * sigma) * dt;
    const vol = sigma * Math.sqrt(dt);
    const df = Math.exp(-r * tau);
    const fill = normalStream(seed);
    const Z = new Float64Array(n);
    for (let k = 0; k < N; k++) {
      fill(Z);
      let x = 0;
      let e = 0;
      for (let i = 0; i < n; i++) {
        x += drift + vol * Z[i];
        if (down ? x < e : x > e) e = x;
      }
      XT[k] = x;
      EX[k] = e;
    }
    for (let ix = 0; ix < nx; ix++) {
      const ls = lnS[ix];
      if (down ? ls <= lnH : ls >= lnH) continue;
      const bar = lnH - ls; // the barrier in log return
      let sx = 0;
      let sxx = 0;
      for (let k = 0; k < N; k++) {
        const hit = down ? EX[k] <= bar : EX[k] >= bar;
        const v = hit ? 0 : df * f(display.S[ix] * Math.exp(XT[k]));
        sx += v;
        sxx += v * v;
      }
      const m = sx / N;
      V[jy * nx + ix] = m;
      se[jy * nx + ix] = Math.sqrt(Math.max((sxx - N * m * m) / (N - 1), 0) / N);
    }
  }
  return { S: Float64Array.from(display.S), tau: Float64Array.from(display.tau), V, se, N, ms: now() - t0 };
}

// Broadie-Glasserman-Kou: a barrier monitored on n dates priced by the continuous closed form
// with the barrier shifted away from the spot, H' = H exp(+-beta sigma sqrt(T/n)), beta = 0.5826
// (+ for an up barrier, - for a down barrier).
export const BGK_BETA = 0.5826;
export function bgkPrice(p) {
  const b = p.barrier;
  const shift = Math.exp(BGK_BETA * p.sigma * Math.sqrt(p.T / Math.max(1, Math.round(b.dates))));
  const H = b.dir === 'up' ? b.H * shift : b.H / shift;
  return barrierPrice(p.type, p.S, p.K, H, p.T, p.sigma, p.r, b.dir, b.knock || 'out');
}

// ---------------------------------------------------------------------------
// Asian options (Price page 2; price-exotics-spec.md 4.4). Averaging dates t_i = iT/n,
// i = 1..n (today excluded); arithmetic A = (1/n) sum S_{t_i}, geometric G = exp((1/n) sum
// ln S_{t_i}); payoffs (A - K)+, (K - A)+ and the same with G (p.type).

// The discrete geometric average in closed form: ln G is normal with mean ln S + (r - sigma^2/2)
// tbar, tbar = (1/n) sum t_i = T (n + 1) / (2n), and variance (sigma^2/n^2) sum_ij min(t_i, t_j)
// = sigma^2 T (n + 1)(2n + 1) / (6 n^2).
export function geometricAsianDiscrete(p, n) {
  const { S, K, T, sigma, r } = p;
  const tbar = (T * (n + 1)) / (2 * n);
  const mu = Math.log(S) + (r - 0.5 * sigma * sigma) * tbar;
  const v = (sigma * sigma * T * (n + 1) * (2 * n + 1)) / (6 * n * n);
  const s = Math.sqrt(v);
  const F = Math.exp(mu + 0.5 * v);
  const d1 = (mu - Math.log(K) + v) / s;
  const d2 = d1 - s;
  const df = Math.exp(-r * T);
  return p.type === 'put' ? df * (K * normCdf(-d2) - F * normCdf(-d1)) : df * (F * normCdf(d1) - K * normCdf(d2));
}

// The first moment of the arithmetic average, M1 = (1/n) sum S e^{r t_i}.
export function asianM1(p, n) {
  let m = 0;
  for (let i = 1; i <= n; i++) m += Math.exp((p.r * i * p.T) / n);
  return (p.S * m) / n;
}

// Turnbull-Wakeman, discrete form: the average matched to a log-normal with the same first two
// moments, M1 above and M2 = (1/n^2) sum_ij S^2 e^{r (t_i + t_j) + sigma^2 min(t_i, t_j)}
// (computed in O(n) with suffix sums); s^2 = ln M2 - 2 ln M1, m = ln M1 - s^2/2.
export function turnbullWakeman(p, n) {
  const { S, K, T, sigma, r } = p;
  const t = (i) => (i * T) / n;
  const M1 = asianM1(p, n);
  let suffix = 0; // sum_{j > i} e^{r t_j}
  let m2 = 0;
  for (let i = n; i >= 1; i--) {
    m2 += Math.exp((2 * r + sigma * sigma) * t(i)) + 2 * Math.exp((r + sigma * sigma) * t(i)) * suffix;
    suffix += Math.exp(r * t(i));
  }
  const M2 = (S * S * m2) / (n * n);
  const s2 = Math.log(M2) - 2 * Math.log(M1);
  const s = Math.sqrt(s2);
  const m = Math.log(M1) - 0.5 * s2;
  const d1 = (m - Math.log(K) + s2) / s;
  const d2 = d1 - s;
  const df = Math.exp(-r * T);
  return p.type === 'put' ? df * (K * normCdf(-d2) - M1 * normCdf(-d1)) : df * (M1 * normCdf(d1) - K * normCdf(d2));
}

// Turnbull-Wakeman during the life of the option: m of the n dates have passed, with average A
// so far, and p.S is today's spot (today is date m, time mT/n). The final average is
// (mA + (n - m) R)/n with R the average of the n - m dates left, so the payoff is
// ((n - m)/n) (R - K*)+ with K* = (nK - mA)/(n - m): an Asian on the remaining dates with an
// adjusted strike. When K* <= 0 the call is exercised for sure and is linear in S and A
// (the put is worth zero). m = 0 is turnbullWakeman itself.
export function turnbullWakemanSeasoned(p, n, m, A) {
  if (m <= 0) return turnbullWakeman(p, n);
  if (m >= n) {
    const payoff = p.type === 'put' ? Math.max(p.K - A, 0) : Math.max(A - p.K, 0);
    return payoff;
  }
  const k = n - m;
  const w = k / n;
  const Ks = (n * p.K - m * A) / k;
  const q = { ...p, T: (p.T * k) / n };
  if (Ks <= 0) return p.type === 'put' ? 0 : w * Math.exp(-p.r * q.T) * (asianM1(q, k) - Ks);
  return w * turnbullWakeman({ ...q, K: Ks }, k);
}

// One path's averages on the dates from normals Z (sign +1 or -1 for the antithetic path).
function averages(Z, n, x0, drift, vol, sign, out) {
  let x = x0;
  let a = 0;
  let l = 0;
  for (let i = 0; i < n; i++) {
    x += drift + sign * vol * Z[i];
    a += Math.exp(x);
    l += x;
  }
  out[0] = a / n;
  out[1] = Math.exp(l / n);
}

// Arithmetic or geometric Asian by simulation, with antithetic variates and, for the arithmetic
// average, the geometric control (Y = e^{-rT} payoff(G), its mean from geometricAsianDiscrete,
// beta from the same sample). Same output and the same antithetic rule as page 1.
export function mcAsian(p, { N = 100000, seed = 7, dates = 50, average = 'arithmetic', antithetic = false, control = 'none' } = {}) {
  const t0 = now();
  const { S, K, T, sigma, r } = p;
  const n = Math.max(1, Math.round(dates));
  const dt = T / n;
  const drift = (r - 0.5 * sigma * sigma) * dt;
  const vol = sigma * Math.sqrt(dt);
  const df = Math.exp(-r * T);
  const f = payoffFn(p.type, K);
  const geo = average === 'geometric';
  const useControl = !geo && control === 'geometric';
  const paths = antithetic ? Math.max(1, Math.floor(N / 2)) : N;
  const fill = normalStream(seed);
  const Z = new Float64Array(n);
  const o = new Float64Array(2);
  const acc = accumulator();
  const x0 = Math.log(S);
  for (let k = 0; k < paths; k++) {
    fill(Z);
    averages(Z, n, x0, drift, vol, 1, o);
    let x = df * f(geo ? o[1] : o[0]);
    let y = df * f(o[1]);
    if (antithetic) {
      averages(Z, n, x0, drift, vol, -1, o);
      x = (x + df * f(geo ? o[1] : o[0])) / 2;
      y = (y + df * f(o[1])) / 2;
    }
    acc.add(x, y);
  }
  const res = acc.result(useControl, useControl ? geometricAsianDiscrete(p, n) : 0);
  return { ...withCI(res.price, res.se, antithetic ? 2 * paths : paths, t0), beta: res.beta, dates: n };
}

// One run of Nmax payoffs (arithmetic): the running estimate and standard error at N = 2^k,
// k = 7 .. log2(Nmax), plain and with the geometric control, on the same paths.
export function mcAsianConvergence(p, { Nmax = 1 << 17, seed = 7, dates = 50, antithetic = false } = {}) {
  const t0 = now();
  const { S, K, T, sigma, r } = p;
  const n = Math.max(1, Math.round(dates));
  const dt = T / n;
  const drift = (r - 0.5 * sigma * sigma) * dt;
  const vol = sigma * Math.sqrt(dt);
  const df = Math.exp(-r * T);
  const f = payoffFn(p.type, K);
  const mean = geometricAsianDiscrete(p, n);
  const paths = antithetic ? Math.floor(Nmax / 2) : Nmax;
  const fill = normalStream(seed);
  const Z = new Float64Array(n);
  const o = new Float64Array(2);
  const acc = accumulator();
  const x0 = Math.log(S);
  const out = { N: [], plain: [], control: [] };
  let next = 1 << 7;
  for (let k = 0; k < paths; k++) {
    fill(Z);
    averages(Z, n, x0, drift, vol, 1, o);
    let x = df * f(o[0]);
    let y = df * f(o[1]);
    if (antithetic) {
      averages(Z, n, x0, drift, vol, -1, o);
      x = (x + df * f(o[0])) / 2;
      y = (y + df * f(o[1])) / 2;
    }
    acc.add(x, y);
    const payoffs = antithetic ? 2 * (k + 1) : k + 1;
    if (payoffs === next) {
      const a = acc.result(false);
      const c = acc.result(true, mean);
      out.N.push(payoffs);
      out.plain.push({ price: a.price, se: a.se });
      out.control.push({ price: c.price, se: c.se });
      next *= 2;
    }
  }
  out.ms = now() - t0;
  return out;
}

// The geometric Asian by simulation against the number of dates: one set of N paths on the finest
// grid (max of ns), read at every n in ns (each must divide the finest). Returns {n, price, se}.
export function mcGeometricCheck(p, { N = 10000, seed = 7, ns = [2, 4, 5, 10, 20, 25, 50, 100, 125, 200, 250, 500, 1000] } = {}) {
  const t0 = now();
  const { S, K, T, sigma, r } = p;
  const nF = Math.max(...ns);
  const dt = T / nF;
  const drift = (r - 0.5 * sigma * sigma) * dt;
  const vol = sigma * Math.sqrt(dt);
  const df = Math.exp(-r * T);
  const f = payoffFn(p.type, K);
  const fill = normalStream(seed);
  const Z = new Float64Array(nF);
  const X = new Float64Array(nF + 1);
  const accs = ns.map(() => accumulator());
  X[0] = Math.log(S);
  for (let k = 0; k < N; k++) {
    fill(Z);
    for (let i = 1; i <= nF; i++) X[i] = X[i - 1] + drift + vol * Z[i - 1];
    for (let l = 0; l < ns.length; l++) {
      const stride = nF / ns[l];
      let sum = 0;
      for (let i = stride; i <= nF; i += stride) sum += X[i];
      accs[l].add(df * f(Math.exp(sum / ns[l])));
    }
  }
  return { n: ns.slice(), price: accs.map((a) => a.result().price), se: accs.map((a) => a.result().se), N, ms: now() - t0 };
}

// Why trees break for Asians: the 2^N paths of a CRR tree with N steps (u = e^{sigma sqrt(T/N)},
// N <= 20) give this many distinct arithmetic averages of S_1..S_N (values rounded to a relative
// 1e-12), against N + 1 distinct terminal prices.
export function distinctAverages(N, p = { S: 100, sigma: 0.2, T: 0.25 }) {
  if (N > 20) throw new Error('distinctAverages: N <= 20');
  const u = Math.exp(p.sigma * Math.sqrt(p.T / N));
  const d = 1 / u;
  const seen = new Set();
  const walk = (j, s, sum) => {
    if (j === N) {
      seen.add(+(sum / N).toPrecision(12));
      return;
    }
    walk(j + 1, s * u, sum + s * u);
    walk(j + 1, s * d, sum + s * d);
  };
  walk(0, p.S, 0);
  return { N, averages: seen.size, terminal: N + 1 };
}
