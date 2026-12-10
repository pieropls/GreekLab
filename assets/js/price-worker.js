// Web Worker of the Price page (module worker): runs the tier 3 jobs off the main thread, so
// the page stays responsive (price-spec.md 6.4). Message in: {id, job, args}; messages out:
// {id, progress} when the job starts, then {id, result} (or {id, error}). The page keeps the
// latest id per mount and terminates a running worker when a newer job replaces it.
// whatWorks (page 2, section 01) is exported too, so that scripts/price/bench.mjs can time it
// and the page can read which cells apply (wwKind).

import { solvePDE, solveBarrierPDE } from './price-pde.js';
import { tree, boyleLauNs } from './price-tree.js';
import { barrierPrice, price as bsPrice } from './bs.js';
import {
  lsm, mcGreeksSweep, mcDeltaConvergence, mcHeston, mcSurface, mcEuropean,
  mcBarrier, mcBarrierBias, mcBarrierSurface, bgkPrice,
  mcAsian, mcAsianConvergence, mcGeometricCheck, geometricAsianDiscrete, turnbullWakeman,
} from './price-mc.js';

// Page 2: the discrete (daily) barrier reference, PDE M = 1500, N about 4000 (a multiple of n).
const DISCRETE_REF = { M: 1500, theta: 0.5, rannacher: 2, smoothing: 'average' };
const discreteSteps = (n) => n * Math.ceil(Math.max(4000, 8 * n) / n);
const closedBarrier = (p) => barrierPrice(p.type, p.S, p.K, p.barrier.H, p.T, p.sigma, p.r, p.barrier.dir, 'out');

