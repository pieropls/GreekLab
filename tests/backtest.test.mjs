// Run with: node tests/backtest.test.mjs
// The Trade backtest engine (assets/js/backtest.js) on synthetic surfaces built here (flat
// 20% vol, r = 4%, no dividends unless given, fixed spot paths, chosen calendars), and the
// JavaScript interpolation against the Python one on _gen/trade/spx-fixture.json. Batch 08's
// tests (1 to 8, on the new strategy object). Plain Node.

import { readFileSync } from 'node:fs';
import { makeSurface, surfaceFrom, vol, forward, discount, option, black, strikeOf, run, backtest, metrics, factsheet, calendar, listedExpiry, rollDates, dayNumber, isoOf, PARTS, DAYS_PER_YEAR } from '../assets/js/backtest.js';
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

// Weekdays from a date, without the holidays given.
function weekdays(n, from = '2025-01-06', holidays = []) {
  const out = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); out.length < n; t += 86400000) {
    const d = new Date(t).toISOString().slice(0, 10);
    if (new Date(t).getUTCDay() % 6 && !holidays.includes(d)) out.push(d);
  }
  return out;
}

// A synthetic surface: the spot path S, flat vol (or ivOf(m) by moneyness), rate r, dividend
// yield q (F = S e^{(r - q) tau}, D = e^{-r tau}), half-spread hs in vol, cash yield y (r
// unless given), q and y constants or arrays by day.
function synth({ dates, S, sigma = 0.2, r = 0.04, q = 0, y = null, hs = 0, ivOf = null }) {
  const n = dates.length, NT = TENORS.length, NM = MONEYNESS.length;
  const meta = { dates, tenors: TENORS, moneyness: MONEYNESS, fields: FIELDS };
  const lnFS = new Float64Array(n * NT), lnD = new Float64Array(n * NT);
  const iv = new Float64Array(n * NT * NM), h = new Float64Array(n * NT * NM);
  for (let i = 0; i < n; i++) {
    TENORS.forEach((d, t) => {
      lnFS[i * NT + t] = ((r - (Array.isArray(q) ? q[i] : q)) * d) / DAYS_PER_YEAR;
      lnD[i * NT + t] = (-r * d) / DAYS_PER_YEAR;
      MONEYNESS.forEach((m, j) => {
        iv[(i * NT + t) * NM + j] = ivOf ? ivOf(m) : sigma;
        h[(i * NT + t) * NM + j] = hs;
      });
    });
  }
  const arr = (v) => Float64Array.from({ length: n }, (_, i) => (Array.isArray(v) ? v[i] : v));
  return makeSurface({ meta, S: Float64Array.from(S), r: arr(r), lnFS, lnD, iv, hs: h, y: arr(y ?? r), q: arr(q) });
}
const sum = (a) => Array.from(a).reduce((x, y) => x + y, 0);
// Legs: an expiry in days (a number) or an expiry object.
const exp = (e) => (typeof e === 'number' ? { days: e } : e);
const call = (side, e, strike, qty = 1) => ({ side, type: 'call', expiry: exp(e), strike, qty });
const put = (side, e, strike, qty = 1) => ({ side, type: 'put', expiry: exp(e), strike, qty });
const index = (side = 1, qty = 1) => ({ side, type: 'index', qty });
const single = (roll = { atExpiry: true }) => ({ mode: 'single', roll });
const ladder = (every = 1) => ({ mode: 'ladder', every });
// One strategy at 100% notional.
const strat = (legs, schedule = single(), more = {}) => ({ legs, schedule, notional: 100, hedge: false, ...more });
// NAV identity of a run: nav[k] = nav[k-1] + pnl[k] and the parts add up to the return.
function identities(name, res) {
  let gap = 0, parts = 0;
  for (let k = 1; k < res.nav.length; k++) {
    gap = Math.max(gap, Math.abs(res.nav[k] - res.nav[k - 1] - res.pnl[k]));
    const sumParts = PARTS.reduce((v, p) => v + res.parts[p][k], 0);
    parts = Math.max(parts, Math.abs(sumParts - (100 * res.pnl[k]) / res.nav[k - 1]));
  }
  near(`${name}: nav moves by the daily P&L`, gap, 0, 1e-9);
  near(`${name}: the parts add up to the daily return`, parts, 0, 1e-10);
}

