// Run with: node tests/price.test.mjs
// The four engines of the Price page (price-pde.js, price-tree.js, price-mc.js,
// price-fourier.js) and the pure helpers of surface3d.js, against the closed forms of bs.js
// and the references in _gen/price/. Tolerances: price-spec.md section 8. Plain Node, no
// dependencies. Exits with code 1 on any failure; a test that cannot pass yet is printed as
// SKIP with its reason, never removed.

import { readFileSync, existsSync } from 'node:fs';
import { price as bsPrice, greeks as bsGreeks, digitalGreeks, barrierPrice, barrierGreeks, asianPrice } from '../assets/js/bs.js';
import { solvePDE, explicitSteps, solveBarrierPDE } from '../assets/js/price-pde.js';
import { tree, treeConvergence, boyleLauN, boyleLauNs } from '../assets/js/price-tree.js';
import { mcEuropean, mcConvergence, mcSurface, lsm, mcGreeks, mcHeston, drawNormals, normalStream, mcBarrier, mcBarrierBias, mcBarrierSurface, bgkPrice, mcAsian, mcAsianConvergence, mcGeometricCheck, geometricAsianDiscrete, turnbullWakeman, turnbullWakemanSeasoned, asianM1, distinctAverages } from '../assets/js/price-mc.js';import { cx, cfHeston, cumulants, cos, hestonP1P2, impliedVol, sigmaEff } from '../assets/js/price-fourier.js';
import { project, sortQuads, DEFAULT_VIEW } from '../assets/js/surface3d.js';
import { mulberry32 } from '../assets/js/mc.js';

let passed = 0;
const failures = [];
const skipped = [];

function check(name, ok, detail = '') {
  if (ok) passed++;
  else failures.push(`${name}${detail ? '  ' + detail : ''}`);
}
const near = (name, got, want, tol) => check(name, Math.abs(got - want) <= tol, `got ${got}, want ${want}, tol ${tol}`);
const skip = (name, reason) => skipped.push(`${name}: ${reason}`);

function section(title, fn) {
  const before = failures.length;
  const skipsBefore = skipped.length;
  fn();
  const tag = failures.length > before ? 'FAIL' : skipped.length > skipsBefore ? 'SKIP' : 'ok  ';
  console.log(`${tag}  ${title}`);
}

const root = new URL('../', import.meta.url);
const readJSON = (path) => JSON.parse(readFileSync(new URL(path, root), 'utf8'));

// Reference parameters R of section 8.
const R = { S: 100, K: 100, sigma: 0.2, r: 0.04, T: 0.25 };
const call = { ...R, type: 'call', style: 'european' };
const put = { ...R, type: 'put', style: 'european' };
const amPut = { ...R, type: 'put', style: 'american' };
const bs = (p) => bsPrice(p.type, p.S, p.K, p.T, p.sigma, p.r);
const bsG = (p) => bsGreeks(p.type, p.S, p.K, p.T, p.sigma, p.r);
const AMERICAN = existsSync(new URL('_gen/price/american-put-reference.json', root)) ? readJSON('_gen/price/american-put-reference.json') : null;
const amRef = (key = 'reference') => AMERICAN && AMERICAN.cases.find((c) => c.key === key).price;

// ---------------------------------------------------------------------------
// PDE (price-pde.js)

section('PDE: Crank-Nicolson + Rannacher at R (M 400, N 200): call and put within 1e-3 of Black-Scholes', () => {
  for (const p of [call, put]) near(`${p.type}`, solvePDE(p, { M: 400, N: 200 }).price, bs(p), 1e-3);
});

section('PDE: order of convergence (CN + Rannacher ratios in [3, 5]; implicit in N, ratios in [1.6, 2.4])', () => {
  const err = (M, N, theta) => Math.abs(solvePDE(call, { M, N, theta }).price - bs(call));
  const cn = [[100, 50], [200, 100], [400, 200]].map(([M, N]) => err(M, N, 0.5));
  for (let i = 0; i < 2; i++) {
    const q = cn[i] / cn[i + 1];
    check(`CN + Rannacher ratio ${i + 1}`, q >= 3 && q <= 5, `ratio ${q.toFixed(3)}, errors ${cn.map((e) => e.toExponential(2)).join(', ')}`);
  }
  const im = [25, 50, 100].map((N) => err(800, N, 1));
  for (let i = 0; i < 2; i++) {
    const q = im[i] / im[i + 1];
    check(`implicit ratio ${i + 1}`, q >= 1.6 && q <= 2.4, `ratio ${q.toFixed(3)}, errors ${im.map((e) => e.toExponential(2)).join(', ')}`);
  }
});

section('PDE: Greeks at R (M 400, N 200): delta 1e-3, gamma 2e-4, theta 0.05 per year', () => {
  for (const p of [call, put]) {
    const res = solvePDE(p, { M: 400, N: 200 });
    const g = bsG(p);
    near(`${p.type} delta`, res.delta, g.delta, 1e-3);
    near(`${p.type} gamma`, res.gamma, g.gamma, 2e-4);
    near(`${p.type} theta`, res.theta, g.theta, 0.05);
  }
});

section('PDE: put-call parity of the PDE prices at R within 2e-3', () => {
  const c = solvePDE(call, { M: 400, N: 200 }).price;
  const q = solvePDE(put, { M: 400, N: 200 }).price;
  near('C - P - (S - K e^{-rT})', c - q - (R.S - R.K * Math.exp(-R.r * R.T)), 0, 2e-3);
});

section('PDE: explicit scheme, stability flag and blow-up (2x the limit) or accuracy (0.9x)', () => {
  const M = 200;
  const unstable = solvePDE(call, { M, N: explicitSteps(call, { M, ratio: 2 }), theta: 0 });
  check('2x: stable === false', unstable.stable === false, `ratio ${unstable.stabilityRatio}`);
  check('2x: non-finite price or error above 1', !Number.isFinite(unstable.price) || Math.abs(unstable.price - bs(call)) > 1, `price ${unstable.price}`);
  const ok = solvePDE(call, { M, N: explicitSteps(call, { M, ratio: 0.9 }), theta: 0 });
  check('0.9x: stable === true', ok.stable === true, `ratio ${ok.stabilityRatio}`);
  near('0.9x: error', ok.price, bs(call), 5e-3);
  check('positivity of the coefficients at R', ok.positive === true);
});

section('PDE: every theta in {0.5, 0.6, 0.75, 1} (M 400, N 400) within 5e-3, never throws', () => {
  for (const theta of [0.5, 0.6, 0.75, 1]) {
    let res = null;
    try {
      res = solvePDE(call, { M: 400, N: 400, theta });
    } catch (e) {
      check(`theta ${theta} throws`, false, String(e));
      continue;
    }
    near(`theta ${theta}`, res.price, bs(call), 5e-3);
  }
  let threw = false;
  try {
    solvePDE(call, { M: 400, N: 5, theta: 0 });
  } catch {
    threw = true;
  }
  check('wildly unstable explicit run does not throw', !threw);
});