// ---------------------------------------------------------------------------
// Page 2, section 01: what works where (price-exotics-spec.md 5.2). Rows are methods, columns
// products; each applicable cell prices the product with the method on its budget (the
// parameters of the table BUDGET in price-exotics.js, about 50 ms each at the Reference case)
// and is compared with the product's reference: Black-Scholes, the PDE 2000 x 2000 for the
// American put, the closed forms for the continuous barriers (H 90 and 120) and the geometric
// Asian (n = 50). The arithmetic Asian's reference (Monte Carlo with the geometric control) comes
// from the file or from its own job. Cells: {price, se?, ms}, or {na: true}, {breaks: true},
// {vecer: true} (the one-dimensional PDE of Vecer, cited, not implemented).
export const WW_PRODUCTS = ['call', 'american', 'down', 'up', 'geometric', 'arithmetic'];
export const WW_METHODS = ['pde', 'tree', 'mc', 'bridge', 'control', 'tw'];
export const WW_DATES = 50;
const WW_H = { down: 90, up: 120 };
// What each method can price: a function of (budget, products) giving the cell, or a mark.
const WW_CELLS = {
  pde: {
    call: (b, x) => solvePDE(x.call, { M: b, N: Math.round(b / 2) }),
    american: (b, x) => solvePDE(x.american, { M: b, N: Math.round(b / 2) }),
    down: (b, x) => solveBarrierPDE(x.down, { M: b, N: Math.round(b / 2), keep: 'last' }),
    up: (b, x) => solveBarrierPDE(x.up, { M: b, N: Math.round(b / 2), keep: 'last' }),
    geometric: 'na', arithmetic: 'vecer',
  },
  tree: {
    call: (b, x) => tree(x.call, { N: b, extended: false }),
    american: (b, x) => tree(x.american, { N: b, extended: false }),
    down: (b, x) => tree(x.down, { N: b }),
    up: (b, x) => tree(x.up, { N: b }),
    geometric: 'na', arithmetic: 'breaks',
  },
  mc: {
    call: (b, x) => mcEuropean(x.call, { N: b }),
    american: (b, x) => lsm(x.american, { paths: b, dates: 50 }),
    down: (b, x) => mcBarrier(x.down, { N: b, steps: x.daily }),
    up: (b, x) => mcBarrier(x.up, { N: b, steps: x.daily }),
    geometric: (b, x) => mcAsian(x.call, { N: b, dates: WW_DATES, average: 'geometric' }),
    arithmetic: (b, x) => mcAsian(x.call, { N: b, dates: WW_DATES }),
  },
  bridge: {
    call: 'na', american: 'na',
    down: (b, x) => mcBarrier(x.down, { N: b, steps: x.daily, bridge: true }),
    up: (b, x) => mcBarrier(x.up, { N: b, steps: x.daily, bridge: true }),
    geometric: 'na', arithmetic: 'na',
  },
  control: {
    call: 'na', american: 'na', down: 'na', up: 'na', geometric: 'na',
    arithmetic: (b, x) => mcAsian(x.call, { N: b, dates: WW_DATES, control: 'geometric' }),
  },
  tw: {
    call: 'na', american: 'na', down: 'na', up: 'na', geometric: 'na',
    arithmetic: (b, x) => ({ price: turnbullWakeman(x.call, WW_DATES) }),
  },
};
export const wwKind = (method, product) => (typeof WW_CELLS[method][product] === 'function' ? 'cell' : WW_CELLS[method][product]);
// One cell, timed.
export function wwCell(method, product, p, budget) {
  const x = wwProducts(p);
  const t0 = performance.now();
  const res = WW_CELLS[method][product](budget, x);
  return { price: res.price, se: res.se, ms: performance.now() - t0 };
}
function wwProducts(p) {
  const call = { S: p.S, K: p.K, T: p.T, sigma: p.sigma, r: p.r, type: 'call', style: 'european' };
  const bar = (dir) => ({ ...call, barrier: { H: WW_H[dir], dir, knock: 'out', monitoring: 'continuous' } });
  return { call, american: { ...call, type: 'put', style: 'american' }, down: bar('down'), up: bar('up'), daily: Math.max(1, Math.round(p.T * 365)) };
}
export function whatWorks(p, budget) {
  const x = wwProducts(p);
  const ref = {
    call: bsPrice('call', p.S, p.K, p.T, p.sigma, p.r),
    american: solvePDE(x.american, { M: 2000, N: 2000, theta: 0.5, rannacher: 2, exercise: 'brennan-schwartz' }).price,
    down: closedBarrier(x.down),
    up: closedBarrier(x.up),
    geometric: geometricAsianDiscrete(x.call, WW_DATES),
    arithmetic: null,
  };
  const cells = {};
  for (const m of WW_METHODS) {
    cells[m] = {};
    for (const pr of WW_PRODUCTS) {
      const kind = wwKind(m, pr);
      cells[m][pr] = kind === 'cell' ? wwCell(m, pr, p, budget[`${m}:${pr}`]) : { [kind]: true };
    }
  }
  return { ref, cells, H: WW_H, dates: WW_DATES, daily: x.daily };
}

