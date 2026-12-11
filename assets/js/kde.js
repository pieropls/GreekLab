// Kernel density estimation of option P&L, as in Isabella Lai's note
// (trade/pnl-distribution.html): the Gaussian KDE, SciPy's Scott bandwidth, the empirical
// CDF, the observed and smoothed loss probabilities, and expected shortfall, empirical and
// under the KDE (Rockafellar and Uryasev over a portfolio of Bachelier puts). Used by the
// note's own panel and by the Trade guide. Pure functions, no DOM.
//
// x: outcomes (P&L, any unit); w: their probabilities (null for equal weights 1/n); b: the
// bandwidth, in the unit of x.

import { normCdf, normPdf } from './bs.js';

// Weights summing to one (equal weights when w is null).
export function weightsOf(x, w = null) {
  if (!w) return Array.from(x, () => 1 / x.length);
  const t = w.reduce((s, v) => s + v, 0);
  return Array.from(w, (v) => v / t);
}

// The weighted mean and SciPy's weighted standard deviation (np.cov with aweights:
// sum w (x - mean)^2 / (1 - sum w^2), the sample standard deviation for equal weights).
export function moments(x, w = null) {
  const W = weightsOf(x, w);
  let m = 0, w2 = 0;
  for (let i = 0; i < x.length; i++) {
    m += W[i] * x[i];
    w2 += W[i] * W[i];
  }
  let v = 0;
  for (let i = 0; i < x.length; i++) v += W[i] * (x[i] - m) ** 2;
  return { mean: m, variance: v, sd: w2 < 1 ? Math.sqrt(v / (1 - w2)) : NaN, neff: 1 / w2 };
}

// Scott's rule as SciPy computes it: b = sd_w x n_eff^(-1/5), n_eff = 1 / sum w^2. NaN when
// every outcome is the same (the rule is undefined).
export function scott(x, w = null) {
  const { sd, neff } = moments(x, w);
  return sd > 0 ? sd * neff ** (-1 / 5) : NaN;
}

// The density f(t) = sum_i (w_i / b) phi((t - x_i) / b), as a function of t.
export function kde(x, w, b) {
  const W = weightsOf(x, w);
  return (t) => {
    let f = 0;
    for (let i = 0; i < x.length; i++) f += W[i] * normPdf((t - x[i]) / b);
    return f / b;
  };
}

// Its CDF, P(X~ <= t) = sum_i w_i Phi((t - x_i) / b).
export function kdeCdf(x, w, b) {
  const W = weightsOf(x, w);
  return (t) => {
    let F = 0;
    for (let i = 0; i < x.length; i++) F += W[i] * normCdf((t - x[i]) / b);
    return F;
  };
}

// The empirical CDF, F(t) = sum_i w_i 1{x_i <= t}, as a function of t; its steps (sorted
// distinct outcomes and the CDF just after each) in .steps.
export function ecdf(x, w = null) {
  const W = weightsOf(x, w);
  const order = Array.from(x.keys()).sort((a, c) => x[a] - x[c]);
  const steps = [];
  let F = 0;
  for (const i of order) {
    F += W[i];
    if (steps.length && steps.at(-1).x === x[i]) steps.at(-1).F = F;
    else steps.push({ x: x[i], F });
  }
  const f = (t) => {
    let lo = 0, hi = steps.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (steps[m].x <= t) lo = m + 1;
      else hi = m;
    }
    return lo ? steps[lo - 1].F : 0;
  };
  f.steps = steps;
  return f;
}

// Loss probabilities at a threshold L > 0: observed, sum w 1{x <= -L}; smoothed,
// sum w Phi((-L - x) / b).
export function pObs(x, w, L) {
  const W = weightsOf(x, w);
  let p = 0;
  for (let i = 0; i < x.length; i++) if (x[i] <= -L) p += W[i];
  return p;
}
export const pKde = (x, w, b, L) => kdeCdf(x, w, b)(-L);

// Expected shortfall at level alpha, as a positive loss: minus the mean of the worst
// fraction alpha of the outcomes. Empirical: the worst outcomes in order, the last one
// counted for the weight still needed (155 equal weights at 5%: the seven worst and 75% of
// the eighth, over 7.75).
export function esEmp(x, w, alpha) {
  const W = weightsOf(x, w);
  const order = Array.from(x.keys()).sort((a, c) => x[a] - x[c]);
  let need = alpha, s = 0;
  for (const i of order) {
    const take = Math.min(W[i], need);
    s += take * x[i];
    need -= take;
    if (need <= 1e-15) break;
  }
  return -s / alpha;
}

// Bachelier put struck at q on forward x with total volatility b.
export const bachelierPut = (q, x, b) => (q - x) * normCdf((q - x) / b) + b * normPdf((q - x) / b);

// Under the KDE: m = max_q { q - E(q - X~)^+ / alpha }, a concave maximisation whose
// first-order condition sum w Phi((q - x_i) / b) = alpha is solved by bisection; returns
// -m, and the maximiser q (the KDE's alpha-quantile) as .q of the result when asked.
export function esKde(x, w, b, alpha, { withQuantile = false } = {}) {
  const W = weightsOf(x, w);
  const F = kdeCdf(x, W, b);
  let lo = Math.min(...x) - 40 * b, hi = Math.max(...x) + 40 * b;
  for (let it = 0; it < 200 && hi - lo > 1e-13 * Math.max(1, Math.abs(lo), Math.abs(hi)); it++) {
    const mid = 0.5 * (lo + hi);
    if (F(mid) < alpha) lo = mid;
    else hi = mid;
  }
  const q = 0.5 * (lo + hi);
  let put = 0;
  for (let i = 0; i < x.length; i++) put += W[i] * bachelierPut(q, x[i], b);
  const es = -(q - put / alpha);
  return withQuantile ? { es, q } : es;
}