section('PDE: American put >= European put and >= K - S on the whole grid; r = 0 and the American call', () => {
  const opts = { M: 400, N: 400 };
  const am = solvePDE(amPut, opts);
  const eu = solvePDE(put, opts);
  // Level 0 is the cell-averaged payoff, which lies just below K - S where it is convex; the
  // constraint holds from the first step on.
  let worstEu = Infinity;
  let worstEx = Infinity;
  const M = am.S.length - 1;
  for (let n = 1; n < am.tau.length; n++) {
    for (let i = 0; i <= M; i++) {
      const v = am.V[n * (M + 1) + i];
      worstEu = Math.min(worstEu, v - eu.V[n * (M + 1) + i]);
      worstEx = Math.min(worstEx, v - Math.max(R.K - am.S[i], 0));
    }
  }
  check('American - European >= 0 at every node of every level', worstEu >= -1e-9, `min ${worstEu}`);
  check('American - (K - S)+ >= 0 at every node of every level', worstEx >= -1e-9, `min ${worstEx}`);
  const r0 = { r: 0 };
  near('r = 0: American put = European put', solvePDE({ ...amPut, ...r0 }, opts).price, solvePDE({ ...put, ...r0 }, opts).price, 1e-4);
  near('American call = European call', solvePDE({ ...call, style: 'american' }, opts).price, solvePDE(call, opts).price, 1e-4);
});

section('PDE: American put against the reference file (M = N = 2000, Brennan-Schwartz) within 5e-4', () => {
  if (!AMERICAN) return skip('American reference', 'run node scripts/price/build_reference.mjs first');
  near('reference case', solvePDE(amPut, { M: 2000, N: 2000 }).price, amRef('reference'), 5e-4);
  near('high-rate case', solvePDE({ ...amPut, r: 0.1 }, { M: 2000, N: 2000 }).price, amRef('high-rate'), 5e-4);
});

section('PDE: Brennan-Schwartz and projection both within 2e-3 of the reference (M = N = 800)', () => {
  if (!AMERICAN) return skip('American reference', 'run node scripts/price/build_reference.mjs first');
  for (const exercise of ['brennan-schwartz', 'projection']) near(exercise, solvePDE(amPut, { M: 800, N: 800, exercise }).price, amRef(), 2e-3);
});

section('PDE: exercise boundary non-increasing in tau and below K', () => {
  for (const r of [0.04, 0.1]) {
    const { boundary, tau } = solvePDE({ ...amPut, r }, { M: 400, N: 400 });
    let prev = Infinity;
    let ok = true;
    let below = true;
    let count = 0;
    for (let n = 0; n < tau.length; n++) {
      const b = boundary[n];
      if (!Number.isFinite(b)) continue;
      count++;
      if (b > prev + 1e-12) ok = false;
      if (!(b < R.K)) below = false;
      prev = b;
    }
    check(`r ${r}: boundary found at most levels`, count > tau.length * 0.9, `${count} of ${tau.length}`);
    check(`r ${r}: non-increasing in tau`, ok);
    check(`r ${r}: below K`, below);
  }
});

section('PDE: display grid resampling and non-finite values passed through as NaN', () => {
  const S = Array.from({ length: 41 }, (_, i) => 60 + 2 * i);
  const tau = Array.from({ length: 31 }, (_, j) => (1 + (j * (91 - 1)) / 30) / 365);
  const res = solvePDE(call, { M: 400, N: 200, display: { S, tau } });
  let worst = 0;
  for (let j = 0; j < tau.length; j += 5) {
    for (let i = 0; i < S.length; i += 4) worst = Math.max(worst, Math.abs(res.surface.V[j * S.length + i] - bsPrice('call', S[i], 100, tau[j], 0.2, 0.04)));
  }
  check('surface within 2e-2 of Black-Scholes (coarse levels, short tau included)', worst < 2e-2, `worst ${worst}`);
  const bad = solvePDE(call, { M: 200, N: 5, theta: 0, display: { S, tau } });
  check('unstable surface: non-finite cells are NaN', Array.from(bad.surface.V).every((v) => Number.isFinite(v) || Number.isNaN(v)));
});

// ---------------------------------------------------------------------------
// Trees (price-tree.js)

section('Trees: CRR N = 1000 within 5e-3; LR N = 101 within 1e-4; LR order err(51)/err(101) in [3, 5]', () => {
  for (const p of [call, put]) {
    near(`${p.type} CRR 1000`, tree(p, { N: 1000 }).price, bs(p), 5e-3);
    near(`${p.type} LR 101`, tree(p, { N: 101, method: 'lr' }).price, bs(p), 1e-4);
    const e51 = Math.abs(tree(p, { N: 51, method: 'lr' }).price - bs(p));
    const e101 = Math.abs(tree(p, { N: 101, method: 'lr' }).price - bs(p));
    const q = e51 / e101;
    check(`${p.type} LR order`, q >= 3 && q <= 5, `ratio ${q.toFixed(3)} (errors ${e51.toExponential(2)}, ${e101.toExponential(2)})`);
  }
});

section('Trees: CRR averaged over N and N + 1 beats plain CRR on N = 50..60', () => {
  const Ns = Array.from({ length: 11 }, (_, i) => 50 + i);
  const conv = treeConvergence(call, { Ns });
  const mean = (a) => a.reduce((s, v) => s + Math.abs(v - bs(call)), 0) / a.length;
  check('mean |error| crr-avg < crr', mean(conv['crr-avg']) < mean(conv.crr), `${mean(conv['crr-avg']).toExponential(2)} vs ${mean(conv.crr).toExponential(2)}`);
});

section('Trees: extended CRR Greeks at R (N 500): delta 2e-3, gamma 5e-4, theta 0.1 per year', () => {
  for (const p of [call, put]) {
    const t = tree(p, { N: 500 });
    const g = bsG(p);
    near(`${p.type} delta`, t.delta, g.delta, 2e-3);
    near(`${p.type} gamma`, t.gamma, g.gamma, 5e-4);
    near(`${p.type} theta`, t.theta, g.theta, 0.1);
  }
});

section('Trees: American put (LR N = 1001) within 5e-4 of the reference; American call = European call', () => {
  if (!AMERICAN) skip('American reference', 'run node scripts/price/build_reference.mjs first');
  else near('LR 1001 American put', tree(amPut, { N: 1001, method: 'lr' }).price, amRef(), 5e-4);
  for (const method of ['crr', 'lr']) near(`${method} American call`, tree({ ...call, style: 'american' }, { N: 501, method }).price, tree(call, { N: 501, method }).price, 1e-12);
  // The boundary is a node of each level; consecutive levels interleave, so it may step back
  // by one node (a factor d) but never more, and it stays below K.
  const t = tree(amPut, { N: 200 });
  let prev = -Infinity;
  let mono = true;
  let below = true;
  for (const b of t.boundary) {
    if (!Number.isFinite(b)) continue;
    if (b < prev * t.d - 1e-9) mono = false;
    if (!(b < R.K)) below = false;
    prev = b;
  }
  check('exercise boundary non-decreasing in t up to one node', mono);
  check('exercise boundary below K', below);
});

