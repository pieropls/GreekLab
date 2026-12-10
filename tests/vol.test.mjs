// Run with: node tests/vol.test.mjs
// The volatility tutorial's pipeline (assets/js/vol.js): 1. against the Python reference
// (scripts/vol/surface.py, _gen/vol/spx-<date>-ref.json) on both days; 2. implied-vol round
// trips; 3. parity on a synthetic chain; 4. SVI recovery and g(k) against the density;
// 5. the calendar check; 6. local vol; 7. the VIX on Cboe's published sample calculation and on
// a flat-vol chain; 8. sanity on the real days. Plain Node.

import { readFileSync } from 'node:fs';
import { DEFAULTS, run, black, impliedVol, parity, quotes, clean, sviW, sviRaw, gFn, sviDensity, fitStats, violations, localVol, wAt, localVar, slicesOf, vixTerm, vixCombine, rawDensity, skewRatio, selectedDefault, MIN_FIT, SURF_M, SURF_T } from '../assets/js/vol.js';
import { mulberry32 } from '../assets/js/mc.js';

let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => (ok ? passed++ : failures.push(`${name}${detail ? '  ' + detail : ''}`));
const near = (name, got, want, tol) => check(name, Math.abs(got - want) <= tol, `got ${got}, want ${want}, tol ${tol}`);
const rel = (name, got, want, tol) => check(name, Math.abs(got - want) <= tol * Math.abs(want), `got ${got}, want ${want}, rel tol ${tol}`);
// Both missing (null in JSON, NaN in JavaScript) or within tol
const same = (name, got, want, tol) => (want === null || want === undefined ? check(name, !Number.isFinite(got), `got ${got}, want missing`) : near(name, got, want, tol));
function section(title, fn) {
  const before = failures.length;
  fn();
  console.log(`${failures.length === before ? 'ok  ' : 'FAIL'}  ${title}`);
}

const GEN = new URL('../_gen/vol/', import.meta.url);
const load = (name) => JSON.parse(readFileSync(new URL(name, GEN), 'utf8'));
const days = load('days.json').days;
const results = {};