const JOBS = {
  // The American put reference off the reference parameters: PDE 2000 x 2000 (Brennan-
  // Schwartz, Crank-Nicolson, Rannacher 2), on the page's display grid, plus a gamma slice.
  americanReference({ p, display, slice }) {
    const opts = { M: 2000, N: 2000, theta: 0.5, rannacher: 2, exercise: 'brennan-schwartz' };
    const res = solvePDE(p, { ...opts, display });
    const sl = slice ? solvePDE(p, { ...opts, display: slice }) : null;
    const step = Math.max(1, Math.floor(res.tau.length / 400));
    const bt = [];
    const bs = [];
    for (let n = 0; n < res.tau.length; n += step) {
      bt.push(res.tau[n]);
      bs.push(res.boundary[n]);
    }
    return {
      price: res.price, delta: res.delta, gamma: res.gamma, theta: res.theta,
      surface: { S: res.surface.S, tau: res.surface.tau, V: res.surface.V, gamma: res.surface.gamma },
      boundary: { tau: bt, S: bs },
      slice: sl ? { S: sl.surface.S, gamma: sl.surface.gamma, V: sl.surface.V } : null,
    };
  },
  lsm: (args) => lsm(args.p, args.opts),
  mcGreeksSweep: (args) => mcGreeksSweep(args.p, args.opts),
  mcDeltaConvergence: (args) => mcDeltaConvergence(args.p, args.opts),
  mcHeston: (args) => mcHeston(args.p, args.heston, args.opts),
  mcSurface: (args) => mcSurface(args.p, args.opts),

  // Page 2, barriers (price-exotics-spec.md 5.3).
  // The Monte Carlo surface (plain, daily steps) and the same estimator at S.
  barrierSurfaceMC({ p, opts }) {
    const s = mcBarrierSurface(p, opts);
    const at = mcBarrier(p, { N: opts.N, seed: opts.seed, steps: Math.max(1, Math.round(p.T * 365)) });
    return { ...s, price: at.price, se: at.se };
  },
  // The daily reference on a display grid, and its price at S.
  barrierReference({ p, display }) {
    const res = solveBarrierPDE(p, { ...DISCRETE_REF, N: discreteSteps(p.barrier.dates), display });
    return { price: res.price, V: res.surface.V, M: res.mUsed, N: res.nUsed };
  },
  // Signed error of the CRR tree for every N in [lo, hi], and at the Boyle-Lau N*.
  barrierZigzag({ p, lo = 50, hi = 500 }) {
    const cf = closedBarrier(p);
    const N = [];
    const err = [];
    for (let n = lo; n <= hi; n++) {
      N.push(n);
      err.push(tree(p, { N: n }).price - cf);
    }
    const aligned = boyleLauNs(p, lo, hi);
    return { N, err, aligned, alignedErr: aligned.map((n) => err[n - lo]), closed: cf };
  },
  barrierBias: (args) => ({ ...mcBarrierBias(args.p, args.opts), closed: closedBarrier(args.p) }),
  // Price against the number of monitoring dates: PDE reference (unless given), Monte Carlo on
  // exactly n dates, BGK; and the continuous closed form.
  barrierDiscrete({ p, ns, N = 100000, seed = 7, reference = null }) {
    const rows = ns.map((n, i) => {
      const q = { ...p, barrier: { ...p.barrier, monitoring: 'discrete', dates: n } };
      const ref = reference ? reference[i] : solveBarrierPDE(q, { ...DISCRETE_REF, N: discreteSteps(n), keep: 'last' }).price;
      const mc = mcBarrier(q, { N, seed, control: 'vanilla' });
      return { n, reference: ref, mc: mc.price, se: mc.se, bgk: bgkPrice(q) };
    });
    return { rows, closed: closedBarrier(p), N };
  },

  // Page 2, Asians (price-exotics-spec.md 5.4). The running estimates (plain and control), and
  // the four estimators at N = 1e5 (one small warm-up run each, then one timed run).
  asianMC({ p, opts }) {
    const conv = mcAsianConvergence(p, opts);
    const variants = [['plain', {}], ['antithetic', { antithetic: true }], ['geometric control', { control: 'geometric' }], ['both', { antithetic: true, control: 'geometric' }]];
    const base = { seed: opts.seed, dates: opts.dates };
    for (const [, o] of variants) mcAsian(p, { ...base, N: 2000, ...o });
    const runs = variants.map(([name, o]) => {
      const t0 = performance.now();
      const e = mcAsian(p, { ...base, N: 100000, ...o });
      return { name, price: e.price, se: e.se, variancePerPayoff: e.variancePerPayoff, ms: Math.max(performance.now() - t0, 0.01) };
    });
    return { conv, runs };
  },
  // The arithmetic reference off the file's case: 1e6 paths with the geometric control (its own seed).
  asianReference: ({ p, dates }) => mcAsian(p, { N: 1000000, dates, control: 'geometric', seed: 12345 }),
  geometricCheck: (args) => mcGeometricCheck(args.p, args.opts),
  whatWorks: ({ p, budget }) => whatWorks(p, budget),
};

// In a worker only (Node and the page import this file for whatWorks and wwKind).
if (typeof WorkerGlobalScope !== 'undefined') self.onmessage = ({ data }) => {
  const { id, job, args } = data;
  self.postMessage({ id, progress: 'computing' });
  try {
    const t0 = performance.now();
    const result = JOBS[job](args);
    self.postMessage({ id, result, ms: performance.now() - t0 });
  } catch (e) {
    self.postMessage({ id, error: String(e && e.message ? e.message : e) });
  }
};