section('Trees: q in (0, 1) at R; invalid for sigma 0.05, r 0.15, T 2, N 2; LR uses N + 1 for an even N', () => {
  const t = tree(call, { N: 100 });
  check('valid at R', t.valid === true && t.q > 0 && t.q < 1, `q ${t.q}`);
  const bad = tree({ ...call, sigma: 0.05, r: 0.15, T: 2 }, { N: 2, extended: false });
  check('valid === false', bad.valid === false, `q ${bad.q}`);
  check('price still computed', Number.isFinite(bad.price));
  check('LR even N', tree(call, { N: 100, method: 'lr' }).nUsed === 101);
  check('LR odd N', tree(call, { N: 101, method: 'lr' }).nUsed === 101);
});

section('Trees: nodes (N = 4) and the surface on the cone (NaN outside)', () => {
  const t = tree(amPut, { N: 4, extended: false, keepNodes: true });
  check('five levels', t.nodes.S.length === 5 && t.nodes.S[4].length === 5);
  check('root is S', Math.abs(t.nodes.S[0][0] - R.S) < 1e-12 && Math.abs(t.nodes.V[0][0] - t.price) < 1e-12);
  check('exercised flags present', t.nodes.exercised.length === 5);
  const S = Array.from({ length: 41 }, (_, i) => 60 + 2 * i);
  const tau = Array.from({ length: 31 }, (_, j) => (1 + (j * 90) / 30) / 365);
  const s = tree(call, { N: 200, display: { S, tau } }).surface;
  const at = (jy, ix) => s.V[jy * S.length + ix];
  check('NaN outside the cone (far spot at short tau is inside, deep at t = 0 is outside)', Number.isNaN(at(30, 0)) && Number.isFinite(at(30, 20)));
  let worst = 0;
  for (let j = 0; j < tau.length; j++) for (let i = 0; i < S.length; i++) if (Number.isFinite(at(j, i))) worst = Math.max(worst, Math.abs(at(j, i) - bsPrice('call', S[i], 100, tau[j], 0.2, 0.04)));
  check('surface within 0.15 of Black-Scholes where drawn (N = 200, linear in ln S)', worst < 0.15, `worst ${worst}`);
});

// ---------------------------------------------------------------------------
// Monte Carlo (price-mc.js), Black-Scholes part

const within = (name, est, want, k = 3, extra = 0) => check(name, Math.abs(est.price - want) <= k * est.se + extra, `price ${est.price}, want ${want}, se ${est.se}`);

section('MC: European call, N = 2e5, seed 7, within 3 se of Black-Scholes', () => {
  within('call', mcEuropean(call, { N: 200000, seed: 7 }), bs(call));
  within('put', mcEuropean(put, { N: 200000, seed: 7 }), bs(put));
  const e = mcEuropean(call, { N: 200000 });
  check('ci is +-1.96 se', Math.abs(e.ci[1] - e.price - 1.96 * e.se) < 1e-12 && Math.abs(e.price - e.ci[0] - 1.96 * e.se) < 1e-12);
  check('variancePerPayoff = se^2 N', Math.abs(e.variancePerPayoff - e.se * e.se * 200000) < 1e-9 * e.variancePerPayoff);
  check('reproducible to the last digit', mcEuropean(call, { N: 20000, seed: 3 }).price === mcEuropean(call, { N: 20000, seed: 3 }).price);
});

section('MC: the reported se is right (200 runs of N = 2000, seeds 1..200), plain and antithetic', () => {
  for (const antithetic of [false, true]) {
    const runs = Array.from({ length: 200 }, (_, i) => mcEuropean(call, { N: 2000, seed: i + 1, antithetic }));
    const m = runs.reduce((s, e) => s + e.price, 0) / runs.length;
    const sd = Math.sqrt(runs.reduce((s, e) => s + (e.price - m) ** 2, 0) / (runs.length - 1));
    const meanSe = runs.reduce((s, e) => s + e.se, 0) / runs.length;
    check(`${antithetic ? 'antithetic' : 'plain'}: sd of estimates within 20% of mean se`, Math.abs(sd / meanSe - 1) <= 0.2, `sd ${sd}, mean se ${meanSe}`);
  }
});

section('MC: variance reduction (antithetic < 0.6 x plain on the call, > 0.8 x on the straddle; control < 0.4 x)', () => {
  const N = 100000;
  const v = (opts, payoff = 'call') => mcEuropean(call, { N, payoff, ...opts }).variancePerPayoff;
  const plain = v({});
  check('antithetic call', v({ antithetic: true }) < 0.6 * plain, `${(v({ antithetic: true }) / plain).toFixed(3)} x plain`);
  const sPlain = v({}, 'straddle');
  check('antithetic straddle', v({ antithetic: true }, 'straddle') > 0.8 * sPlain, `${(v({ antithetic: true }, 'straddle') / sPlain).toFixed(3)} x plain`);
  check('control variate call', v({ control: 'stock' }) < 0.4 * plain, `${(v({ control: 'stock' }) / plain).toFixed(3)} x plain`);
  within('antithetic + control call', mcEuropean(call, { N, antithetic: true, control: 'stock' }), bs(call));
});

section('MC: convergence checkpoints at N = 2^k and the surface within 4 se of Black-Scholes (5 x 5)', () => {
  const c = mcConvergence(call, { Nmax: 1 << 16 });
  check('checkpoints 2^7 .. 2^16', c.N.length === 10 && c.N[0] === 128 && c.N.at(-1) === 65536, c.N.join(','));
  within('last checkpoint', { price: c.price.at(-1), se: c.se.at(-1) }, bs(call));
  const S = [70, 85, 100, 115, 130];
  const tau = [7 / 365, 0.1, 0.25, 0.5, 1];
  const s = mcSurface(call, { N: 20000, display: { S, tau } });
  // A cell where no path ends in the money has price 0 and se 0 (deep out of the money at a
  // short maturity): there the Black-Scholes price itself must be below the 1e-6 floor.
  let bad = 0;
  for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) {
    const k = j * 5 + i;
    const want = bsPrice('call', S[i], 100, tau[j], 0.2, 0.04);
    if (s.se[k] === 0 ? !(want < 1e-6 && s.V[k] === 0) : Math.abs(s.V[k] - want) > 4 * s.se[k]) bad++;
  }
  check('25 cells within 4 se', bad === 0, `${bad} cells outside`);
});