// ---------------------------------------------------------------------------
for (const d of days) {
  section(`1. JavaScript against the Python reference, ${d.date}`, () => {
    const day = load(`spx-${d.date}.json`);
    const ref = load(`spx-${d.date}-ref.json`);
    const t0 = performance.now();
    const R = run(day, DEFAULTS);
    const ms = performance.now() - t0;
    results[d.date] = { day, ref, R, ms };
    // Filters: exact
    for (const f of Object.keys(ref.clean.removed)) check(`removed by ${f}`, R.clean.removed[f] === ref.clean.removed[f], `${R.clean.removed[f]} vs ${ref.clean.removed[f]}`);
    check('kept', R.clean.kept.length === ref.clean.kept, `${R.clean.kept.length} vs ${ref.clean.kept}`);
    check('kept quotes are the same', R.clean.kept.reduce((a, b) => a + b, 0) === ref.clean.kept_sum);
    // Parity: D and F to 1e-8 relative
    check('expiries with a parity line', R.parity.size === ref.parity.length);
    for (const p of ref.parity) {
      const q = R.parity.get(p.e);
      if (p.D === undefined) { check(`no forward for expiry ${p.e}`, q && q.D === undefined, q && q.reason); continue; }
      rel(`D of expiry ${p.e}`, q.D, p.D, 1e-8);
      rel(`F of expiry ${p.e}`, q.F, p.F, 1e-8);
    }
    // Implied vols to 1e-7
    const idx = [];
    for (let i = 0; i < R.quotes.n; i++) if (R.iv.has[i]) idx.push(i);
    check('implied vols computed for the same quotes', idx.length === ref.iv.idx.length && idx.every((i, j) => i === ref.iv.idx[j]));
    let worst = 0, mism = 0;
    ref.iv.idx.forEach((i, j) => {
      for (const key of ['mid', 'bid', 'ask']) {
        const want = ref.iv[key][j], got = R.iv[key][i];
        if (want === null) { if (Number.isFinite(got)) mism++; } else worst = Math.max(worst, Math.abs(got - want));
      }
    });
    check('implied vols within 1e-7', worst <= 1e-7 && mism === 0, `worst ${worst}, ${mism} defined on one side only`);
    check('out-of-the-money vols', R.iv.otmCount === ref.iv.otm, `${R.iv.otmCount} vs ${ref.iv.otm}`);
    // Smiles
    check('smiles', R.smiles.list.length === ref.smiles.list.length);
    ref.smiles.list.forEach((s, j) => {
      const r = R.smiles.list[j];
      check(`smile ${s.e}: quotes`, r.e === s.e && r.n === s.n);
      for (const key of ['atm', 'rr25']) same(`smile ${s.e}: ${key}`, r[key], s[key], 1e-9);
    });
    for (const key of ['v1m', 'v3m', 'v1y', 'rr1m']) same(key, R.smiles[key], ref.smiles[key], 1e-9);
    // SVI: the same fit to 1e-4 in parameters or 1e-5 in RMSE
    ref.svi.forEach((s, j) => {
      const r = R.svi[j];
      check(`svi ${s.e}: quotes fitted`, r.n === s.n);
      if (!s.p) { check(`svi ${s.e}: not fitted on both sides`, !r.p); return; }
      for (const [key, rk] of [['p', 'rmse'], ['pa', 'rmse_a']]) {
        const dp = Math.max(...s[key].map((v, i) => Math.abs(v - r[key][i])));
        check(`svi ${s.e}: ${key}`, dp <= 1e-4 || Math.abs(r[rk] - s[rk]) <= 1e-5, `params off by ${dp}, rmse ${r[rk]} vs ${s[rk]}`);
      }
      near(`svi ${s.e}: share inside`, r.inside, s.inside, 1e-9);
    });
    // Violations: exact counts
    for (const fit of ['raw', 'af']) for (const kind of ['butterfly', 'calendar']) {
      check(`${fit} ${kind} violations`, R.arbitrage[fit][kind].length === ref.arbitrage[fit][kind].length, `${R.arbitrage[fit][kind].length} vs ${ref.arbitrage[fit][kind].length}`);
    }
    near('raw rmse', R.arbitrage.raw.rmse, ref.arbitrage.raw.rmse, 1e-5);
    near('arbitrage-free rmse', R.arbitrage.af.rmse, ref.arbitrage.af.rmse, 1e-5);
    // Surface to 1e-6, local vol to 1e-5 where defined
    let ws = 0, wl = 0, defined = 0;
    ref.surface.iv.forEach((row, a) => row.forEach((v, b) => { ws = Math.max(ws, Math.abs(R.surface[a][b] - v)); }));
    ref.surface.lv.forEach((row, a) => row.forEach((v, b) => {
      const got = R.localVol[a][b];
      if (v === null) { if (Number.isFinite(got)) defined++; } else wl = Math.max(wl, Math.abs(got - v));
    }));
    check('surface within 1e-6', ws <= 1e-6, `worst ${ws}`);
    check('local vol within 1e-5 where defined', wl <= 1e-5 && defined === 0, `worst ${wl}, ${defined} defined on one side only`);
    // The selected expiry: density dips, skew ratio
    const sel = selectedDefault(R.quotes, R.smiles);
    check('selected expiry', sel === ref.selected.e);
    const rec = R.smiles.list.find((r) => r.e === sel);
    const dens = rawDensity(R.quotes, R.iv, R.parity, rec);
    check('raw density dips', dens.dips === ref.selected.dips, `${dens.dips} vs ${ref.selected.dips}`);
    near('raw density values', Math.max(...dens.density.map((v, j) => Math.abs(v - ref.selected.density[j]))), 0, 1e-12);
    near('skew ratio', skewRatio(R.svi, rec.tau), ref.selected.skew_ratio, 1e-6);
    // Every expiry shown (the page's "all"): the summary of the Python run
    const A = run(day, { ...DEFAULTS, expiries: 'all' });
    const ra = ref.all;
    check('all: expiries fitted', A.svi.filter((r) => r.p).length === ra.fitted && A.smiles.list.length === ra.smiles, `${A.svi.filter((r) => r.p).length} vs ${ra.fitted}`);
    for (const fit of ['raw', 'af']) {
      check(`all: ${fit} violations`, A.arbitrage[fit].butterfly.length === ra[fit].butterfly && A.arbitrage[fit].calendar.length === ra[fit].calendar, `${A.arbitrage[fit].calendar.length} vs ${ra[fit].calendar}`);
      near(`all: ${fit} rmse`, A.arbitrage[fit].rmse, ra[fit].rmse, 1e-9);
    }
    for (const key of ['v1m', 'v3m', 'v1y', 'rr1m']) same(`all: ${key}`, A.smiles[key], ra[key], 1e-9);
    const lvA = A.localVol.flat().filter(Number.isFinite);
    rel('all: surface (sum of the grid)', A.surface.flat().reduce((x, y) => x + y, 0), ra.iv_sum, 1e-9);
    check('all: local vol defined at the same points', lvA.length === ra.lv_defined, `${lvA.length} vs ${ra.lv_defined}`);
    rel('all: local vol (sum of the grid)', lvA.reduce((x, y) => x + y, 0), ra.lv_sum, 1e-8);
    // VIX to 1e-6
    for (const rule of ['cboe', 'all']) {
      near(`VIX (${rule})`, R.vix[rule].vix, ref.vix[rule].vix, 1e-6);
      check(`VIX (${rule}) strips`, R.vix[rule].near.strip.length === ref.vix[rule].near.strip.length && R.vix[rule].next.strip.length === ref.vix[rule].next.strip.length);
    }
  });
}

