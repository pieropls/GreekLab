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
//
// exotics-reference.json (page 2, price-exotics-spec.md 6), at the page's Reference case
// (S = K = 100, sigma 0.2, r 0.04, T = 91 days): the discretely monitored knock-out calls (down
// H = 90, up H = 120) for n in {5, 10, 20, 50, 91, 200, 500} by the PDE (M = 4000, N = 40 n,
// at least 8000, a multiple of n; Crank-Nicolson + Rannacher, smoothing on), each cross-checked
// by Monte Carlo on exactly n dates (10^6 paths; the script exits 1 beyond 3 standard errors).
// The Monte Carlo runs are split into chunks of 10^5 paths (seeds 1000 + k) on worker threads
// (scripts/price/thread.mjs, 14 at most); a chunked estimate is the mean of the chunks, its
// standard error sqrt(sum se_k^2) / chunks.
//
//   node scripts/price/build_reference.mjs --exotics    page 2 only (skips the page 1 files)

import { writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { cpus } from 'node:os';
import { solvePDE } from '../../assets/js/price-pde.js';

const OUT = new URL('../../_gen/price/', import.meta.url);
if (!existsSync(OUT)) mkdirSync(OUT);
const ONLY_EXOTICS = process.argv.includes('--exotics');
let failed = false;

const round = (v, d = 10) => (Number.isFinite(v) ? +v.toPrecision(d) : null);
const BASE = { S: 100, K: 100, sigma: 0.2, T: 0.25, type: 'put', style: 'american' };
const PDE = { M: 8000, N: 8000, theta: 0.5, rannacher: 2, exercise: 'brennan-schwartz', smoothing: 'average', width: 5 };
const CURVE_S = Array.from({ length: 81 }, (_, i) => 60 + i);
const BOUNDARY_TAU = Array.from({ length: 101 }, (_, j) => (j * BASE.T) / 100);
const LR_N = 10001;
const LR_TOL = 2e-4;

if (!ONLY_EXOTICS) {
let lrTree = null;
try {
  ({ tree: lrTree } = await import('../../assets/js/price-tree.js'));
} catch {
  lrTree = null; // price-02 adds the tree; until then the file carries no LR value
}

// The spec's two cases at T = 0.25 (used by the tests), and the same two at T = 91 days, the
// Reference case of the page's model bar (its T slider counts whole days).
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
} // page 1 files

// ---------------------------------------------------------------------------
// exotics-reference.json (page 2).

const { barrierPrice } = await import('../../assets/js/bs.js');
const THREADS = Math.max(1, Math.min(14, cpus().length - 1));
const CHUNK = 100000;

// A pool of worker threads; run(mod, fn, args) resolves with the result.
const threads = [];
const queue = [];
const waiting = new Map();
let nextId = 0;
function pump(th) {
  if (th.busy || !queue.length) return;
  const task = queue.shift();
  th.busy = true;
  waiting.set(task.id, { ...task, th });
  th.worker.postMessage({ id: task.id, mod: task.mod, fn: task.fn, args: task.args });
}
for (let k = 0; k < THREADS; k++) {
  const th = { worker: new Worker(new URL('./thread.mjs', import.meta.url)), busy: false };
  th.worker.on('message', ({ id, result, error }) => {
    const t = waiting.get(id);
    waiting.delete(id);
    th.busy = false;
    if (error) t.ko(new Error(error));
    else t.ok(result);
    pump(th);
  });
  threads.push(th);
}
const run = (mod, fn, ...args) => new Promise((ok, ko) => {
  queue.push({ id: ++nextId, mod, fn, args, ok, ko });
  for (const th of threads) pump(th);
});
// A Monte Carlo estimate of N paths in chunks of CHUNK (seeds 1000 + k), combined.
async function chunked(fn, p, opts, N) {
  const parts = await Promise.all(Array.from({ length: Math.ceil(N / CHUNK) }, (_, k) => run('mc', fn, p, { ...opts, N: CHUNK, seed: 1000 + k })));
  const price = parts.reduce((s, x) => s + x.price, 0) / parts.length;
  const se = Math.sqrt(parts.reduce((s, x) => s + x.se * x.se, 0)) / parts.length;
  return { price, se, paths: parts.length * CHUNK };
}

const CASE = { S: 100, K: 100, sigma: 0.2, r: 0.04, T: 91 / 365 };
const EXO_CALL = { ...CASE, type: 'call', style: 'european' };
const DATES = [5, 10, 20, 50, 91, 200, 500];
const BARRIER_PDE = { M: 4000, theta: 0.5, rannacher: 2, smoothing: 'average', width: 5, keep: 'last' };
const pdeSteps = (n) => n * Math.ceil(Math.max(40 * n, 8000) / n);
const t3 = Date.now();
const barriers = await Promise.all([['down', 90], ['up', 120]].map(async ([dir, H]) => {
  const discrete = await Promise.all(DATES.map(async (n) => {
    const p = { ...EXO_CALL, barrier: { H, dir, knock: 'out', monitoring: 'discrete', dates: n } };
    const [pde, mc] = await Promise.all([run('pde', 'solveBarrierPDE', p, { ...BARRIER_PDE, N: pdeSteps(n) }), chunked('mcBarrier', p, {}, 1e6)]);
    const z = (pde.price - mc.price) / mc.se;
    const ok = Math.abs(z) <= 3;
    console.log(`barrier ${dir} H ${H} n ${n}: PDE ${pde.mUsed} x ${pde.nUsed} ${pde.price.toFixed(6)}, Monte Carlo ${mc.price.toFixed(6)} +- ${mc.se.toFixed(6)} (z ${z.toFixed(2)})${ok ? '' : '  FAIL: beyond 3 se'}`);
    if (!ok) failed = true;
    return { n, price: round(pde.price), M: pde.mUsed, N: pde.nUsed, mc: { price: round(mc.price), se: round(mc.se, 6), paths: mc.paths } };
  }));
  return { dir, H, continuous: round(barrierPrice('call', CASE.S, CASE.K, H, CASE.T, CASE.sigma, CASE.r, dir, 'out')), discrete };
}));
console.log(`barriers: ${Date.now() - t3} ms on ${THREADS} threads`);

// The arithmetic Asian at the Reference case (n = 50), call and put: Monte Carlo with the
// geometric control, 10^7 paths.
const { turnbullWakeman, distinctAverages } = await import('../../assets/js/price-mc.js');
const ASIAN_DATES = 50;
const t4 = Date.now();
const asianRef = await Promise.all(['call', 'put'].map(async (type) => {
  const e = await chunked('mcAsian', { ...EXO_CALL, type }, { dates: ASIAN_DATES, control: 'geometric' }, 1e7);
  console.log(`asian ${type} n ${ASIAN_DATES}: ${e.price.toFixed(6)} +- ${e.se.toFixed(6)} (${e.paths} paths)`);
  return { type, price: round(e.price), se: round(e.se, 6), paths: e.paths };
}));
console.log(`asian reference: ${Date.now() - t4} ms`);

// The Turnbull-Wakeman error surface: 15 x 15 grid of sigma in [5%, 80%] and T in [1 month,
// 3 years], S = K = 100, r = 4%, weekly dates (n = round(52 T)); reference by Monte Carlo with
// the geometric control, 10^6 paths per point. Calls only: Turnbull-Wakeman and the reference
// satisfy C - P = e^{-rT}(M1 - K) with the same M1, so the put's error is the call's.
const TW_SIGMA = Array.from({ length: 15 }, (_, i) => round(0.05 + (0.75 * i) / 14, 12));
const TW_T = Array.from({ length: 15 }, (_, j) => round(1 / 12 + ((3 - 1 / 12) * j) / 14, 12));
const t5 = Date.now();
const twCells = await Promise.all(TW_T.flatMap((T) => TW_SIGMA.map(async (sigma) => {
  const p = { S: 100, K: 100, r: 0.04, sigma, T, type: 'call', style: 'european' };
  const n = Math.max(1, Math.round(52 * T));
  const e = await chunked('mcAsian', p, { dates: n, control: 'geometric' }, 1e6);
  return { n, tw: turnbullWakeman(p, n), ref: e.price, se: e.se };
})));
console.log(`Turnbull-Wakeman surface 15 x 15: largest |error| ${Math.max(...twCells.map((c) => Math.abs(c.tw - c.ref))).toFixed(4)}, largest se ${Math.max(...twCells.map((c) => c.se)).toFixed(5)} (${Date.now() - t5} ms)`);

const distinct = Array.from({ length: 20 }, (_, i) => distinctAverages(i + 1));
console.log(`distinct averages, N = 1..20: ${distinct.map((d) => d.averages).join(', ')}`);

const exoticsPath = new URL('exotics-reference.json', OUT);
const previous = existsSync(exoticsPath) ? JSON.parse(readFileSync(exoticsPath, 'utf8')) : {};
const exotics = {
  ...previous,
  note: 'References of the Price page 2 (price-exotics-spec.md 6), at the page Reference case. barriers: knock-out calls, the continuous closed form and the discretely monitored prices (PDE) with their Monte Carlo cross-check. asian: arithmetic average (n dates), Monte Carlo with the geometric control. turnbullWakeman: its error on (sigma, T) for the call (the put has the same error, by parity), rows T, columns sigma. distinctAverages: number of distinct arithmetic averages of a CRR tree with N steps.',
  case: CASE,
  method: { barrierPDE: { ...BARRIER_PDE, N: '40 n, at least 8000, a multiple of n' }, monteCarlo: { chunk: CHUNK, seeds: '1000 + k' } },
  barriers,
  asian: { dates: ASIAN_DATES, reference: asianRef },
  turnbullWakeman: {
    S: 100, K: 100, r: 0.04, datesPerYear: 52, paths: 1e6,
    sigma: TW_SIGMA, T: TW_T,
    n: twCells.map((c) => c.n),
    tw: twCells.map((c) => round(c.tw)),
    reference: twCells.map((c) => round(c.ref)),
    se: twCells.map((c) => round(c.se, 4)),
  },
  distinctAverages: { N: distinct.map((d) => d.N), averages: distinct.map((d) => d.averages), terminal: distinct.map((d) => d.terminal) },
};
writeFileSync(exoticsPath, JSON.stringify(exotics, null, 1) + '\n');
console.log('wrote _gen/price/exotics-reference.json');
for (const th of threads) th.worker.terminate();
if (failed) process.exit(1);