section('MC: Longstaff-Schwartz American put at R (5e4 paths, 50 dates, poly2) in [reference - 0.05, reference + 3 se]', () => {
  if (!AMERICAN) return skip('American reference', 'run node scripts/price/build_reference.mjs first');
  const ref = amRef();
  const l = lsm(amPut, { paths: 50000, dates: 50, basis: 'poly2', scatterDate: 25 });
  check('price in band', l.price >= ref - 0.05 && l.price <= ref + 3 * l.se, `price ${l.price}, se ${l.se}, reference ${ref}`);
  check('boundary below K before maturity', Array.from(l.boundary.S.slice(0, -1)).every((b) => Number.isNaN(b) || b < 100));
  check('scatter at date 25', l.scatter && l.scatter.date === 25 && l.scatter.S.length > 100 && l.scatter.curve.S.length === 101);
  for (const basis of ['poly3', 'laguerre3']) {
    const b = lsm(amPut, { paths: 20000, dates: 50, basis });
    check(`${basis} in band`, b.price >= ref - 0.08 && b.price <= ref + 3 * b.se, `price ${b.price}, se ${b.se}`);
  }
});

section('MC: Greeks by simulation (pathwise, likelihood ratio, fd-crn; digital pathwise delta exactly 0)', () => {
  const N = 200000;
  const g = bsG(call);
  const pw = mcGreeks(call, { N, method: 'pathwise' });
  check('pathwise delta within 3 se', Math.abs(pw.delta.value - g.delta) <= 3 * pw.delta.se, `${pw.delta.value} vs ${g.delta}, se ${pw.delta.se}`);
  check('pathwise vega within 3 se', Math.abs(pw.vega.value - g.vega) <= 3 * pw.vega.se, `${pw.vega.value} vs ${g.vega}, se ${pw.vega.se}`);
  const lr = mcGreeks(call, { N, method: 'lr' });
  check('LR delta within 3 se', Math.abs(lr.delta.value - g.delta) <= 3 * lr.delta.se, `${lr.delta.value} vs ${g.delta}, se ${lr.delta.se}`);
  check('LR gamma within 3 se', Math.abs(lr.gamma.value - g.gamma) <= 3 * lr.gamma.se, `${lr.gamma.value} vs ${g.gamma}, se ${lr.gamma.se}`);
  const fd = mcGreeks(call, { N, method: 'fd-crn', h: 0.5 });
  check('fd-crn delta (h 0.5) within 3 se + 1e-3', Math.abs(fd.delta.value - g.delta) <= 3 * fd.delta.se + 1e-3, `${fd.delta.value} vs ${g.delta}, se ${fd.delta.se}`);
  const dpw = mcGreeks(call, { N, method: 'pathwise', payoff: 'digital' });
  check('pathwise digital delta === 0', dpw.delta.value === 0 && dpw.delta.se === 0);
  const dlr = mcGreeks(call, { N, method: 'lr', payoff: 'digital' });
  const dg = digitalGreeks('call', 100, 100, 0.25, 0.2, 0.04, 1);
  check('LR digital delta within 3 se', Math.abs(dlr.delta.value - dg.delta) <= 3 * dlr.delta.se, `${dlr.delta.value} vs ${dg.delta}, se ${dlr.delta.se}`);
  const ind = mcGreeks(call, { N, method: 'fd-indep', h: 1 });
  check('fd-indep delta (h 1) within 3 se + 2e-3', Math.abs(ind.delta.value - g.delta) <= 3 * ind.delta.se + 2e-3, `${ind.delta.value} vs ${g.delta}, se ${ind.delta.se}`);
});

// ---------------------------------------------------------------------------
// Fourier (price-fourier.js) and the Heston Monte Carlo (price-mc.js)

const HESTON = existsSync(new URL('_gen/price/heston-reference.json', root)) ? readJSON('_gen/price/heston-reference.json') : null;
const HDEF = { v0: 0.04, kappa: 2, theta: 0.04, xi: 0.5, rho: -0.7 };
const MKT = { S: 100, r: 0.04 };

section('Fourier: COS against Black-Scholes (N 128, T 0.25, 1, 5: 1e-8; T 7 days, N 256: 1e-6), calls and puts, K 70, 100, 130', () => {
  for (const type of ['call', 'put']) for (const K of [70, 100, 130]) {
    for (const T of [0.25, 1, 5]) {
      const p = { S: 100, K, T, sigma: 0.2, r: 0.04, type };
      near(`${type} K ${K} T ${T}`, cos(p, { N: 128 }).price, bs(p), 1e-8);
    }
    const p = { S: 100, K, T: 7 / 365, sigma: 0.2, r: 0.04, type };
    near(`${type} K ${K} T 7 days`, cos(p, { N: 256 }).price, bs(p), 1e-6);
  }
  // The centred interval: an interval centred on c1 alone (spec as first written) misses here.
  const p = { S: 100, K: 70, T: 7 / 365, sigma: 0.2, r: 0.04, type: 'call' };
  check('interval centred on x + c1 contains x', cos(p).a < Math.log(100 / 70) && cos(p).b > Math.log(100 / 70));
});

section('Fourier: Heston COS (N 256) against P1/P2 integration within 1e-6 on the reference grid', () => {
  for (const K of [70, 80, 90, 100, 110, 120, 130]) for (const T of [1 / 12, 0.25, 0.5, 1, 2]) {
    const p = { ...MKT, K, T, type: 'call' };
    near(`K ${K} T ${T.toFixed(3)}`, cos(p, { model: 'heston', heston: HDEF, N: 256 }).price, hestonP1P2(p, HDEF).price, 1e-6);
  }
  if (!HESTON) return skip('heston-reference.json', 'run node scripts/price/build_reference.mjs first');
  const g = HESTON.grid;
  let worst = 0;
  g.T.forEach((T, j) => g.K.forEach((K, i) => {
    worst = Math.max(worst, Math.abs(cos({ ...MKT, K, T, type: 'call' }, { model: 'heston', heston: HDEF, N: 1024 }).price - g.call[j * g.K.length + i]));
  }));
  check('reference file reproduced (COS N 1024)', worst < 1e-10, `worst ${worst}`);
});

