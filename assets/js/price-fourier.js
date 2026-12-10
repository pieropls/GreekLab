// Fourier pricing (Price page, section 08). Pure: no DOM, deterministic, testable in Node.
// Specification: price-spec.md 5.4.
//
// Characteristic functions of X = ln(S_T / S): Black-Scholes and Heston, the latter in its
// corrected form (Albrecher et al. 2007, default) and its original form (Heston 1993, kept on
// purpose to show its discontinuity). COS (Fang and Oosterlee 2008) prices the European put,
// the call follows by put-call parity; the truncation interval is centered on x + c1, x =
// ln(S/K), with half-width L sqrt(c2 + sqrt(c4)) that does not depend on x, so phi(u_k) is
// shared by every strike and spot at one maturity (c4 = 0 under Black-Scholes; under Heston,
// c4 by a fourth central difference of ln phi). Heston P1/P2 by Gauss-Legendre is a
// cross-check for the tests.
//
// p = {S, K, T, sigma, r, type}; heston = {v0, kappa, theta, xi, rho} (theta: long-run variance).

import { price as bsPrice, greeks as bsGreeks } from './bs.js';

const now = () => (globalThis.performance ? globalThis.performance.now() : Date.now());

// ---------------------------------------------------------------------------
// Complex numbers as [re, im].
export const cx = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1]],
  mul: (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]],
  div: (a, b) => {
    const d = b[0] * b[0] + b[1] * b[1];
    return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
  },
  scale: (a, s) => [a[0] * s, a[1] * s],
  exp: (a) => {
    const e = Math.exp(a[0]);
    return [e * Math.cos(a[1]), e * Math.sin(a[1])];
  },
  log: (a) => [Math.log(Math.hypot(a[0], a[1])), Math.atan2(a[1], a[0])],
  // log(1 + w) for small w, without forming 1 + w first.
  log1p: (w) => [0.5 * Math.log1p(2 * w[0] + w[0] * w[0] + w[1] * w[1]), Math.atan2(w[1], 1 + w[0])],
  // Principal square root; the smaller part is obtained by division, never by the difference
  // of two close numbers (which loses every digit when the imaginary part is small).
  sqrt: (a) => {
    const m = Math.hypot(a[0], a[1]);
    if (m === 0) return [0, 0];
    if (a[0] >= 0) {
      const re = Math.sqrt((m + a[0]) / 2);
      return [re, a[1] / (2 * re)];
    }
    const im = Math.sqrt((m - a[0]) / 2) * (a[1] < 0 ? -1 : 1);
    return [a[1] / (2 * im), im];
  },
};

// ---------------------------------------------------------------------------
// Characteristic functions (u real, or complex as [re, im] for the P1/P2 cross-check).

export function cfBS(u, p) {
  const m = (p.r - 0.5 * p.sigma * p.sigma) * p.T;
  const e = Math.exp(-0.5 * p.sigma * p.sigma * u * u * p.T);
  return [e * Math.cos(u * m), e * Math.sin(u * m)];
}