// ---------------------------------------------------------------------------
section('2. Implied vol: 10,000 round trips to 1e-9, refusals outside the bounds', () => {
  const rnd = mulberry32(11);
  let n = 0, worst = 0, maxSteps = 0;
  while (n < 10000) {
    const F = 50 + 150 * rnd(), K = F * Math.exp(-1 + 1.5 * rnd()), tau = 0.005 + 3 * rnd(), sigma = 0.03 + 1.5 * rnd(), call = rnd() < 0.5;
    const D = Math.exp(-0.05 * tau);
    const s = sigma * Math.sqrt(tau);
    const d1 = (Math.log(F / K) + 0.5 * s * s) / s;
    const vega = F * Math.exp(-0.5 * d1 * d1) / Math.sqrt(2 * Math.PI) * Math.sqrt(tau);
    if (vega < 1e-4 * F) continue;      // a price that barely moves with sigma cannot pin it to 1e-9
    const price = D * black(F, K, tau, sigma, call);
    const r = impliedVol(price, F, K, tau, D, call);
    worst = Math.max(worst, Math.abs(r.vol - sigma));
    maxSteps = Math.max(maxSteps, r.steps);
    n++;
  }
  check('round trips within 1e-9', worst <= 1e-9, `worst ${worst}`);
  check('converges in at most 100 steps', maxSteps < 100, `${maxSteps}`);
  console.log(`      worst error ${worst.toExponential(1)}, at most ${maxSteps} steps`);
  const F = 100, K = 90, tau = 0.5, D = 0.98;
  check('below intrinsic (call): refused', Number.isNaN(impliedVol(D * 9.99, F, K, tau, D, true).vol));
  check('at intrinsic: refused', Number.isNaN(impliedVol(10, F, K, tau, 1, true).vol));
  check('at the upper bound F (call): refused', Number.isNaN(impliedVol(D * F, F, K, tau, D, true).vol));
  check('above K (put): refused', Number.isNaN(impliedVol(D * 95, F, K, tau, D, false).vol));
  check('zero price: refused', Number.isNaN(impliedVol(0, F, 120, tau, D, true).vol));
  check('just above intrinsic: solved', Number.isFinite(impliedVol(D * 10.01, F, K, tau, D, true).vol));
});