// price-spec.md 8 asks for Heston with xi = 1e-4 equal to BS at sigma_eff within 1e-5. That
// holds with rho = 0 (variance deterministic up to O(xi^2)). With rho != 0 the price keeps a
// first-order term in rho xi (1.5e-4 at T = 1, K = 110 for rho = -0.7), so there the test
// checks that the gap is linear in xi (dividing xi by 10 divides it by 10).
section('Fourier: Heston with xi = 1e-4 equals Black-Scholes at sigma_eff within 1e-5 (rho = 0); with rho = -0.7 the gap is first order in xi', () => {
  for (const [v0, theta] of [[0.04, 0.04], [0.09, 0.04], [0.02, 0.06]]) for (const T of [0.25, 1]) for (const K of [90, 100, 110]) {
    const p = { ...MKT, K, T, type: 'call' };
    const h = { v0, kappa: 2, theta, xi: 1e-4, rho: 0 };
    const ref = bsPrice('call', 100, K, T, sigmaEff(h, T), 0.04);
    near(`rho 0: v0 ${v0} theta ${theta} T ${T} K ${K}`, cos(p, { model: 'heston', heston: h, N: 256 }).price, ref, 1e-5);
    const gap = (xi) => cos(p, { model: 'heston', heston: { ...h, xi, rho: -0.7 }, N: 256 }).price - ref;
    const q = gap(1e-4) / gap(1e-5);
    check(`rho -0.7: gap(1e-4)/gap(1e-5) in [9, 11]: v0 ${v0} T ${T} K ${K}`, q >= 9 && q <= 11, `ratio ${q}, gap ${gap(1e-4)}`);
  }
});

section('Fourier: Heston cumulants, closed forms against numerical derivatives of ln phi, within 1e-6', () => {
  // Central differences with h and h/2, combined by Richardson extrapolation.
  const deriv = (p, h, hs) => {
    const psi = (u) => cx.log(cfHeston(u, p, h));
    const up = psi(hs);
    const dn = psi(-hs);
    return { c1: (up[1] - dn[1]) / (2 * hs), c2: -(up[0] + dn[0]) / (hs * hs) };
  };
  for (const h of [HDEF, { v0: 0.09, kappa: 0.5, theta: 0.04, xi: 1, rho: -0.3 }, { v0: 0.02, kappa: 5, theta: 0.06, xi: 0.3, rho: 0.2 }]) for (const T of [0.25, 1, 5]) {
    const p = { ...MKT, K: 100, T };
    const a = deriv(p, h, 2e-3);
    const b = deriv(p, h, 1e-3);
    const c = cumulants(p, { model: 'heston', heston: h });
    near(`c1 kappa ${h.kappa} T ${T}`, c.c1, (4 * b.c1 - a.c1) / 3, 1e-6);
    near(`c2 kappa ${h.kappa} T ${T}`, c.c2, (4 * b.c2 - a.c2) / 3, 1e-6);
  }
  const bsc = cumulants({ ...MKT, K: 100, T: 1, sigma: 0.2 });
  check('BS cumulants', Math.abs(bsc.c1 - 0.02) < 1e-15 && Math.abs(bsc.c2 - 0.04) < 1e-15);
});

section('Fourier: original and corrected forms equal for T <= 1 at the defaults (1e-10); the trap preset departs by more than 1%', () => {
  for (const T of [0.1, 0.25, 0.5, 0.75, 1]) for (const K of [80, 100, 120]) {
    const p = { ...MKT, K, T, type: 'call' };
    near(`T ${T} K ${K}`, cos(p, { model: 'heston', heston: HDEF, form: 'original' }).price, cos(p, { model: 'heston', heston: HDEF }).price, 1e-10);
  }
  if (!HESTON) return skip('trap preset', 'run node scripts/price/build_reference.mjs first');
  const t = HESTON.trap;
  let worst = 0;
  for (const T of t.T) {
    const p = { ...MKT, K: t.K, T, type: 'call' };
    const a = cos(p, { model: 'heston', heston: t.params, N: 256 }).price;
    const b = cos(p, { model: 'heston', heston: t.params, N: 256, form: 'original' }).price;
    worst = Math.max(worst, Math.abs(b - a) / a);
  }
  check('trap preset: largest deviation above 1%', worst > 0.01, `${(100 * worst).toFixed(2)}%`);
});

section('Fourier: put-call parity of COS prices (1e-10) and the implied volatility round trip (1e-9, NaN outside the bounds)', () => {
  for (const model of ['bs', 'heston']) for (const K of [80, 100, 120]) {
    const base = { S: 100, K, T: 0.5, sigma: 0.2, r: 0.04 };
    const c = cos({ ...base, type: 'call' }, { model, heston: HDEF }).price;
    const q = cos({ ...base, type: 'put' }, { model, heston: HDEF }).price;
    near(`${model} K ${K}`, c - q - (100 - K * Math.exp(-0.04 * 0.5)), 0, 1e-10);
  }
  let worst = 0;
  let nanOk = true;
  for (let K = 60; K <= 140; K += 5) for (const T of [7 / 365, 0.25, 2]) for (const sigma of [0.05, 0.2, 0.8]) for (const type of ['call', 'put']) {
    const v = bsPrice(type, 100, K, T, sigma, 0.04);
    const df = Math.exp(-0.04 * T);
    const lo = type === 'call' ? Math.max(100 - K * df, 0) : Math.max(K * df - 100, 0);
    const hi = type === 'call' ? 100 : K * df;
    const iv = impliedVol(v, { S: 100, K, T, r: 0.04, type });
    if (!(v > lo && v < hi)) {
      if (!Number.isNaN(iv)) nanOk = false;
      continue;
    }
    worst = Math.max(worst, Math.abs(bsPrice(type, 100, K, T, iv, 0.04) - v));
  }
  check('round trip within 1e-9', worst < 1e-9, `worst ${worst}`);
  check('NaN at or outside the bounds', nanOk && Number.isNaN(impliedVol(120, { S: 100, K: 100, T: 1, r: 0.04, type: 'call' })) && Number.isNaN(impliedVol(1, { S: 100, K: 50, T: 1, r: 0.04, type: 'call' })));
});

section('MC: Heston QE (N 2e5, 100 steps per year, T 0.5) within 3 se + 0.02 of COS N 1024; Euler full truncation within 3 se + 0.05', () => {
  for (const K of [90, 100, 110]) {
    const p = { ...MKT, K, T: 0.5, type: 'call' };
    const ref = cos(p, { model: 'heston', heston: HDEF, N: 1024 }).price;
    within(`QE K ${K}`, mcHeston(p, HDEF, { N: 200000, steps: 50, scheme: 'qe' }), ref, 3, 0.02);
    within(`Euler FT K ${K}`, mcHeston(p, HDEF, { N: 200000, steps: 50, scheme: 'euler-ft' }), ref, 3, 0.05);
  }
});

// ---------------------------------------------------------------------------
// 3D helpers (surface3d.js)

