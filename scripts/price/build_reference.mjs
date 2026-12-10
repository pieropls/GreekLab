// Precomputed references of the Price page (price-spec.md 5.5), written to _gen/price/.
//
//   node scripts/price/build_reference.mjs
//
// american-put-reference.json: the American put at the reference parameters (S = K = 100,
// sigma 0.2, r 0.04, T 0.25) and at the High rate case (r 0.10), and the same two at T = 91
// days (the page's Reference case, keys page-reference and page-high-rate): price at S = K, the curve
// over S in [60, 140] (81 points) and the exercise boundary over tau (101 points), from
// solvePDE with M = N = 8000 (Brennan-Schwartz, Crank-Nicolson, Rannacher 2). A Leisen-Reimer
// tree with N = 10001 cross-checks the price: the script exits 1 if the two differ by more
// than 2e-4.
//
// heston-reference.json: COS prices (N = 1024) at the page's Heston defaults on K x T, and the
// trap preset with the price curves of the original and corrected characteristic functions.

import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { solvePDE } from '../../assets/js/price-pde.js';

const OUT = new URL('../../_gen/price/', import.meta.url);
if (!existsSync(OUT)) mkdirSync(OUT);

const round = (v, d = 10) => (Number.isFinite(v) ? +v.toPrecision(d) : null);
const BASE = { S: 100, K: 100, sigma: 0.2, T: 0.25, type: 'put', style: 'american' };
const PDE = { M: 8000, N: 8000, theta: 0.5, rannacher: 2, exercise: 'brennan-schwartz', smoothing: 'average', width: 5 };
const CURVE_S = Array.from({ length: 81 }, (_, i) => 60 + i);
const BOUNDARY_TAU = Array.from({ length: 101 }, (_, j) => (j * BASE.T) / 100);
const LR_N = 10001;
const LR_TOL = 2e-4;

let lrTree = null;
try {
  ({ tree: lrTree } = await import('../../assets/js/price-tree.js'));
} catch {
  lrTree = null; // price-02 adds the tree; until then the file carries no LR value
}

// The spec's two cases at T = 0.25 (used by the tests), and the same two at T = 91 days, the
// Reference case of the page's model bar (its T slider counts whole days).
let failed = false;
const cases = [];
for (const [key, r, T] of [['reference', 0.04, 0.25], ['high-rate', 0.1, 0.25], ['page-reference', 0.04, 91 / 365], ['page-high-rate', 0.1, 91 / 365]]) {
  const p = { ...BASE, r, T };
  const t0 = Date.now();
  const res = solvePDE(p, { ...PDE, display: { S: CURVE_S, tau: [p.T] } });
  const taus = BOUNDARY_TAU.map((t) => (t * p.T) / BASE.T);
  const boundary = taus.map((tau) => res.boundary[Math.round(tau / (p.T / PDE.N))]);
  const entry = {
    key, r, T: round(p.T, 12),
    price: round(res.price),
    curve: { S: CURVE_S, V: Array.from(res.surface.V, (v) => round(v)) },
    boundary: { tau: taus.map((t) => round(t)), S: boundary.map((v) => round(v)) },
    lr: null,
  };
  console.log(`${key}: PDE ${PDE.M} x ${PDE.N} price ${res.price.toFixed(8)} (${Date.now() - t0} ms)`);
  if (lrTree) {
    const t1 = Date.now();
    const lr = lrTree(p, { N: LR_N, method: 'lr' });
    entry.lr = { N: lr.nUsed, price: round(lr.price) };
    const diff = Math.abs(lr.price - res.price);
    console.log(`${key}: LR N = ${lr.nUsed} price ${lr.price.toFixed(8)}, |PDE - LR| = ${diff.toExponential(2)} (${Date.now() - t1} ms)`);
    if (!(diff <= LR_TOL)) {
      console.log(`${key}: PDE and LR differ by more than ${LR_TOL}`);
      failed = true;
    }
  }
  cases.push(entry);
}