function hestonCF(ur, ui, p, h, form) {
  if (ur === 0 && ui === 0) return [1, 0];
  const { T, r } = p;
  const { v0, kappa, theta, xi, rho } = h;
  const iu = [-ui, ur]; // i u
  const u2 = [ur * ur - ui * ui, 2 * ur * ui]; // u^2
  const beta = [kappa - rho * xi * iu[0], -rho * xi * iu[1]]; // kappa - rho xi i u
  const d = cx.sqrt(cx.add(cx.mul(beta, beta), cx.scale(cx.add(iu, u2), xi * xi)));
  const xi2 = xi * xi;
  let C;
  let D;
  if (form === 'original') {
    const bp = cx.add(beta, d);
    const g = cx.div(bp, cx.sub(beta, d));
    const e = cx.exp(cx.scale(d, T));
    const one = [1, 0];
    const ge = cx.mul(g, e);
    const lg = cx.log(cx.div(cx.sub(one, ge), cx.sub(one, g)));
    C = cx.add(cx.scale(iu, r * T), cx.scale(cx.sub(cx.scale(bp, T), cx.scale(lg, 2)), (kappa * theta) / xi2));
    D = cx.mul(cx.scale(bp, 1 / xi2), cx.div(cx.sub(one, e), cx.sub(one, ge)));
  } else {
    // beta - d written as (beta^2 - d^2)/(beta + d) = -xi^2 (iu + u^2)/(beta + d): the same
    // value, without the cancellation of beta - d when xi is small, so (beta - d)/xi^2 needs
    // no division by xi^2. The log term is log1p of g (1 - e)/(1 - g), also exact for small g.
    const s = cx.add(beta, d);
    const bmx = cx.scale(cx.div(cx.add(iu, u2), s), -1); // (beta - d) / xi^2
    const g = cx.div(cx.scale(bmx, xi2), s);
    const e = cx.exp(cx.scale(d, -T));
    const one = [1, 0];
    const ge = cx.mul(g, e);
    const w = cx.div(cx.mul(g, cx.sub(one, e)), cx.sub(one, g)); // (1 - g e)/(1 - g) - 1
    const lg = cx.log1p(w);
    C = cx.add(cx.scale(iu, r * T), cx.scale(cx.sub(cx.scale(bmx, T), cx.scale(lg, 2 / xi2)), kappa * theta));
    D = cx.mul(bmx, cx.div(cx.sub(one, e), cx.sub(one, ge)));
  }
  return cx.exp(cx.add(C, cx.scale(D, v0)));
}

export function cfHeston(u, p, heston, { form = 'trap' } = {}) {
  return Array.isArray(u) ? hestonCF(u[0], u[1], p, heston, form) : hestonCF(u, 0, p, heston, form);
}

// Cumulants c1, c2 of X = ln(S_T / S). Heston: X_T = r T - I/2 + M with I = int v dt and
// M = int sqrt(v) dW1, so c1 = r T - E[I]/2 and c2 = Var(M) - Cov(I, M) + Var(I)/4 with
// Var(M) = E[I], Cov(I, M) = rho xi A, Var(I) = xi^2 B, where, with m(s) = E[v_s] =
// theta + (v0 - theta) e^{-kappa s} and h(s) = (1 - e^{-kappa (T - s)})/kappa,
// A = int_0^T m(s) h(s) ds and B = int_0^T m(s) h(s)^2 ds (closed forms below).
export function cumulants(p, { model = 'bs', heston } = {}) {
  const { T, r } = p;
  if (model !== 'heston') return { c1: (r - 0.5 * p.sigma * p.sigma) * T, c2: p.sigma * p.sigma * T };
  const { v0, kappa: k, theta: th, xi, rho } = heston;
  const e = Math.exp(-k * T);
  const e2 = e * e;
  const EI = th * T + ((v0 - th) * (1 - e)) / k;
  const A = (th * (T - (1 - e) / k) + (v0 - th) * ((1 - e) / k - T * e)) / k;
  const B = (th * (T - (2 * (1 - e)) / k + (1 - e2) / (2 * k)) + (v0 - th) * ((1 - e) / k - 2 * T * e + (e - e2) / k)) / (k * k);
  return { c1: r * T - 0.5 * EI, c2: EI - rho * xi * A + 0.25 * xi * xi * B };
}

// Fourth cumulant c4 = psi''''(0) (psi = ln phi) by a fourth central difference, Heston only
// (0 for Black-Scholes). Used for the width of the COS interval, so a rough value is enough.
export function fourthCumulant(p, { model = 'bs', heston } = {}) {
  if (model !== 'heston') return 0;
  const h = 0.05;
  const psi = (u) => cx.log(hestonCF(u, 0, p, heston, 'trap'))[0];
  return Math.max((psi(2 * h) - 4 * psi(h) - 4 * psi(-h) + psi(-2 * h)) / h ** 4, 0);
}

// Half-width of the COS interval: L sqrt(c2 + sqrt(c4)) (Fang and Oosterlee 2008).
function halfWidth(p, model, heston, L, c2) {
  return L * Math.sqrt(c2 + Math.sqrt(fourthCumulant(p, { model, heston })));
}

// ---------------------------------------------------------------------------
// COS.