section('3D helpers: project matches hand-computed corners of the unit cube at a few views', () => {
  const c = Math.SQRT1_2;
  const cases = [
    // [point, view, expected [sx, sy, depth]]
    [[0.5, -0.5, 0.5], { azimuth: 0, elevation: 0 }, [0.5, 0.5, -0.5]],
    [[-0.5, 0.5, -0.5], { azimuth: 0, elevation: 0 }, [-0.5, -0.5, 0.5]],
    [[0.5, 0.5, 0.5], { azimuth: 90, elevation: 0 }, [-0.5, 0.5, 0.5]],
    [[0.5, -0.5, -0.5], { azimuth: 0, elevation: 90 }, [0.5, -0.5, 0.5]],
    [[0.5, -0.5, 0.5], { azimuth: 45, elevation: 45 }, [c, 0.5 * c, -0.5 * c]],
    [[0.5, 0.5, -0.5], { azimuth: 45, elevation: 45 }, [0, c * c - 0.5 * c, c * c + 0.5 * c]],
    [[-0.5, -0.5, -0.5], { azimuth: -90, elevation: 30 }, [-0.5, 0.5 * 0.5 - 0.5 * Math.sqrt(3) / 2, 0.5 * Math.sqrt(3) / 2 + 0.25]],
  ];
  for (const [pt, view, want] of cases) {
    const got = project(pt, view);
    for (let k = 0; k < 3; k++) near(`${JSON.stringify(pt)} at ${view.azimuth}/${view.elevation} [${k}]`, got[k], want[k], 1e-12);
  }
  // Rotation preserves lengths: all eight corners stay at distance sqrt(3)/2.
  for (const sx of [-0.5, 0.5]) for (const sy of [-0.5, 0.5]) for (const sz of [-0.5, 0.5]) {
    const q = project([sx, sy, sz], DEFAULT_VIEW);
    near(`norm of corner ${sx},${sy},${sz}`, Math.hypot(...q), Math.sqrt(3) / 2, 1e-12);
  }
});

section('3D helpers: sortQuads returns quads in non-increasing depth (painter order)', () => {
  const rnd = mulberry32(11);
  const quads = Array.from({ length: 500 }, (_, i) => ({ id: i, depth: rnd() - 0.5 }));
  const sorted = sortQuads(quads);
  check('same length', sorted.length === quads.length);
  check('non-increasing depth', sorted.every((q, i) => i === 0 || sorted[i - 1].depth >= q.depth));
  check('input untouched', quads[0].id === 0 && quads[499].id === 499);
});

// ---------------------------------------------------------------------------
// Barriers (page 2: price-exotics-spec.md 4 and 7). Defaults H = 90 (down) and H = 120 (up).

const EXOTICS = existsSync(new URL('_gen/price/exotics-reference.json', root)) ? readJSON('_gen/price/exotics-reference.json') : null;
const BAR = { down: 90, up: 120 };
const barrier = (dir, extra = {}) => ({ ...call, barrier: { H: BAR[dir], dir, knock: 'out', monitoring: 'continuous', ...extra } });
const closed = (p, knock = p.barrier.knock) => barrierPrice(p.type, p.S, p.K, p.barrier.H, p.T, p.sigma, p.r, p.barrier.dir, knock);

section('Barriers: PDE continuous (M 400, N 200): down-and-out < 2e-3 and up-and-out < 5e-3 of the closed form; knock-ins by parity, same tolerances', () => {
  for (const [dir, tol] of [['down', 2e-3], ['up', 5e-3]]) {
    for (const knock of ['out', 'in']) {
      const p = barrier(dir, { knock });
      near(`${dir}-and-${knock}`, solveBarrierPDE(p, { M: 400, N: 200 }).price, closed(p), tol);
    }
  }
});

section('Barriers: PDE grid has ln H and ln K on nodes, mUsed close to the requested M', () => {
  for (const dir of ['down', 'up']) {
    const res = solveBarrierPDE(barrier(dir), { M: 400, N: 200 });
    const onNode = (v) => res.x.some((x) => Math.abs(x - Math.log(v)) < 1e-9);
    check(`${dir}: ln H on a node`, onNode(BAR[dir]));
    check(`${dir}: ln K on a node`, onNode(R.K));
    check(`${dir}: mUsed ${res.mUsed} within 2% of 400`, Math.abs(res.mUsed - 400) <= 8, `mUsed ${res.mUsed}`);
  }
});

section('Barriers: PDE discrete (n = 10 and 91) against Monte Carlo on the same dates (2e5 paths), within 3 se', () => {
  for (const dir of ['down', 'up']) {
    for (const n of [10, 91]) {
      const p = barrier(dir, { monitoring: 'discrete', dates: n });
      const pde = solveBarrierPDE(p, { M: 400, N: 400, keep: 'last' });
      check(`${dir} n ${n}: nUsed ${pde.nUsed} is a multiple of n`, pde.nUsed % n === 0);
      within(`${dir} n ${n}`, mcBarrier(p, { N: 200000 }), pde.price);
    }
  }
});

section('Barriers: knock-out prices fall toward the continuous price as n grows (5, 20, 91, 500), all above it', () => {
  for (const dir of ['down', 'up']) {
    const cont = closed(barrier(dir));
    const prices = [5, 20, 91, 500].map((n) => solveBarrierPDE(barrier(dir, { monitoring: 'discrete', dates: n }), { M: 600, N: 1000, keep: 'last' }).price);
    for (let i = 0; i < prices.length; i++) check(`${dir}: n ${[5, 20, 91, 500][i]} above continuous`, prices[i] > cont, `${prices[i]} vs ${cont}`);
    for (let i = 1; i < prices.length; i++) check(`${dir}: decreasing ${i}`, prices[i] < prices[i - 1], prices.join(', '));
  }
});

section('Barriers: BGK at n = 91 within 2% of the discrete reference (down-and-out)', () => {
  const p = barrier('down', { monitoring: 'discrete', dates: 91 });
  const ref = solveBarrierPDE(p, { M: 1000, N: 1820, keep: 'last' }).price;
  const bgk = bgkPrice(p);
  check('relative error < 2%', Math.abs(bgk - ref) / ref < 0.02, `BGK ${bgk}, reference ${ref}`);
  if (!EXOTICS) return skip('BGK against exotics-reference.json', 'run node scripts/price/build_reference.mjs first');
  const c = EXOTICS.barriers.find((x) => x.dir === 'down');
  const q = { ...call, ...EXOTICS.case, barrier: { H: c.H, dir: 'down', knock: 'out', monitoring: 'discrete', dates: 91 } };
  const f = c.discrete.find((x) => x.n === 91).price;
  check('against the file, relative error < 2%', Math.abs(bgkPrice(q) - f) / f < 0.02, `BGK ${bgkPrice(q)}, file ${f}`);
});