const file = {
  note: 'American put references of the Price page (price-spec.md 5.5). curve: value today against S; boundary: exercise boundary S*(tau), null where there is none.',
  params: { S: BASE.S, K: BASE.K, sigma: BASE.sigma, T: BASE.T },
  method: { pde: PDE, lr: lrTree ? { N: LR_N, method: 'lr', tolerance: LR_TOL } : null },
  cases,
};
writeFileSync(new URL('american-put-reference.json', OUT), JSON.stringify(file, null, 1) + '\n');
console.log('wrote _gen/price/american-put-reference.json');

// ---------------------------------------------------------------------------
// heston-reference.json: COS prices with N = 1024 at the Heston defaults of the page on a grid
// K x T, and the trap preset: the parameters (searched on a fixed grid inside the page's slider
// ranges, the largest deviation wins) where the original characteristic function departs from
// the corrected one by more than 1% of the price at some T in (0, 10], with both price curves.
const { cosGrid } = await import('../../assets/js/price-fourier.js');
const HESTON_DEFAULT = { v0: 0.04, kappa: 2, theta: 0.04, xi: 0.5, rho: -0.7 };
const MARKET = { S: 100, r: 0.04 };
const GRID_K = [70, 80, 90, 100, 110, 120, 130];
const GRID_T = [1 / 12, 0.25, 0.5, 1, 2];
const t2 = Date.now();
const grid = cosGrid({ ...MARKET, K: 100, T: 1, type: 'call' }, { model: 'heston', heston: HESTON_DEFAULT, N: 1024, Ks: GRID_K, Ts: GRID_T });
const TRAP_T = Array.from({ length: 100 }, (_, i) => round(0.1 * (i + 1), 6));
const TRAP_K = 100;
const curve = (h, form, N = 256) => cosGrid({ ...MARKET, K: TRAP_K, T: 1, type: 'call' }, { model: 'heston', heston: h, N, Ks: [TRAP_K], Ts: TRAP_T, form }).price;
let best = null;
for (const kappa of [0.5, 1, 2, 4]) for (const xi of [0.5, 0.75, 1, 1.25, 1.5]) for (const rho of [-0.9, -0.7, -0.5, -0.3]) for (const v of [0.04, 0.09]) {
  const h = { v0: v, kappa, theta: v, xi, rho };
  const a = curve(h, 'trap');
  const b = curve(h, 'original');
  let worst = 0;
  let at = 0;
  for (let j = 0; j < TRAP_T.length; j++) {
    const d = Math.abs(b[j] - a[j]) / a[j];
    if (d > worst) {
      worst = d;
      at = TRAP_T[j];
    }
  }
  if (!best || worst > best.worst) best = { h, worst, at };
}
const trapCorrected = curve(best.h, 'trap', 1024);
const trapOriginal = curve(best.h, 'original', 1024);
console.log(`heston: grid ${GRID_K.length} x ${GRID_T.length} (COS N = 1024); trap preset ${JSON.stringify(best.h)}, largest deviation ${(100 * best.worst).toFixed(1)}% at T = ${best.at} (${Date.now() - t2} ms)`);
const heston = {
  note: 'Heston references of the Price page (price-spec.md 5.5). Call prices by COS (corrected characteristic function, N = 1024, L = 12). trap: preset where the original form departs from the corrected one; curves over T at S = K = 100.',
  market: MARKET,
  defaults: HESTON_DEFAULT,
  grid: { K: GRID_K, T: GRID_T.map((t) => round(t)), call: Array.from(grid.price, (v) => round(v, 12)) },
  trap: {
    params: best.h,
    K: TRAP_K,
    largestDeviation: round(best.worst, 6),
    at: best.at,
    T: TRAP_T,
    corrected: Array.from(trapCorrected, (v) => round(v, 12)),
    original: Array.from(trapOriginal, (v) => round(v, 12)),
  },
};
writeFileSync(new URL('heston-reference.json', OUT), JSON.stringify(heston, null, 1) + '\n');
console.log('wrote _gen/price/heston-reference.json');
if (!(best.worst > 0.01)) {
  console.log('no trap preset found above 1%');
  failed = true;
}
if (failed) process.exit(1);
