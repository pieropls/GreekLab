// Run with: node tests/price.test.mjs
// The four engines of the Price page (price-pde.js, price-tree.js, price-mc.js,
// price-fourier.js) and the pure helpers of surface3d.js, against the closed forms of bs.js
// and the references in _gen/price/. Tolerances: price-spec.md section 8. Plain Node, no
// dependencies. Exits with code 1 on any failure; a test that cannot pass yet is printed as
// SKIP with its reason, never removed.

import { readFileSync, existsSync } from 'node:fs';
import { price as bsPrice, greeks as bsGreeks, digitalGreeks } from '../assets/js/bs.js';
import { solvePDE, explicitSteps } from '../assets/js/price-pde.js';
import { tree, treeConvergence } from '../assets/js/price-tree.js';
import { mcEuropean, mcConvergence, mcSurface, lsm, mcGreeks, mcHeston } from '../assets/js/price-mc.js';
import { cx, cfHeston, cumulants, cos, hestonP1P2, impliedVol, sigmaEff } from '../assets/js/price-fourier.js';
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