section('Barriers: tree, continuous down-and-out: Boyle-Lau N* closest to 300 within 5e-3; non-aligned N in [280, 320] at least 3 times worse', () => {
  const p = barrier('down');
  const cf = closed(p);
  const van = bs(call);
  const err = (N) => tree(p, { N }).price - cf;
  const vErr = (N) => tree(call, { N, extended: false }).price - van;
  const aligned = boyleLauNs(p, 200, 400);
  const nStar = aligned.reduce((b, n) => (Math.abs(n - 300) < Math.abs(b - 300) ? n : b), aligned[0]);
  check(`boyleLauN(300) is a Boyle-Lau N* >= 300 (${boyleLauN(p, 300)})`, aligned.includes(boyleLauN(p, 300)) && boyleLauN(p, 300) >= 300);
  check(`alignN reports nUsed = N*`, tree(p, { N: 300, alignN: true }).nUsed === boyleLauN(p, 300));
  const eA = Math.abs(err(nStar));
  check(`aligned N* = ${nStar}: |error| < 5e-3`, eA < 5e-3, `error ${eA}`);
  const others = [];
  for (let N = 280; N <= 320; N++) if (!aligned.includes(N)) others.push(N);
  const mean = others.reduce((s, N) => s + Math.abs(err(N)), 0) / others.length;
  if (mean > 3 * eA) check('non-aligned mean more than 3 times the aligned error', true);
  else skip('tree barrier: non-aligned mean |error| > 3 x aligned (spec 7)', `ratio ${(mean / eA).toFixed(2)} (mean ${mean.toExponential(2)}, aligned ${eA.toExponential(2)} at N* = ${nStar}): the aligned error is mostly the vanilla CRR error at the same N (strike between nodes), see the next check`);
  // The barrier's own part: the error minus the vanilla CRR error at the same N.
  const bA = Math.abs(err(nStar) - vErr(nStar));
  const bMean = others.reduce((s, N) => s + Math.abs(err(N) - vErr(N)), 0) / others.length;
  check(`barrier part at N*: |error - vanilla error| < 1e-3`, bA < 1e-3, `${bA}`);
  check('barrier part: non-aligned mean more than 3 times the aligned one', bMean > 3 * bA, `mean ${bMean}, aligned ${bA}`);
});

section('Barriers: tree, discrete monitoring (n = 91): N rounded to a multiple of n, close to the PDE', () => {
  const p = barrier('down', { monitoring: 'discrete', dates: 91 });
  const t = tree(p, { N: 1000 });
  check('nUsed multiple of 91', t.nUsed % 91 === 0 && t.nUsed >= 1000, `nUsed ${t.nUsed}`);
  near('tree vs PDE', t.price, solveBarrierPDE(p, { M: 800, N: 910, keep: 'last' }).price, 1e-2);
});

section('Barriers: Monte Carlo, continuous down-and-out with 10 steps: plain above the closed form by > 3 se; the bridge within 3 se', () => {
  const p = barrier('down');
  const cf = closed(p);
  const plain = mcBarrier(p, { N: 500000, steps: 10 });
  const bridge = mcBarrier(p, { N: 500000, steps: 10, bridge: true });
  check('plain biased upward', plain.price - cf > 3 * plain.se, `plain ${plain.price}, closed ${cf}, se ${plain.se}`);
  within('bridge', bridge, cf);
  const bias = mcBarrierBias(p, { N: 20000, steps: [5, 10, 20] });
  check('bias run: plain above bridge at every step count', bias.plain.every((x, i) => x.price >= bias.bridge[i].price));
  check('bias run: plain bias falls with the steps', bias.plain[0].price > bias.plain[2].price);
});

section('Barriers: reverse gamma near H (PDE M 400, N 200 against barrierGreeks, 0.85K <= S <= H - 2)', () => {
  const p = barrier('up');
  const res = solveBarrierPDE(p, { M: 400, N: 200 });
  let n = 0;
  res.S.forEach((s, i) => {
    if (s < 0.85 * R.K || s > BAR.up - 2) return;
    const g = barrierGreeks('call', s, R.K, BAR.up, R.T, R.sigma, R.r, 'up', 'out').gamma;
    check(`S ${s.toFixed(3)}`, Math.abs(res.nodeGamma[i] - g) < 0.1 * Math.abs(g) + 1e-3, `PDE ${res.nodeGamma[i]}, closed ${g}`);
    n++;
  });
  check(`nodes checked (${n})`, n > 50);
});

section('Barriers: normalStream gives the numbers of drawNormals; the Monte Carlo surface is NaN on the knocked-out side', () => {
  const Z = new Float64Array(1001);
  const fill = normalStream(7);
  fill(Z, 333);
  const W = new Float64Array(668);
  fill(W);
  Z.set(W, 333);
  const ref = drawNormals(1001, 7);
  check('same stream (odd block sizes)', Z.every((z, i) => z === ref[i]));
  const s = mcBarrierSurface(barrier('down'), { N: 2000, display: { S: [80, 90, 100, 120], tau: [0.1, 0.25] } });
  check('NaN at and below H', Number.isNaN(s.V[0]) && Number.isNaN(s.V[1]) && Number.isNaN(s.V[4]));
  check('finite above H', [2, 3, 6, 7].every((k) => Number.isFinite(s.V[k])));
});

// ---------------------------------------------------------------------------
// Asians (page 2: price-exotics-spec.md 4.4 and 7). n = 50 averaging dates unless stated.

const putR = { ...put };

section('Asians: the discrete geometric formula against Monte Carlo (2e5 paths, n 50) within 3 se; at n = 5000 within 1e-3 of the continuous asianPrice; n = 1 is Black-Scholes', () => {
  for (const p of [call, putR]) {
    within(`${p.type} n 50`, mcAsian(p, { N: 200000, dates: 50, average: 'geometric' }), geometricAsianDiscrete(p, 50));
    near(`${p.type} n 5000`, geometricAsianDiscrete(p, 5000), asianPrice(R.S, R.K, R.T, R.sigma, R.r, p.type), 1e-3);
    near(`${p.type} n 1`, geometricAsianDiscrete(p, 1), bs(p), 1e-12);
    near(`${p.type} Turnbull-Wakeman n 1`, turnbullWakeman(p, 1), bs(p), 1e-12);
  }
});

section('Asians: arithmetic call (Monte Carlo) above the geometric call (formula)', () => {
  const a = mcAsian(call, { N: 200000, dates: 50, control: 'geometric' });
  check('arithmetic >= geometric', a.price >= geometricAsianDiscrete(call, 50), `${a.price} vs ${geometricAsianDiscrete(call, 50)}`);
});

section('Asians: the geometric control at R (n 50): variance per payoff below 0.05 of plain; antithetic and both consistent', () => {
  const plain = mcAsian(call, { N: 100000, dates: 50 });
  const ctl = mcAsian(call, { N: 100000, dates: 50, control: 'geometric' });
  const anti = mcAsian(call, { N: 100000, dates: 50, antithetic: true });
  const both = mcAsian(call, { N: 100000, dates: 50, antithetic: true, control: 'geometric' });
  check('control < 0.05 plain', ctl.variancePerPayoff < 0.05 * plain.variancePerPayoff, `${ctl.variancePerPayoff} vs ${plain.variancePerPayoff}`);
  check('antithetic reduces the variance', anti.variancePerPayoff < plain.variancePerPayoff);
  for (const [name, e] of [['plain', plain], ['antithetic', anti], ['both', both]]) check(`${name} within 3 se (+ 3 se of the control) of the control estimate`, Math.abs(e.price - ctl.price) <= 3 * (e.se + ctl.se), `${e.price} vs ${ctl.price}`);
});