section('1. long call held to expiry: NAV change = payoff - premium - entry cost (1e-10)', () => {
  const dates = weekdays(23); // 6 Jan to 5 Feb 2025: the 30-day call expires on the last day
  const S = dates.map((_, k) => 100 * Math.exp(0.002 * k + 0.01 * Math.sin(k / 3)));
  const s = synth({ dates, S, hs: 0.002, y: 0 });
  const res = run(s, strat([call(1, 30, { pct: 100 })], single(), { end: '2025-02-05' }), { step: 0.01 });
  check('runs', !res.error, res.error);
  check('one entry', res.entries.length === 1);
  const K = res.entries[0].legs[0].K;
  const tau = 30 / DAYS_PER_YEAR;
  const prem = option(s, 0, 'call', K, tau, 0.2);
  const units = 100 / S[0];
  const cost = units * prem.vega * 0.002;
  const payoff = Math.max(S.at(-1) - K, 0);
  near('strike 100', K, 100, 1e-12);
  near('entry cost = vega x half-spread', res.cost[0], cost, 1e-14);
  near('NAV change (no interest on cash)', res.nav.at(-1) - 100, units * (payoff - prem.value) - cost, 1e-10);
  check('settled on its expiry day', res.trades.some((t) => t.what === 'settle' && t.date === '2025-02-05'));
  identities('long call', res);
});

section('2. long call + short put, same strike and expiry: NAV follows the forward (1e-8)', () => {
  const dates = weekdays(40);
  const S = dates.map((_, k) => 100 * (1 + 0.03 * Math.sin(k / 4) - 0.001 * k));
  const s = synth({ dates, S, y: 0 });
  const res = run(s, strat([call(1, 91, { pct: 100 }), put(-1, 91, { pct: 100 })]), { step: 0.01 });
  check('runs', !res.error, res.error);
  const K = res.entries[0].legs[0].K;
  const units = 100 / S[0];
  const fwd = (i) => {
    const tau = (s.day[0] + 91 - s.day[i]) / DAYS_PER_YEAR;
    return discount(s, i, tau) * (forward(s, i, tau) - K);
  };
  let worst = 0;
  for (let k = 0; k < dates.length; k++) worst = Math.max(worst, Math.abs(res.nav[k] - 100 - units * (fwd(k) - fwd(0))));
  near('largest gap to the forward over 40 days', worst, 0, 1e-8);
});

section('3. "pays": net premium at mid is zero at every entry (1e-10)', () => {
  const dates = weekdays(120);
  const S = dates.map((_, k) => 4000 * Math.exp(0.0015 * k + 0.04 * Math.sin(k / 9)));
  const s = synth({ dates, S, hs: 0.003, ivOf: (m) => 0.2 - 0.15 * Math.log(m) });
  const res = run(s, strat([call(1, 30, { pct: 102 }), put(-1, 182, { delta: 25 }, 'pays')], single({ every: 5 })));
  check('runs', !res.error, res.error);
  check('re-struck every 5 days', res.entries.length === 24, String(res.entries.length));
  for (const e of res.entries) near(`net premium on ${e.date}`, e.premium, 0, 1e-10);
  const both = strat([call(1, 30, { pct: 102 }), put(1, 182, { delta: 25 }, 'pays')], single({ every: 5 }));
  const r2 = run(s, both);
  check('paying on the same side is refused in one sentence', r2.entries.length === 0 && /cannot: it costs premium too/.test(r2.refused[0]?.error || ''), r2.refused[0]?.error);
  check('only paying lines is refused', /needs another option line/.test(run(s, strat([put(-1, 30, { pct: 95 }, 'pays')])).error || ''));
});

section('4. P&L by Greek adds up exactly; small residual on a smooth path', () => {
  const dates = weekdays(60);
  const S = dates.map((_, k) => 100 * (1 + 0.02 * Math.sin(k / 10)));
  const s = synth({ dates, S, hs: 0.002 });
  for (const [name, legs] of [['straddle', [call(1, 91, { pct: 100 }), put(1, 91, { pct: 100 })]], ['call spread', [call(1, 60, { pct: 98 }), call(-1, 60, { pct: 104 })]], ['covered call', [index(), call(-1, 30, { pct: 103 })]]]) {
    for (const hedge of [false, true]) {
      const res = run(s, strat(legs, single({ every: 10 }), { hedge }), { step: 0.01 });
      check(`${name}: runs`, !res.error, res.error);
      identities(`${name}${hedge ? ', hedged' : ''}`, res);
      const resid = sum(res.parts.residual.map(Math.abs));
      const abs = sum(res.pnl.map((p, k) => Math.abs((100 * p) / (k ? res.nav[k - 1] : 100))));
      check(`${name}${hedge ? ', hedged' : ''}: residual below 5% of the absolute P&L`, resid < 0.05 * abs, `${(100 * resid / abs).toFixed(2)}%`);
    }
  }
});