// ---------------------------------------------------------------------------
section('3. Parity: a synthetic chain gives back D and F', () => {
  const F = 5012.5, D = 0.9876, tau = 0.25;
  const strikes = Array.from({ length: 81 }, (_, i) => 4000 + 25 * i);
  const rows = [];
  strikes.forEach((K) => {
    const c = D * black(F, K, tau, 0.2, true), p = D * black(F, K, tau, 0.2, false);
    const sc = 0.1 + 0.002 * Math.abs(K - F), sp = 0.15 + 0.001 * Math.abs(K - F);
    rows.push(['C', K, c - sc / 2, c + sc / 2], ['P', K, p - sp / 2, p + sp / 2]);
  });
  const day = { spot: 5000, expiries: { date: ['2026-01-01'], root: ['SPX'], settle: ['AM'], tau: [tau] }, quotes: { e: rows.map(() => 0), type: rows.map((r) => r[0]).join(''), strike: rows.map((r) => r[1]), bid: rows.map((r) => r[2]), ask: rows.map((r) => r[3]), bid_size: rows.map(() => 1), ask_size: rows.map(() => 1) } };
  const Q = quotes(day);
  const P = parity(Q, clean(Q, { ...DEFAULTS, wide: false })).get(0);
  rel('D', P.D, D, 1e-12);
  rel('F', P.F, F, 1e-12);
  near('residuals', P.maxres, 0, 1e-9);
});

// ---------------------------------------------------------------------------
section('4. SVI: a known curve is recovered; g(k) matches the density of SVI prices', () => {
  const tau = 0.25, truth = [0.004, 0.06, -0.6, 0.03, 0.12];
  const k = Float64Array.from({ length: 61 }, (_, i) => -0.45 + 0.01 * i);
  const W = k.map((x) => sviW(truth, x));
  const mid = W.map((w) => Math.sqrt(w / tau));
  const F = { idx: [...k.keys()], tau, k, W, om: k.map(() => 100), mid, bid: mid.map((v) => v - 0.005), ask: mid.map((v) => v + 0.005) };
  const p = sviRaw(F);
  const dp = Math.max(...p.map((v, i) => Math.abs(v - truth[i])));
  check('parameters recovered to 1e-6', dp <= 1e-6, `${p} (off by ${dp})`);
  near('RMSE zero', fitStats(p, F).rmse, 0, 1e-8);
  const Fw = 100, h = 0.01;
  let worst = 0;
  for (const x of [-0.3, -0.15, -0.05, 0, 0.05, 0.12]) {
    const K = Fw * Math.exp(x);
    const C = (KK) => black(Fw, KK, tau, Math.sqrt(sviW(truth, Math.log(KK / Fw)) / tau), true);
    const num = (C(K + h) - 2 * C(K) + C(K - h)) / (h * h);
    worst = Math.max(worst, Math.abs(num / sviDensity(truth, x, Fw) - 1));
  }
  check('density from g(k) matches finite differences of prices (1e-4 relative)', worst <= 1e-4, `worst ${worst}`);
  const bad = [-0.02, 0.8, -0.9, 0.0, 0.02];
  check('g < 0 somewhere for an arbitrageable slice', [-0.4, -0.2, -0.1, 0, 0.1, 0.2].some((x) => gFn(bad, x) < 0));
  check('g >= 0 for the truth', Array.from({ length: 101 }, (_, i) => -0.5 + 0.01 * i).every((x) => gFn(truth, x) >= 0));
});