const cfOf = (model, p, heston, form) => (model === 'heston' ? (u) => hestonCF(u, 0, p, heston, form) : (u) => cfBS(u, p));

// Put coefficient U_k on [a, b] (price-spec.md 5.4): integral of K (1 - e^y) over [a, min(b, 0)].
function putCoefficients(a, b, N) {
  const U = new Float64Array(N);
  if (a >= 0) return U;
  const d = Math.min(b, 0);
  const w = b - a;
  for (let k = 0; k < N; k++) {
    const uk = (k * Math.PI) / w;
    const ca = 1; // cos(u_k (a - a))
    const cd = Math.cos(uk * (d - a));
    const sd = Math.sin(uk * (d - a));
    const chi = (cd * Math.exp(d) - ca * Math.exp(a) + uk * sd * Math.exp(d)) / (1 + uk * uk);
    const psi = k === 0 ? d - a : sd / uk;
    U[k] = (2 / w) * (psi - chi);
  }
  return U;
}

// Sum over k of Re[phi(u_k) e^{i u_k (x - a)}] U_k, the k = 0 term halved.
function cosSum(phiRe, phiIm, U, x, a, w, N) {
  let s = 0;
  for (let k = 0; k < N; k++) {
    const ang = ((k * Math.PI) / w) * (x - a);
    const term = (phiRe[k] * Math.cos(ang) - phiIm[k] * Math.sin(ang)) * U[k];
    s += k === 0 ? 0.5 * term : term;
  }
  return s;
}

function phiTable(cf, w, N) {
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let k = 0; k < N; k++) {
    const v = cf((k * Math.PI) / w);
    re[k] = v[0];
    im[k] = v[1];
  }
  return { re, im };
}

export function cos(p, { model = 'bs', heston = null, N = 128, L = model === 'heston' ? 12 : 10, form = 'trap' } = {}) {
  const t0 = now();
  const { S, K, T, r } = p;
  const { c1, c2 } = cumulants(p, { model, heston });
  const x = Math.log(S / K);
  const half = halfWidth(p, model, heston, L, c2);
  const a = x + c1 - half;
  const b = x + c1 + half;
  const w = b - a;
  const { re, im } = phiTable(cfOf(model, p, heston, form), w, N);
  const put = K * Math.exp(-r * T) * cosSum(re, im, putCoefficients(a, b, N), x, a, w, N);
  const price = p.type === 'call' ? put + S - K * Math.exp(-r * T) : put;
  return { price, put, a, b, ms: now() - t0 };
}

// A grid of strikes (Ks) or spots (Ss) against maturities (Ts), phi computed once per
// maturity. Returns {T, K | S, price: Float64Array(nT * n)}, one row per maturity.
export function cosGrid(p, { model = 'bs', heston = null, N = 128, L = model === 'heston' ? 12 : 10, Ks = null, Ss = null, Ts, form = 'trap' } = {}) {
  const t0 = now();
  const xsSpot = Ss ? Ss : null;
  const n = (Ks || Ss).length;
  const out = new Float64Array(Ts.length * n);
  Ts.forEach((T, j) => {
    const q = { ...p, T };
    const { c1, c2 } = cumulants(q, { model, heston });
    const half = halfWidth(q, model, heston, L, c2);
    const w = 2 * half;
    const { re, im } = phiTable(cfOf(model, q, heston, form), w, N);
    const df = Math.exp(-q.r * T);
    for (let i = 0; i < n; i++) {
      const S = xsSpot ? Ss[i] : p.S;
      const K = Ks ? Ks[i] : p.K;
      const x = Math.log(S / K);
      const a = x + c1 - half;
      const put = K * df * cosSum(re, im, putCoefficients(a, a + w, N), x, a, w, N);
      out[j * n + i] = p.type === 'call' ? put + S - K * df : put;
    }
  });
  return { T: Ts.slice(), ...(Ks ? { K: Ks.slice() } : { S: Ss.slice() }), price: out, ms: now() - t0 };
}

// ---------------------------------------------------------------------------
// Heston P1/P2 (tests only): Gauss-Legendre on [0, 200] with 256 nodes.

