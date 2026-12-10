// Timing benchmark of the engine calls used by the Price page (price-spec.md 7).
//
//   node scripts/price/bench.mjs
//
// Each call runs a few times after one warm-up run; the median is printed against its
// target, with "miss" when above it. The surface3d render target (browser) is measured on
// the page itself, not here.

import { solvePDE } from '../../assets/js/price-pde.js';
import { tree } from '../../assets/js/price-tree.js';
import { mcSurface, lsm } from '../../assets/js/price-mc.js';
import { cosGrid, impliedVol } from '../../assets/js/price-fourier.js';

const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
function time(fn, runs = 7) {
  fn();
  const ts = [];
  for (let k = 0; k < runs; k++) {
    const t0 = performance.now();
    fn();
    ts.push(performance.now() - t0);
  }
  return median(ts);
}

const R = { S: 100, K: 100, sigma: 0.2, r: 0.04, T: 0.25, type: 'call', style: 'european' };
const DISPLAY = {
  S: Array.from({ length: 41 }, (_, i) => 60 + 2 * i),
  tau: Array.from({ length: 31 }, (_, j) => (1 + (j * 90) / 30) / 365),
};

const rows = [];
const bench = (name, target, fn, runs) => rows.push({ name, target, ms: time(fn, runs) });

bench('solvePDE M = 200, N = 100, 41 x 31 display grid', 15, () => solvePDE(R, { M: 200, N: 100, display: DISPLAY }));
bench('tree CRR N = 1000 (price and Greeks)', 20, () => tree(R, { N: 1000 }));
bench('tree with nodes, N = 200, resampled to 41 x 31', 20, () => tree(R, { N: 200, keepNodes: true, display: DISPLAY }));
const COARSE = { S: Array.from({ length: 15 }, (_, i) => 60 + (80 * i) / 14), tau: Array.from({ length: 15 }, (_, j) => (1 + (90 * j) / 14) / 365) };
bench('mcSurface 15 x 15, N = 2e4', 100, () => mcSurface(R, { N: 20000, display: COARSE }));
bench('mcSurface 41 x 31, N = 2e4', 1000, () => mcSurface(R, { N: 20000, display: DISPLAY }), 3);
const HESTON = { v0: 0.04, kappa: 2, theta: 0.04, xi: 0.5, rho: -0.7 };
const IV_K = Array.from({ length: 25 }, (_, i) => 70 + (60 * i) / 24);
const IV_T = Array.from({ length: 20 }, (_, j) => 1 / 12 + ((2 - 1 / 12) * j) / 19);
bench('cosGrid Heston 25 x 20, N = 128, + impliedVol', 50, () => {
  const g = cosGrid(R, { model: 'heston', heston: HESTON, N: 128, Ks: IV_K, Ts: IV_T });
  IV_T.forEach((T, j) => IV_K.forEach((K, i) => impliedVol(g.price[j * 25 + i], { S: 100, K, T, r: 0.04, type: 'call' })));
});
bench('lsm 5e4 paths, 50 dates, poly2', 3000, () => lsm({ ...R, type: 'put', style: 'american' }, { paths: 50000, dates: 50, basis: 'poly2' }), 3);

let misses = 0;
for (const { name, target, ms } of rows) {
  const miss = ms > target;
  if (miss) misses++;
  console.log(`${miss ? 'miss' : 'ok  '}  ${name}: ${ms.toFixed(2)} ms (target < ${target} ms)`);
}
console.log(`\n${rows.length - misses} of ${rows.length} targets met.`);