// ---------------------------------------------------------------------------
section('5. Calendar: a crossing is caught, a clean pair passes', () => {
  const a = { e: 0, tau: 0.1, grid: [-0.3, 0.2], p: [0.002, 0.05, -0.6, 0.0, 0.1] };
  const crossing = { e: 1, tau: 0.2, grid: [-0.3, 0.2], p: [0.004, 0.02, 0.5, 0.0, 0.1] };
  const clean2 = { e: 1, tau: 0.2, grid: [-0.3, 0.2], p: [0.004, 0.06, -0.6, 0.0, 0.1] };
  const v1 = violations([a, crossing], 'p'), v2 = violations([a, clean2], 'p');
  check('crossing detected', v1.calendar.length >= 1, JSON.stringify(v1.calendar));
  check('no crossing', v2.calendar.length === 0, JSON.stringify(v2.calendar));
});

// ---------------------------------------------------------------------------
section('6. Local vol: flat surface gives the flat vol; a time-independent shape is positive and finite', () => {
  const s = 0.23;
  const flat = [0.1, 0.5, 1, 2].map((T) => ({ tau: T, pa: [s * s * T, 0, 0, 0, 0.1], grid: [-1, 1] }));
  const lv = localVol(flat);
  check('flat: local vol = 23% everywhere', lv.every((row) => row.every((v) => Math.abs(v - s) < 1e-12)), `${lv[3][20]}`);
  const shape = [0.01, 0.1, -0.5, 0.02, 0.15];
  const fam = [0.1, 0.25, 0.5, 1, 2].map((T) => ({ tau: T, pa: [shape[0] * T, shape[1] * T, shape[2], shape[3], shape[4]], grid: [-1, 1] }));
  const sl = slicesOf(fam);
  let ok = true;
  for (const T of [0.2, 0.7, 1.5]) for (const x of [0.9, 0.95, 1, 1.05, 1.1]) {
    const k = Math.log(x);
    const [w, wT, w1, w2] = wAt(sl, k, T);
    const v = localVar(w, wT, w1, w2, k);
    if (!(v > 0 && Number.isFinite(v))) ok = false;
  }
  check('time-independent shape: positive and finite near the money', ok);
});

// ---------------------------------------------------------------------------
section("7. VIX: Cboe's sample calculation (methodology v6.0, appendices 3 to 5)", () => {
  const ex = load('cboe-vix-example.json');
  const terms = ['near', 'next'].map((name) => {
    const t = ex[name];
    return vixTerm(t.rows.map((r) => r.slice()), t.T, Math.exp(-t.R * t.T), 'cboe');
  });
  const pr = ex.printed;
  near('T1 as printed', ex.near.T, pr.T1, 5e-8);
  near('T2 as printed', ex.next.T, pr.T2, 5e-8);
  near('F1', terms[0].F, pr.F1, 5e-6);
  near('F2', terms[1].F, pr.F2, 5e-6);
  check('K0', terms[0].K0 === pr.K0_near && terms[1].K0 === pr.K0_next);
  ['near', 'next'].forEach((name, j) => {
    const sel = ex[name].selected, strip = terms[j].strip;
    check(`${name}: the same ${sel.length} options selected`, strip.length === sel.length && strip.every((s, i) => s[0] === sel[i][0]), `${strip.length} vs ${sel.length}`);
    let worst = 0;
    strip.forEach((s, i) => {
      if (!sel[i]) return;
      worst = Math.max(worst, Math.abs(s[2] - sel[i][2]) > 1e-9 ? 1 : 0, Math.abs(s[3] - sel[i][3]) > 1e-9 ? 1 : 0, Math.abs(s[4] - sel[i][4]));
    });
    check(`${name}: mids, delta K and contributions as printed (contributions to 5e-11)`, worst <= 5e-11, `worst ${worst}`);
  });
  near('near sum', terms[0].sum, pr.sum_near, 5e-11);
  near('next sum', terms[1].sum, pr.sum_next, 5e-11);
  near('near 2/T sum', terms[0].term1, pr.term1_near, 5e-7);
  near('next 2/T sum', terms[1].term1, pr.term1_next, 5e-7);
  near('near (F/K0 - 1)^2 / T', terms[0].term2, pr.term2_near, 5e-9);
  near('next (F/K0 - 1)^2 / T', terms[1].term2, pr.term2_next, 5e-9);
  const v = vixCombine(ex.near.T, terms[0].var, ex.next.T, terms[1].var);
  near('VIX / 100 (0.13927842)', v / 100, pr.vix_over_100, 5e-7);
  check('VIX 13.93', v.toFixed(2) === '13.93', v);
  console.log(`      VIX ${v.toFixed(6)} (printed 13.93)`);
});

