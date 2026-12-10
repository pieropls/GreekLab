// Timing benchmark of the engine calls used by the Price pages (price-spec.md 7,
// price-exotics-spec.md 8).
//
//   node scripts/price/bench.mjs
//
// Each call runs a few times after one warm-up run; the median is printed against its
// target, with "miss" when above it. The surface3d render target (browser) is measured on
// the page itself, not here.

import { solvePDE, solveBarrierPDE } from '../../assets/js/price-pde.js';
import { tree } from '../../assets/js/price-tree.js';
import { mcSurface, lsm, mcBarrier, mcAsian } from '../../assets/js/price-mc.js';
import { whatWorks, wwCell, wwKind, WW_METHODS, WW_PRODUCTS } from '../../assets/js/price-worker.js';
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

// Page 2 (price-exotics-spec.md 8), at the page's Reference case (T = 91 days).
const R2 = { ...R, T: 91 / 365 };
const DOWN = { ...R2, barrier: { H: 90, dir: 'down', knock: 'out', monitoring: 'continuous' } };
const DISPLAY2 = { S: DISPLAY.S, tau: Array.from({ length: 31 }, (_, j) => (1 + (j * 90) / 30) / 365) };
bench('PDE barrier continuous M = 200, N = 100, 41 x 31 display grid', 15, () => solveBarrierPDE(DOWN, { M: 200, N: 100, display: DISPLAY2 }));
bench('PDE barrier daily, M = 200, N = 182 (T = 91 days), 41 x 31 display grid', 25, () => solveBarrierPDE({ ...DOWN, barrier: { ...DOWN.barrier, monitoring: 'discrete', dates: 91 } }, { M: 200, N: 182, display: DISPLAY2 }));
bench('mcBarrier 2e4 paths, 91 steps, bridge', 100, () => mcBarrier(DOWN, { N: 20000, steps: 91, bridge: true }));
bench('mcAsian 1e5 paths, 50 dates, geometric control', 300, () => mcAsian({ ...R2, type: 'call' }, { N: 100000, dates: 50, control: 'geometric' }));

// What works where (page 2, section 01): the budget of each cell, calibrated to about 50 ms at
// the Reference case (time grows like M^2 for the PDE and N^2 for the tree, like the paths for
// Monte Carlo); printed as the BUDGET table to copy into assets/js/price-exotics.js. Then the
// whole table with that budget, and the arithmetic Asian reference (its own worker, in parallel).
const CELL_MS = 50;
const START = { pde: 200, tree: 400, mc: 20000, bridge: 20000, control: 20000 };
const ORDER = { pde: 2, tree: 2, mc: 1, bridge: 1, control: 1 };
const sig2 = (v) => Number(v.toPrecision(2));
const budget = {};
const calib = [];
for (const m of WW_METHODS) {
  for (const pr of WW_PRODUCTS) {
    if (wwKind(m, pr) !== 'cell') continue;
    const key = `${m}:${pr}`;
    if (m === 'tw') {
      budget[key] = 0;
      calib.push({ key, b: 0, ms: time(() => wwCell(m, pr, R2, 0), 3) });
      continue;
    }
    let b = key === 'mc:american' ? 3000 : START[m];
    let ms = 0;
    for (let k = 0; k < 4; k++) {
      ms = time(() => wwCell(m, pr, R2, b), 3);
      if (Math.abs(ms - CELL_MS) < 0.1 * CELL_MS) break;
      b = Math.max(2, sig2(b * (CELL_MS / ms) ** (1 / ORDER[m])));
    }
    budget[key] = b;
    calib.push({ key, b, ms: time(() => wwCell(m, pr, R2, b), 3) });
  }
}
console.log('What works where: budget per cell (about 50 ms at the Reference case)');
for (const c of calib) console.log(`  ${c.key.padEnd(22)} ${String(c.b).padStart(7)}   ${c.ms.toFixed(1)} ms`);
console.log(`export const BUDGET = ${JSON.stringify(budget)};\n`);
bench('What works where table (worker), with the budget above', 3000, () => whatWorks(R2, budget), 3);
bench('arithmetic Asian reference off the file, 1e6 paths, n 50 (its own worker)', 3000, () => mcAsian({ ...R2, type: 'call' }, { N: 1000000, dates: 50, control: 'geometric', seed: 12345 }), 1);

let misses = 0;
for (const { name, target, ms } of rows) {
  const miss = ms > target;
  if (miss) misses++;
  console.log(`${miss ? 'miss' : 'ok  '}  ${name}: ${ms.toFixed(2)} ms (target < ${target} ms)`);
}
console.log(`\n${rows.length - misses} of ${rows.length} targets met.`);