section('5. roll rules: re-strike dates on a known calendar', () => {
  const dates = weekdays(60); // 6 Jan to 28 Mar 2025
  const s = synth({ dates, S: dates.map(() => 100) });
  const legs = [call(1, 14, { pct: 100 })];
  const want = {
    atExpiry: ['2025-01-06', '2025-01-20', '2025-02-03', '2025-02-17', '2025-03-03', '2025-03-17'],
    before: ['2025-01-06', '2025-01-15', '2025-01-24', '2025-02-03', '2025-02-12', '2025-02-21', '2025-03-03', '2025-03-12', '2025-03-21'],
    every: ['2025-01-06', '2025-01-13', '2025-01-20', '2025-01-27', '2025-02-03', '2025-02-10', '2025-02-17', '2025-02-24', '2025-03-03', '2025-03-10', '2025-03-17', '2025-03-24'],
    weekday: ['2025-01-06', '2025-01-10', '2025-01-17', '2025-01-24', '2025-01-31', '2025-02-07', '2025-02-14', '2025-02-21', '2025-02-28', '2025-03-07', '2025-03-14', '2025-03-21'], // not 28 Mar: the last day
  };
  for (const [mode, roll] of [['atExpiry', { atExpiry: true }], ['before', { before: 5 }], ['every', { every: 5 }], ['weekday', { weekday: 'fri' }]]) {
    const res = run(s, strat(legs, single(roll)), { step: 0.01 });
    const got = res.entries.map((e) => e.date);
    check(`${mode}: re-strike dates`, got.join() === want[mode].join(), got.join(' '));
  }
  check('at expiry: each new option opens on the day the last one settles', (() => {
    const r = run(s, strat(legs), { step: 0.01 });
    return r.trades.filter((t) => t.what === 'settle').every((t) => r.trades.some((o) => o.what === 'open' && o.date === t.date));
  })());
  check('a roll before expiry longer than the expiry is refused', /needs options with more days than that/.test(run(s, strat(legs, single({ before: 20 }))).error || ''));
});

section('6. hedged long straddle on paths at the surface vol: mean P&L over cash within 2 standard errors of 0', () => {
  const dates = weekdays(23);
  const days = dates.map(dayNumber);
  const z = polar(mulberry32(7));
  const pnl = [];
  for (let p = 0; p < 500; p++) {
    const S = [100];
    for (let k = 1; k < dates.length; k++) {
      const dt = (days[k] - days[k - 1]) / DAYS_PER_YEAR;
      S.push(S[k - 1] * Math.exp((0.04 - 0.02) * dt + 0.2 * Math.sqrt(dt) * z()));
    }
    const s = synth({ dates, S });
    const res = run(s, strat([call(1, 30, { pct: 100 }), put(1, 30, { pct: 100 })], single(), { hedge: true }), { step: 0.01 });
    pnl.push(res.nav.at(-1) - res.cash.at(-1));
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
    const L = { side: 1, type, expiry: { days: tenor }, strike: { delta: target }, qty: 1 };
    const tau = tenor / DAYS_PER_YEAR;
    const k = strikeOf(s, 0, L, tau, 5);
    if (k.error) {
      check(`${type} ${tenor}d delta ${target}: refused only outside the surface`, /outside the data/.test(k.error), k.error);
      continue;
    }
    const F = forward(s, 0, tau);
    const d = (K) => Math.abs(option(s, 0, type, K, tau, vol(s, 0, tau, K / F)).delta);
    const [a, b] = [d(k.K - 2.5), d(k.K + 2.5)].sort((x, y) => x - y);
    check(`${type} ${tenor}d delta ${target}: on the 5-point grid`, k.K % 5 === 0, String(k.K));
    check(`${type} ${tenor}d delta ${target}: target inside the rounding`, a - 1e-12 <= target / 100 && target / 100 <= b + 1e-12, `${a} ${b}`);
  }
});

section('page run: backtest() returns the strategy, its twin with the hedge switched, the factsheets', () => {
  const dates = weekdays(300);
  const S = dates.map((_, k) => 100 * Math.exp(0.0005 * k + 0.05 * Math.sin(k / 12)));
  const s = synth({ dates, S, hs: 0.002 });
  const bt = backtest(s, strat([call(-1, 30, { pct: 100 }), put(-1, 30, { pct: 100 })]), { step: 0.01 });
  check('runs', !bt.error, bt.error);
  check('the twin is hedged', bt.hedged.hedged && !bt.plain.hedged && bt.main === bt.plain);
  check('hedged and plain differ', bt.hedged.nav.at(-1) !== bt.plain.nav.at(-1));
  check('benchmarks start at 100', bt.main.index[0] === 100 && bt.main.cash[0] === 100);
  check('a timeline of the first 60 days', bt.main.timeline.length >= 2 && bt.main.timeline.every((b) => b.from < 60));
  const refused = backtest(s, strat([put(-1, 30, { pct: 20 })]), { step: 0.01 });
  check('a strike outside the data on every entry: one sentence', /outside the data/.test(refused.error || ''), refused.error);
});

console.log(`\n${passed} checks passed, ${failures.length} failed.`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures.slice(0, 40)) console.log('  ' + f);
  process.exit(1);
}