section('7b. VIX of a flat-vol chain: the flat vol, error shrinking with denser strikes', () => {
  const F = 4000, s = 0.25, T1 = 25 / 365, T2 = 32 / 365, D1 = Math.exp(-0.04 * T1), D2 = Math.exp(-0.04 * T2);
  const errs = [50, 10, 2].map((dk) => {
    const chain = (T, D) => {
      const rows = [];
      for (let K = 1000; K <= 8000; K += dk) {
        const c = D * black(F, K, T, s, true), p = D * black(F, K, T, s, false);
        rows.push([K, Math.max(c - 0.001, 0.0005), c + 0.001, Math.max(p - 0.001, 0.0005), p + 0.001]);
      }
      return vixTerm(rows, T, D, 'all');
    };
    return Math.abs(vixCombine(T1, chain(T1, D1).var, T2, chain(T2, D2).var) - 100 * s);
  });
  check('error under 0.05 vol points at 2-point strikes', errs[2] < 0.05, `${errs}`);
  check('error shrinks as strikes get denser', errs[0] > errs[1] && errs[1] > errs[2], `${errs}`);
  console.log(`      |VIX - 25| for strike steps 50, 10, 2: ${errs.map((e) => e.toExponential(1)).join(', ')}`);
});

// ---------------------------------------------------------------------------
section('8. Sanity on the real days', () => {
  for (const d of days) {
    const { R, ms } = results[d.date];
    const ours = R.vix.cboe.vix, diff = ours - d.vix_close;
    const calm = d.label === 'calm';
    check(`${d.date}: VIX within ${calm ? 1.5 : 5} points of the official close`, Math.abs(diff) <= (calm ? 1.5 : 5), `${ours} vs ${d.vix_close}`);
    if (calm) check(`${d.date}: term structure upward at the short end`, R.smiles.v1m < R.smiles.v3m, `${R.smiles.v1m} ${R.smiles.v3m}`);
    else check(`${d.date}: term structure inverted`, R.smiles.v1m > R.smiles.v3m && R.smiles.v3m > R.smiles.v1y, `${R.smiles.v1m} ${R.smiles.v3m} ${R.smiles.v1y}`);
    check(`${d.date}: arbitrage-free fit has no violation`, R.arbitrage.af.butterfly.length === 0 && R.arbitrage.af.calendar.length === 0);
    const a = R.arbitrage;
    console.log(`      ${d.date} (${d.label}): VIX ${ours.toFixed(2)} vs ${d.vix_close} (${diff >= 0 ? '+' : ''}${diff.toFixed(2)}); ATM 1m ${(100 * R.smiles.v1m).toFixed(1)}%, 3m ${(100 * R.smiles.v3m).toFixed(1)}%, 1y ${(100 * R.smiles.v1y).toFixed(1)}%; violations raw ${a.raw.butterfly.length}+${a.raw.calendar.length}, arbitrage-free ${a.af.butterfly.length}+${a.af.calendar.length}; RMSE ${(100 * a.raw.rmse).toFixed(3)} -> ${(100 * a.af.rmse).toFixed(3)} vol pts; pipeline ${ms.toFixed(0)} ms in Node`);
  }
});

console.log(`\n${passed} checks passed, ${failures.length} failed.`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures.slice(0, 40)) console.log('  ' + f);
  process.exit(1);
}
