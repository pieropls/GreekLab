// Run with: node tests/backtest.test.mjs
// The Trade backtest engine (assets/js/backtest.js) on synthetic surfaces built here (flat
// 20% vol, r = 4%, no dividends, fixed spot paths), and the JavaScript interpolation
// against the Python one on _gen/trade/spx-fixture.json. Plain Node, no dependencies.

import { readFileSync } from 'node:fs';
import { makeSurface, surfaceFrom, vol, forward, discount, option, black, strikeOf, run, backtest, stats, DAYS_PER_YEAR } from '../assets/js/backtest.js';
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

const TENORS = [7, 14, 30, 60, 91, 182, 273, 365, 547, 730];
const MONEYNESS = Array.from({ length: 15 }, (_, i) => +(0.6 + 0.05 * i).toFixed(2));
const FIELDS = [{ name: 'S', count: 1 }, { name: 'r', count: 1 }, { name: 'lnFS', count: 10 }, { name: 'lnD', count: 10 }, { name: 'iv', count: 150 }, { name: 'hs', count: 150 }];

// Weekdays from a Monday (no holidays).
function weekdays(n, from = '2025-01-06') {
  const out = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); out.length < n; t += 86400000) {
    const d = new Date(t);
    if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

// A synthetic surface: the spot path S, flat vol (or ivOf(m) by moneyness), rate r, no
// dividends (F = S e^{r tau}, D = e^{-r tau}), half-spread hs in vol.
function synth({ dates, S, sigma = 0.2, r = 0.04, hs = 0, ivOf = null }) {
  const n = dates.length, NT = TENORS.length, NM = MONEYNESS.length;
  const meta = { dates, tenors: TENORS, moneyness: MONEYNESS, fields: FIELDS };
  const lnFS = new Float64Array(n * NT), lnD = new Float64Array(n * NT);
  const iv = new Float64Array(n * NT * NM), h = new Float64Array(n * NT * NM);
  for (let i = 0; i < n; i++) {
    TENORS.forEach((d, t) => {
      lnFS[i * NT + t] = (r * d) / DAYS_PER_YEAR;
      lnD[i * NT + t] = (-r * d) / DAYS_PER_YEAR;
      MONEYNESS.forEach((m, j) => {
        iv[(i * NT + t) * NM + j] = ivOf ? ivOf(m) : sigma;
        h[(i * NT + t) * NM + j] = hs;
      });
    });
  }
  return makeSurface({ meta, S: Float64Array.from(S), r: new Float64Array(n).fill(r), lnFS, lnD, iv, hs: h });
}
const sum = (a) => Array.from(a).reduce((x, y) => x + y, 0);
const call = (side, tenor, strike, qty = 1) => ({ side, type: 'call', tenor, strike, qty });
const put = (side, tenor, strike, qty = 1) => ({ side, type: 'put', tenor, strike, qty });

section('1. long call held to expiry: P&L = payoff - premium - entry cost (1e-10)', () => {
  const dates = weekdays(23); // 6 Jan to 5 Feb 2025: the 30-day call expires on the last day
  const S = dates.map((_, k) => 100 * Math.exp(0.002 * k + 0.01 * Math.sin(k / 3)));
  const s = synth({ dates, S, hs: 0.002 });
  const res = run(s, { legs: [call(1, 30, { pct: 100 })], roll: { atExpiry: true }, end: '2025-02-05' }, { step: 0.01 });
  check('runs', !res.error, res.error);
  check('one entry', res.entries.length === 1);
  const K = res.entries[0].legs[0].K;
  const tau = 30 / DAYS_PER_YEAR;
  const prem = option(s, 0, 'call', K, tau, 0.2);
  const units = 100 / S[0];
  const cost = units * prem.vega * 0.002;
  const payoff = Math.max(S.at(-1) - K, 0);
  near('strike 100', K, 100, 1e-12);
  near('entry cost = vega x half-spread', res.costs, cost, 1e-14);
  near('P&L before interest', res.equity.at(-1) - 100 - sum(res.interest), units * (payoff - prem.value) - cost, 1e-10);
  near('equity = 100 + cumulative P&L', res.equity.at(-1), 100 + sum(res.pnl), 1e-10);
});

section('2. long call + short put, same strike and tenor: P&L follows the forward (1e-8)', () => {
  const dates = weekdays(40);
  const S = dates.map((_, k) => 100 * (1 + 0.03 * Math.sin(k / 4) - 0.001 * k));
  const s = synth({ dates, S });
  const res = run(s, { legs: [call(1, 91, { pct: 100 }), put(-1, 91, { pct: 100 })], roll: { atExpiry: true } }, { step: 0.01 });
  check('runs', !res.error, res.error);
  const K = res.entries[0].legs[0].K;
  const units = 100 / S[0];
  const fwd = (i) => {
    const tau = (s.day[0] + 91 - s.day[i]) / DAYS_PER_YEAR;
    return discount(s, i, tau) * (forward(s, i, tau) - K);
  };
  let interest = 0, worst = 0;
  for (let k = 0; k < dates.length; k++) {
    interest += res.interest[k];
    worst = Math.max(worst, Math.abs(res.equity[k] - 100 - interest - units * (fwd(k) - fwd(0))));
  }
  near('largest gap to the forward over 40 days', worst, 0, 1e-8);
});

section('3. financed legs: net premium at mid is zero at every entry (1e-10)', () => {
  const dates = weekdays(120);
  const S = dates.map((_, k) => 4000 * Math.exp(0.0015 * k + 0.04 * Math.sin(k / 9)));
  const s = synth({ dates, S, hs: 0.003, ivOf: (m) => 0.2 - 0.15 * Math.log(m) });
  const res = run(s, { legs: [call(1, 30, { pct: 102 }), put(-1, 182, { delta: 25 }, 'finance')], roll: { every: 5 } });
  check('runs', !res.error, res.error);
  check('re-struck every 5 days', res.entries.length === 24, String(res.entries.length));
  for (const e of res.entries) near(`net premium on ${e.date}`, e.premium, 0, 1e-10);
  const both = { legs: [call(1, 30, { pct: 102 }), put(1, 182, { delta: 25 }, 'finance')], roll: { every: 5 } };
  check('financing on the same side is refused in one sentence', /cannot pay for the others/.test(run(s, both).error || ''), run(s, both).error);
  check('only financed legs is refused', /give at least one option leg a size/.test(run(s, { legs: [put(-1, 30, { pct: 95 }, 'finance')] }).error || ''));
});

section('4. P&L by Greek adds up exactly; small residual on a smooth path', () => {
  const dates = weekdays(60);
  const S = dates.map((_, k) => 100 * (1 + 0.02 * Math.sin(k / 10)));
  const s = synth({ dates, S, hs: 0.002 });
  for (const [name, legs] of [['straddle', [call(1, 91, { pct: 100 }), put(1, 91, { pct: 100 })]], ['call spread', [call(1, 60, { pct: 98 }), call(-1, 60, { pct: 104 })]], ['covered call', [{ side: 1, type: 'index', qty: 1 }, call(-1, 30, { pct: 103 })]]]) {
    for (const hedge of [false, true]) {
      const res = run(s, { legs, roll: { every: 10 }, hedge }, { step: 0.01 });
      check(`${name}: runs`, !res.error, res.error);
      let gap = 0;
      for (let k = 0; k < dates.length; k++) gap = Math.max(gap, Math.abs(Object.values(res.parts).reduce((v, a) => v + a[k], 0) - res.pnl[k]));
      near(`${name}${hedge ? ', hedged' : ''}: parts add up to the daily P&L`, gap, 0, 1e-10);
      const resid = sum(res.parts.residual.map(Math.abs));
      const abs = sum(res.pnl.map(Math.abs));
      check(`${name}${hedge ? ', hedged' : ''}: residual below 5% of the absolute P&L`, resid < 0.05 * abs, `${(100 * resid / abs).toFixed(2)}%`);
    }
  }
});

section('5. roll rules: re-strike dates on a known calendar', () => {
  const dates = weekdays(60); // 6 Jan to 28 Mar 2025
  const s = synth({ dates, S: dates.map(() => 100) });
  const legs = [call(1, 14, { pct: 100 })];
  const want = {
    atExpiry: ['2025-01-06', '2025-01-21', '2025-02-05', '2025-02-20', '2025-03-07', '2025-03-24'],
    before: ['2025-01-06', '2025-01-15', '2025-01-24', '2025-02-03', '2025-02-12', '2025-02-21', '2025-03-03', '2025-03-12', '2025-03-21'],
    every: ['2025-01-06', '2025-01-13', '2025-01-20', '2025-01-27', '2025-02-03', '2025-02-10', '2025-02-17', '2025-02-24', '2025-03-03', '2025-03-10', '2025-03-17', '2025-03-24'],
  };
  for (const [mode, roll] of [['atExpiry', { atExpiry: true }], ['before', { before: 5 }], ['every', { every: 5 }]]) {
    const res = run(s, { legs, roll }, { step: 0.01 });
    const got = res.entries.map((e) => e.date);
    check(`${mode}: re-strike dates`, got.join() === want[mode].join(), got.join(' '));
  }
  check('a roll before expiry longer than the tenor is refused', /fewer days than the shortest tenor/.test(run(s, { legs, roll: { before: 20 } }).error || ''));
});

section('6. hedged long straddle on paths at the surface vol: mean P&L within 2 standard errors of 0', () => {
  const dates = weekdays(23);
  const days = dates.map((d) => Date.parse(`${d}T00:00:00Z`) / 86400000);
  const z = polar(mulberry32(7));
  const pnl = [];
  for (let p = 0; p < 500; p++) {
    const S = [100];
    for (let k = 1; k < dates.length; k++) {
      const dt = (days[k] - days[k - 1]) / DAYS_PER_YEAR;
      S.push(S[k - 1] * Math.exp((0.04 - 0.02) * dt + 0.2 * Math.sqrt(dt) * z()));
    }
    const s = synth({ dates, S });
    const res = run(s, { legs: [call(1, 30, { pct: 100 }), put(1, 30, { pct: 100 })], roll: { atExpiry: true }, hedge: true }, { step: 0.01 });
    pnl.push(res.equity.at(-1) - 100);
  }
  const m = sum(pnl) / pnl.length;
  const se = Math.sqrt(pnl.reduce((v, x) => v + (x - m) ** 2, 0) / (pnl.length - 1) / pnl.length);
  check('mean within 2 standard errors', Math.abs(m) <= 2 * se, `mean ${m.toFixed(4)}, se ${se.toFixed(4)}`);
});

section('7. interpolation: JavaScript vol and price equal Python on spx-fixture.json (1e-6)', () => {
  const root = new URL('../_gen/trade/', import.meta.url);
  const meta = JSON.parse(readFileSync(new URL('spx-meta.json', root), 'utf8'));
  const buf = readFileSync(new URL('spx-surface.bin', root));
  const data = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  check('surface size matches the meta', buf.byteLength === meta.bytes && data.length === meta.dates.length * meta.record);
  const s = surfaceFrom(meta, data);
  const { points } = JSON.parse(readFileSync(new URL('spx-fixture.json', root), 'utf8'));
  check('1,000 points', points.length === 1000);
  let nan = 0;
  for (const p of points) {
    const v = vol(s, p.day, p.tau, p.m);
    if (p.vol == null) {
      nan++;
      check(`point ${p.day} ${p.tau} ${p.m}: NaN in both`, Number.isNaN(v), String(v));
      continue;
    }
    near(`vol day ${p.day} tau ${p.tau.toFixed(4)} m ${p.m.toFixed(4)}`, v, p.vol, 1e-6);
    const px = discount(s, p.day, p.tau) * black(p.type, forward(s, p.day, p.tau), p.K, p.tau, v);
    near(`price day ${p.day} tau ${p.tau.toFixed(4)} m ${p.m.toFixed(4)}`, px, p.price, 1e-6);
  }
  check('the fixture has points inside and outside the surface', nan > 0 && nan < 1000, String(nan));
});

section('8. delta strikes: the solved strike has the target delta within the 5-point rounding', () => {
  const dates = weekdays(2);
  const s = synth({ dates, S: [4000, 4000], ivOf: (m) => 0.2 - 0.15 * Math.log(m) });
  for (const type of ['call', 'put']) for (const tenor of [7, 30, 182, 365]) for (const target of [10, 25, 40, 50, 60, 75, 90]) {
    const L = { side: 1, type, tenor, strike: { delta: target }, qty: 1 };
    const k = strikeOf(s, 0, L, 5);
    if (k.error) {
      check(`${type} ${tenor}d delta ${target}: refused only outside the surface`, /outside the data/.test(k.error), k.error);
      continue;
    }
    const tau = tenor / DAYS_PER_YEAR;
    const F = forward(s, 0, tau);
    const d = (K) => Math.abs(option(s, 0, type, K, tau, vol(s, 0, tau, K / F)).delta);
    const [a, b] = [d(k.K - 2.5), d(k.K + 2.5)].sort((x, y) => x - y);
    check(`${type} ${tenor}d delta ${target}: on the 5-point grid`, k.K % 5 === 0, String(k.K));
    check(`${type} ${tenor}d delta ${target}: target inside the rounding`, a - 1e-12 <= target / 100 && target / 100 <= b + 1e-12, `${a} ${b}`);
  }
});

section('stats and both runs', () => {
  const dates = weekdays(130);
  const S = dates.map((_, k) => 100 * Math.exp(0.001 * k + 0.05 * Math.sin(k / 12)));
  const s = synth({ dates, S, hs: 0.002 });
  const bt = backtest(s, { legs: [call(-1, 30, { pct: 100 }), put(-1, 30, { pct: 100 })], roll: { atExpiry: true } }, { step: 0.01 });
  check('runs', !bt.error, bt.error);
  const st = bt.stats.main;
  near('total = last equity - 100', st.total, bt.main.equity.at(-1) - 100, 1e-12);
  near('parts total = total', Object.values(st.parts).reduce((a, b) => a + b, 0), st.total, 1e-9);
  check('max drawdown <= 0 and >= the worst day', st.maxDrawdown <= 0 && st.maxDrawdown <= st.worstDay.pnl + 1e-12);
  check('hedged run differs from the plain run', bt.hedged.equity.at(-1) !== bt.plain.equity.at(-1));
  check('benchmark rebased to 100', bt.main.bench[0] === 100 && Math.abs(bt.main.bench.at(-1) - (100 * S.at(-1)) / S[0]) < 1e-12);
  check('stats finite', [st.perYear, st.volYear, st.ratio, st.maxDrawdown, st.costsPerYear, st.positiveMonths].every(Number.isFinite));
  check('stats() of one run equals the stats of backtest()', stats(s, bt.main).total === st.total);
});

console.log(`\n${passed} checks passed, ${failures.length} failed.`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures.slice(0, 40)) console.log('  ' + f);
  process.exit(1);
}