let GL = null;
function gaussLegendre(n) {
  const x = new Float64Array(n);
  const w = new Float64Array(n);
  for (let i = 0; i < Math.ceil(n / 2); i++) {
    let z = Math.cos((Math.PI * (i + 0.75)) / (n + 0.5));
    let dp = 0;
    for (let it = 0; it < 100; it++) {
      let p0 = 1;
      let p1 = 0;
      for (let j = 1; j <= n; j++) {
        const p2 = p1;
        p1 = p0;
        p0 = ((2 * j - 1) * z * p1 - (j - 1) * p2) / j;
      }
      dp = (n * (z * p0 - p1)) / (z * z - 1);
      const dz = p0 / dp;
      z -= dz;
      if (Math.abs(dz) < 1e-15) break;
    }
    x[i] = -z;
    x[n - 1 - i] = z;
    w[i] = 2 / ((1 - z * z) * dp * dp);
    w[n - 1 - i] = w[i];
  }
  return { x, w };
}

export function hestonP1P2(p, heston, { upper = 200, nodes = 256 } = {}) {
  if (!GL || GL.x.length !== nodes) GL = gaussLegendre(nodes);
  const { S, K, T, r } = p;
  const lnSK = Math.log(S / K);
  const growth = Math.exp(r * T);
  let i1 = 0;
  let i2 = 0;
  for (let j = 0; j < nodes; j++) {
    const u = ((GL.x[j] + 1) * upper) / 2;
    const wj = (GL.w[j] * upper) / 2;
    const rot = [Math.cos(u * lnSK), Math.sin(u * lnSK)]; // e^{i u ln(S/K)}
    const f2 = cx.mul(rot, hestonCF(u, 0, p, heston, 'trap'));
    const f1 = cx.scale(cx.mul(rot, hestonCF(u, -1, p, heston, 'trap')), 1 / growth);
    // Re[f / (i u)] = Im[f] / u
    i1 += (wj * f1[1]) / u;
    i2 += (wj * f2[1]) / u;
  }
  const P1 = 0.5 + i1 / Math.PI;
  const P2 = 0.5 + i2 / Math.PI;
  const callPrice = S * P1 - K * Math.exp(-r * T) * P2;
  return { price: p.type === 'put' ? callPrice - S + K * Math.exp(-r * T) : callPrice, P1, P2 };
}

// ---------------------------------------------------------------------------
// Implied volatility: Newton on vega from the Brenner-Subrahmanyam guess, bisection fallback
// on [1e-4, 5], tolerance 1e-10 on the price; NaN outside the no-arbitrage bounds.

export function impliedVol(target, { S, K, T, r, type = 'call' }) {
  const df = Math.exp(-r * T);
  const lo0 = type === 'call' ? Math.max(S - K * df, 0) : Math.max(K * df - S, 0);
  const hi0 = type === 'call' ? S : K * df;
  if (!(target > lo0 && target < hi0)) return NaN;
  const callEq = type === 'call' ? target : target + S - K * df;
  let sigma = Math.sqrt((2 * Math.PI) / T) * (callEq / S);
  if (!(sigma > 1e-4 && sigma < 5)) sigma = 0.2;
  let lo = 1e-4;
  let hi = 5;
  for (let it = 0; it < 200; it++) {
    const v = bsPrice(type, S, K, T, sigma, r);
    const diff = v - target;
    if (Math.abs(diff) < 1e-10) return sigma;
    if (diff > 0) hi = sigma;
    else lo = sigma;
    const vega = bsGreeks(type, S, K, T, sigma, r).vega;
    let next = vega > 1e-12 ? sigma - diff / vega : NaN;
    if (!(next > lo && next < hi)) next = 0.5 * (lo + hi);
    if (hi - lo < 1e-15) return next;
    sigma = next;
  }
  return sigma;
}

// Black-Scholes volatility with the same expected average variance as Heston over [0, T].
export function sigmaEff(heston, T) {
  const { v0, kappa, theta } = heston;
  return Math.sqrt(theta + ((v0 - theta) * (1 - Math.exp(-kappa * T))) / (kappa * T));
}
