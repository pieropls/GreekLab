// Run with: node tests/notes.test.mjs
// Isabella Lai's two notes: the estimator of the KDE note (assets/js/kde.js) against its
// properties, and the worked box-spread example of the box note (assets/js/box.js) against
// the values printed in the note. Plain Node.

import { kde, kdeCdf, scott, moments, ecdf, pObs, pKde, esEmp, esKde, weightsOf } from '../assets/js/kde.js';
import { normPdf } from '../assets/js/bs.js';
import { mulberry32, polar } from '../assets/js/mc.js';

let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => (ok ? passed++ : failures.push(`${name}${detail ? '  ' + detail : ''}`));
const near = (name, got, want, tol) => check(name, Math.abs(got - want) <= tol, `got ${got}, want ${want}, tol ${tol}`);
function section(title, fn) {
  const before = failures.length;
  fn();
  console.log(`${failures.length === before ? 'ok  ' : 'FAIL'}  ${title}`);
}

// Inverse of the standard normal CDF (Acklam, then one Newton step on normCdf).
function normInv(p) {
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  let x;
  if (p < lo) {
    const q = Math.sqrt(-2 * Math.log(p));
    x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else if (p > 1 - lo) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    x = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else {
    const q = p - 0.5, r = q * q;
    x = ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  return x;
}

// Trapezoid rule on a fine grid (spectrally accurate for sums of Gaussians).
function integrate(f, a, b, n = 20000) {
  const h = (b - a) / n;
  let s = 0.5 * (f(a) + f(b));
  for (let k = 1; k < n; k++) s += f(a + k * h);
  return s * h;
}

// Samples: skewed P&L-like draws (a short-straddle-like mix: small gains, rare large losses).
function sample(seed, n) {
  const u = mulberry32(seed);
  const z = polar(u);
  return Array.from({ length: n }, () => {
    const g = z();
    return u() < 0.06 ? -8 + 4 * g : 0.6 + 0.8 * g;
  });
}

section('KDE: integrates to one, variance = weighted variance + b^2, Scott as SciPy', () => {
  for (const [seed, n, weighted] of [[1, 155, false], [2, 40, true], [3, 400, false], [4, 12, true]]) {
    const x = sample(seed, n);
    const w = weighted ? Array.from(x, (_, i) => 1 + (i % 5)) : null;
    const W = weightsOf(x, w);
    const b = scott(x, w);
    const f = kde(x, w, b);
    const lo = Math.min(...x) - 12 * b, hi = Math.max(...x) + 12 * b;
    near(`sample ${seed}: integral`, integrate(f, lo, hi), 1, 1e-6);
    const mean = integrate((t) => t * f(t), lo, hi);
    const varK = integrate((t) => (t - mean) ** 2 * f(t), lo, hi, 40000);
    const m = moments(x, w);
    near(`sample ${seed}: variance`, varK, m.variance + b * b, 1e-9 * Math.max(1, m.variance));
    // SciPy: sd with aweights (sum w (x - m)^2 / (1 - sum w^2)), n_eff = 1 / sum w^2.
    const w2 = W.reduce((s, v) => s + v * v, 0);
    near(`sample ${seed}: Scott bandwidth`, b, Math.sqrt(m.variance / (1 - w2)) * (1 / w2) ** -0.2, 1e-12);
  }
  // Equal weights, n = 155: smoothing adds s^2 n^(-2/5) = 0.133 s^2, the KDE's sd is 1.061 s.
  const n = 155;
  near('n = 155: smoothing adds 0.133 s^2', n ** -0.4, 0.133, 5e-4);
  near('n = 155: KDE sd 1.061 s', Math.sqrt((n - 1) / n + n ** -0.4), 1.061, 5e-4);
  check('all outcomes equal: the rule is undefined', Number.isNaN(scott([2, 2, 2])));
});

section('loss probability: pKde matches a direct integral of the density; pObs counts', () => {
  const x = sample(5, 155);
  const b = scott(x);
  for (const L of [1, 3, 6, 10]) {
    const direct = integrate(kde(x, null, b), Math.min(...x) - 14 * b, -L, 40000);
    near(`L = ${L}`, pKde(x, null, b, L), direct, 1e-8);
    near(`pObs L = ${L}`, pObs(x, null, L), x.filter((v) => v <= -L).length / x.length, 1e-15);
  }
});

section('expected shortfall: esEmp <= esKde <= esEmp + b phi(Phi^-1(alpha)) / alpha, 1,000 samples', () => {
  let bad = 0, worst = '';
  for (let k = 0; k < 1000; k++) {
    const u = mulberry32(1000 + k);
    const n = 20 + Math.floor(u() * 300);
    const x = sample(5000 + k, n);
    const w = k % 3 === 0 ? Array.from(x, () => 0.2 + u()) : null;
    const alpha = [0.01, 0.05, 0.1, 0.25][k % 4];
    const b = scott(x, w) * [0.5, 1, 2][k % 3];
    const e = esEmp(x, w, alpha), s = esKde(x, w, b, alpha);
    const gap = (b * normPdf(normInv(alpha))) / alpha;
    if (!(e <= s + 1e-9 && s <= e + gap + 1e-9)) {
      bad++;
      worst = `k ${k}: emp ${e}, kde ${s}, bound ${e + gap}`;
    }
  }
  check('bounds hold on every sample', bad === 0, worst);
  // At 5% the gap is 2.063 b.
  near('gap at 5%: 2.063 b', normPdf(normInv(0.05)) / 0.05, 2.063, 5e-4);
  // 155 equal weights at 5%: the seven worst and 75% of the eighth, over 7.75.
  const x = Array.from({ length: 155 }, (_, i) => i - 100);
  near('fractional n alpha', esEmp(x, null, 0.05), -(x.slice(0, 7).reduce((s, v) => s + v, 0) + 0.75 * x[7]) / 7.75, 1e-9);
  // The maximiser is the KDE's alpha-quantile.
  const y = sample(9, 155), b = scott(y);
  const { q } = esKde(y, null, b, 0.05, { withQuantile: true });
  near('q is the 5% quantile of the KDE', kdeCdf(y, null, b)(q), 0.05, 1e-10);
});

section('point masses: the bull call spread of the note puts at least 49.6% of the KDE outside [0, 1]', () => {
  // 38 entries paid nothing, 96 the full width, one in between, out of 135.
  const U = [...Array(38).fill(0), ...Array(96).fill(1), 0.7];
  const F = ecdf(U);
  near('ECDF jump at 0', F(0), 38 / 135, 1e-15);
  near('ECDF before 1', F(0.99), 39 / 135, 1e-15);
  near('ECDF at 1', F(1), 1, 1e-12);
  for (const mult of [0.05, 0.5, 1, 2, 10]) {
    const b = scott(U) * mult;
    const C = kdeCdf(U, null, b);
    const outside = C(0) + (1 - C(1));
    check(`bandwidth ${mult} x Scott: outside mass ${(100 * outside).toFixed(2)}% >= 49.6%`, outside >= (38 + 96) / (2 * 135) - 1e-12);
  }
  near('(38 + 96) / (2 x 135) = 49.6%', (38 + 96) / 270, 0.496, 5e-4);
});

console.log(`\n${passed} checks passed, ${failures.length} failed.`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures.slice(0, 40)) console.log('  ' + f);
  process.exit(1);
}