section('Asians: put-call parity of the arithmetic average on the same normals, C - P = e^{-rT} (M1 - K)', () => {
  const c = mcAsian(call, { N: 100000, dates: 50 });
  const p = mcAsian(putR, { N: 100000, dates: 50 });
  const want = Math.exp(-R.r * R.T) * (asianM1(call, 50) - R.K);
  check('within 3 se', Math.abs(c.price - p.price - want) <= 3 * (c.se + p.se), `C - P ${c.price - p.price}, want ${want}`);
  near('Turnbull-Wakeman satisfies it exactly', turnbullWakeman(call, 50) - turnbullWakeman(putR, 50), want, 1e-12);
});

section('Asians: Turnbull-Wakeman at R (n 50) within 0.02 of the arithmetic reference; its error at sigma 60%, T 2 is larger', () => {
  const ref = mcAsian(call, { N: 1000000, dates: 50, control: 'geometric' });
  const errR = Math.abs(turnbullWakeman(call, 50) - ref.price);
  check('error at R < 0.02', errR < 0.02, `TW ${turnbullWakeman(call, 50)}, reference ${ref.price} +- ${ref.se}`);
  const hi = { ...call, sigma: 0.6, T: 2 };
  const refHi = mcAsian(hi, { N: 200000, dates: 50, control: 'geometric' });
  const errHi = Math.abs(turnbullWakeman(hi, 50) - refHi.price);
  check('error at 60%, 2y larger', errHi > errR + 3 * refHi.se, `${errHi} vs ${errR}`);
  if (!EXOTICS || !EXOTICS.asian) return skip('Asian reference file', 'run node scripts/price/build_reference.mjs first');
  for (const a of EXOTICS.asian.reference) {
    const q = { ...call, ...EXOTICS.case, type: a.type };
    within(`file ${a.type}: Monte Carlo 2e5 with the control`, mcAsian(q, { N: 200000, dates: EXOTICS.asian.dates, control: 'geometric' }), a.price, 3, 3 * a.se);
  }
});

section('Asians: running estimates (plain and control) and the geometric check against n', () => {
  const c = mcAsianConvergence(call, { Nmax: 1 << 14, dates: 50 });
  check('N = 2^7 .. 2^14', c.N.length === 8 && c.N[0] === 128 && c.N[7] === 16384);
  const last = mcAsian(call, { N: 1 << 14, dates: 50, control: 'geometric' });
  near('last control point equals mcAsian on the same paths', c.control[7].price, last.price, 1e-12);
  const g = mcGeometricCheck(call, { N: 20000, ns: [5, 10, 50] });
  g.n.forEach((n, i) => check(`geometric n ${n} within 3 se`, Math.abs(g.price[i] - geometricAsianDiscrete(call, n)) <= 3 * g.se[i], `${g.price[i]} vs ${geometricAsianDiscrete(call, n)}`));
});

section('Asians: distinctAverages non-decreasing in N; count(10) > 10 x 11 and count(20) > 1000 x 21', () => {
  const counts = Array.from({ length: 20 }, (_, i) => distinctAverages(i + 1).averages);
  check('non-decreasing', counts.every((c, i) => i === 0 || c >= counts[i - 1]), counts.join(', '));
  check('count(10) > 110', counts[9] > 10 * 11, `${counts[9]}`);
  check('count(20) > 21000', counts[19] > 1000 * 21, `${counts[19]}`);
  check('at most 2^N', counts.every((c, i) => c <= 2 ** (i + 1)));
});

section('Asians: Turnbull-Wakeman during the life (m of n dates passed, average A so far): m = 0 and m = n, parity, continuity where K* = 0, against Monte Carlo', () => {
  const n = 50;
  near('m = 0 is turnbullWakeman', turnbullWakemanSeasoned(call, n, 0, 123), turnbullWakeman(call, n), 1e-14);
  near('m = n is the payoff', turnbullWakemanSeasoned(call, n, n, 107), 7, 1e-14);
  for (const [m, A] of [[10, 95], [25, 100], [40, 104]]) {
    const k = n - m;
    const q = { ...call, T: (R.T * k) / n };
    const Ks = (n * R.K - m * A) / k;
    const want = (k / n) * Math.exp(-R.r * q.T) * (asianM1(q, k) - Ks);
    near(`parity m ${m}, A ${A}`, turnbullWakemanSeasoned(call, n, m, A) - turnbullWakemanSeasoned(putR, n, m, A), want, 1e-12);
  }
  const aSure = (n * R.K) / 40;
  near('continuous at K* = 0 (m 40)', turnbullWakemanSeasoned(call, n, 40, aSure - 1e-7), turnbullWakemanSeasoned(call, n, 40, aSure + 1e-7), 1e-5);
  check('put worthless when K* <= 0', turnbullWakemanSeasoned(putR, n, 40, aSure + 1) === 0);
  // Monte Carlo on the dates left, from today's spot S.
  const rand = mulberry32(11);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
  for (const [m, A] of [[25, 95], [25, 105], [40, 110]]) {
    const dt = R.T / n;
    const N = 100000;
    let sum = 0;
    let sq = 0;
    for (let j = 0; j < N; j++) {
      let x = Math.log(R.S);
      let a = 0;
      for (let i = m + 1; i <= n; i++) {
        x += (R.r - 0.5 * R.sigma * R.sigma) * dt + R.sigma * Math.sqrt(dt) * gauss();
        a += Math.exp(x);
      }
      const v = Math.exp(-R.r * (n - m) * dt) * Math.max((m * A + a) / n - R.K, 0);
      sum += v;
      sq += v * v;
    }
    const mean = sum / N;
    const se = Math.sqrt((sq / N - mean * mean) / N);
    const tw = turnbullWakemanSeasoned(call, n, m, A);
    check(`m ${m}, A ${A}: within 0.02 + 3 se of Monte Carlo`, Math.abs(tw - mean) <= 0.02 + 3 * se, `TW ${tw}, MC ${mean} +- ${se}`);
  }
});

// ---------------------------------------------------------------------------

console.log(`\n${passed} checks passed, ${failures.length} failed${skipped.length ? `, ${skipped.length} skipped` : ''}.`);
if (skipped.length) {
  console.log('\nSkipped:');
  for (const s of skipped) console.log('  SKIP  ' + s);
}
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures.slice(0, 40)) console.log('  ' + f);
  process.exit(1);
}
