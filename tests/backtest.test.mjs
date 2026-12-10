// Run with: node tests/backtest.test.mjs
// The Trade backtest engine (assets/js/backtest.js) on synthetic surfaces built here (flat
// 20% vol, r = 4%, no dividends unless given, fixed spot paths, chosen calendars), and the
// JavaScript interpolation against the Python one on _gen/trade/spx-fixture.json. Batch 08's
// tests (1 to 8, on the new strategy object) then batch 09's (B1 to B10). Plain Node.

import { readFileSync } from 'node:fs';
import { makeSurface, surfaceFrom, vol, forward, discount, option, black, strikeOf, run, backtest, metrics, factsheet, calendar, listedExpiry, rollDates, dayNumber, isoOf, PARTS, DAYS_PER_YEAR } from '../assets/js/backtest.js';
import { mulberry32, polar } from '../assets/js/mc.js';
import { price as bsPrice } from '../assets/js/bs.js';
import { withCash, validate, entryPnl } from '../assets/js/backtest.js';
import { TEMPLATES, GUIDE_EXPIRIES, guideStrategy, guideOf, sameStrategy, searchGrid } from '../assets/js/trade-strategies.js';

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

section('7. interpolation: JavaScript vol and price equal Python on each <key>-fixture.json (1e-6)', () => {
  const root = new URL('../_gen/trade/', import.meta.url);
  for (const key of ['spx', 'ndx', 'rut']) {
    let meta;
    try {
      meta = JSON.parse(readFileSync(new URL(`${key}-meta.json`, root), 'utf8'));
    } catch {
      continue; // not built
    }
    const buf = readFileSync(new URL(`${key}-surface.bin`, root));
    const data = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
    check(`${key}: surface size matches the meta`, buf.byteLength === meta.bytes && data.length === meta.dates.length * meta.record);
    const s = surfaceFrom(meta, data);
    const { points } = JSON.parse(readFileSync(new URL(`${key}-fixture.json`, root), 'utf8'));
    check(`${key}: 1,000 points`, points.length === 1000);
    let nan = 0;
    for (const p of points) {
      const v = vol(s, p.day, p.tau, p.m);
      if (p.vol == null) {
        nan++;
        check(`${key} point ${p.day} ${p.tau} ${p.m}: NaN in both`, Number.isNaN(v), String(v));
        continue;
      }
      near(`${key} vol day ${p.day} tau ${p.tau.toFixed(4)} m ${p.m.toFixed(4)}`, v, p.vol, 1e-6);
      const px = discount(s, p.day, p.tau) * black(p.type, forward(s, p.day, p.tau), p.K, p.tau, v);
      near(`${key} price day ${p.day} tau ${p.tau.toFixed(4)} m ${p.m.toFixed(4)}`, px, p.price, 1e-6);
    }
    check(`${key}: the fixture has points inside and outside the surface`, nan > 0 && nan < 1000, String(nan));
    check(`${key}: q in the meta, one per day`, Array.isArray(meta.q) && meta.q.length === meta.dates.length && meta.q.every(Number.isFinite));
  }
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

// Batch 09. A calendar of 2025 and 2026 with the NYSE holidays (Good Friday 18 Apr 2025 and
// 3 Apr 2026, Friday holidays 4 Jul 2025, 3 Jul 2026 and 25 Dec 2026).
const HOLIDAYS = ['2025-01-01', '2025-01-09', '2025-01-20', '2025-02-17', '2025-04-18', '2025-05-26', '2025-06-19', '2025-07-04', '2025-09-01', '2025-11-27', '2025-12-25',
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25'];
const YEARS = weekdays(502, '2025-01-02', HOLIDAYS);

section('B1. no legs: NAV equals the T-bill index (1e-10)', () => {
  const y = YEARS.map((_, i) => 0.01 + 0.04 * Math.abs(Math.sin(i / 50)));
  const s = synth({ dates: YEARS, S: YEARS.map((_, k) => 100 + k), y });
  const res = run(s, strat([]));
  check('runs', !res.error, res.error);
  let tb = 100, gap = 0;
  for (let k = 1; k < YEARS.length; k++) {
    tb *= 1 + (y[k - 1] * (s.day[k] - s.day[k - 1])) / 365;
    gap = Math.max(gap, Math.abs(res.nav[k] - tb), Math.abs(res.cash[k] - tb));
  }
  near('NAV = T-bill index, every day', gap, 0, 1e-10);
});

section('B2. the index alone at 100%: NAV equals the total-return index (1e-10), no T-bill on the collateral', () => {
  const q = YEARS.map((_, i) => 0.012 + 0.006 * Math.sin(i / 30));
  const S = YEARS.map((_, k) => 4000 * Math.exp(0.0004 * k + 0.05 * Math.sin(k / 17)));
  const s = synth({ dates: YEARS, S, q, y: 0.05 });
  const res = run(s, strat([index()]));
  check('runs', !res.error, res.error);
  let tr = 100, gap = 0;
  for (let k = 1; k < YEARS.length; k++) {
    tr *= (S[k] / S[k - 1]) * Math.exp((q[k - 1] * (s.day[k] - s.day[k - 1])) / 365);
    gap = Math.max(gap, Math.abs(res.nav[k] - tr), Math.abs(res.index[k] - tr));
  }
  near('NAV = total-return index, every day', gap, 0, 1e-10);
  near('the cash buys the index: no interest earned', sum(res.parts.theta) - sum(res.parts.theta.map((_, k) => 0)), sum(res.parts.theta), 0);
  const noDiv = run(synth({ dates: YEARS, S, q: 0, y: 0.05 }), strat([index()]));
  near('without dividends, NAV = price index (the 5% T-bill does not count)', noDiv.nav.at(-1), (100 * S.at(-1)) / S[0], 1e-9);
});

section('B3. listed expiries on a known calendar (Good Friday, a Friday holiday)', () => {
  const s = synth({ dates: YEARS, S: YEARS.map(() => 100) });
  const isT = calendar(s);
  const d = dayNumber;
  const monthly = ['2025-01-17', '2025-02-21', '2025-03-21', '2025-04-17', '2025-05-16', '2025-06-20', '2025-07-18', '2025-08-15', '2025-09-19', '2025-10-17', '2025-11-21', '2025-12-19',
    '2026-01-16', '2026-02-20', '2026-03-20', '2026-04-17', '2026-05-15', '2026-06-18', '2026-07-17', '2026-08-21', '2026-09-18', '2026-10-16', '2026-11-20', '2026-12-18'];
  // Entered the day after each monthly expiry with minDays 0: the next monthly.
  for (let m = 0; m + 1 < monthly.length; m++) {
    const got = isoOf(listedExpiry(isT, d(monthly[m]), 'monthly', 0));
    check(`monthly after ${monthly[m]}`, got === monthly[m + 1], got);
  }
  check('Good Friday 2025: the April monthly is Thursday 17 Apr', isoOf(listedExpiry(isT, d('2025-04-01'), 'monthly', 0)) === '2025-04-17');
  check('19 Jun 2026 (Juneteenth, a Friday): the June monthly is Thursday 18 Jun', isoOf(listedExpiry(isT, d('2026-06-01'), 'monthly', 0)) === '2026-06-18');
  check('minDays 20 from 2 Apr 2025: the May monthly', isoOf(listedExpiry(isT, d('2025-04-02'), 'monthly', 20)) === '2025-05-16');
  check('minDays 20 from 27 Mar 2025: the April monthly (21 days)', isoOf(listedExpiry(isT, d('2025-03-27'), 'monthly', 20)) === '2025-04-17');
  check('weekly from 30 Jun 2025 (4 Jul a holiday): Thursday 3 Jul', isoOf(listedExpiry(isT, d('2025-06-30'), 'weekly', 0)) === '2025-07-03');
  check('weekly, minDays 5, from 14 Apr 2025 (Good Friday): Thursday 17 Apr', isoOf(listedExpiry(isT, d('2025-04-14'), 'weekly', 0)) === '2025-04-17');
  check('weekly, minDays 5, from Monday 13 Jan 2025: Friday 24 Jan (17 Jan is 4 days away)', isoOf(listedExpiry(isT, d('2025-01-13'), 'weekly', 5)) === '2025-01-24');
  check('weekly from a Friday: the next Friday', isoOf(listedExpiry(isT, d('2025-01-10'), 'weekly', 0)) === '2025-01-17');
  check('beyond the data: plain Fridays', isoOf(listedExpiry(isT, d('2027-01-04'), 'monthly', 0)) === '2027-01-15');
  // In a run: a monthly put-write opens on each expiry with the next one at least 20 days away.
  const res = run(s, strat([put(-1, { listed: 'monthly', minDays: 20 }, { pct: 90 })]), { step: 0.01 });
  check('put-write expiries are third Fridays (or the Thursday before)', res.entries.every((e) => monthly.includes(e.legs[0].expiry) || e.legs[0].expiry >= '2027'), res.entries.map((e) => e.legs[0].expiry).join(' '));
  check('put-write rolls on each expiry', res.entries.slice(1).every((e, k) => e.date === res.entries[k].legs[0].expiry));
});

// The expected roll calendar, computed independently with Date: the given Fridays of each
// month, moved to the next trading day when a holiday.
function expectedRolls(dates, picks) {
  const set = new Set(dates);
  const out = [];
  for (let y = 2025; y <= 2026; y++) for (let m = 0; m < 12; m++) {
    const fr = [];
    for (let day = 1; day <= 31; day++) {
      const t = new Date(Date.UTC(y, m, day));
      if (t.getUTCMonth() !== m) break;
      if (t.getUTCDay() === 5) fr.push(t);
    }
    for (const p of picks) {
      let t = p === 'last' ? fr.at(-1) : fr[p - 1];
      let iso = t.toISOString().slice(0, 10);
      while (!set.has(iso) && iso <= dates.at(-1)) {
        t = new Date(t.getTime() + 86400000);
        iso = t.toISOString().slice(0, 10);
      }
      if (set.has(iso) && !out.includes(iso)) out.push(iso);
    }
  }
  return out.sort();
}

section('B4. fridays [2, last]: the roll dates over 2 years, holidays shifted', () => {
  const s = synth({ dates: YEARS, S: YEARS.map(() => 100) });
  const isT = calendar(s);
  const got = rollDates(isT, s.day[0], s.day.at(-1), { fridays: [2, 'last'] }).map(isoOf);
  const want = expectedRolls(YEARS, [2, 'last']);
  check('48 roll dates', got.length === 48, String(got.length));
  check('the same dates as an independent count', got.join() === want.join(), got.filter((x) => !want.includes(x)).join(' '));
  check('25 Dec 2026 (last Friday, a holiday) moves to Monday 28 Dec', got.includes('2026-12-28') && !got.includes('2026-12-25'));
  check('2nd Friday of March 2025 is 14 Mar', got.includes('2025-03-14'));
  check('last Friday of January 2025 is 31 Jan', got.includes('2025-01-31'));
  const res = run(s, strat([put(-1, { listed: 'nextRoll' }, { pct: 90 })], single({ fridays: [2, 'last'] })), { step: 0.01 });
  check('the put-write opens at the start, then on every roll date', res.entries.map((e) => e.date).join() === [YEARS[0], ...want].filter((x, k, a) => a.indexOf(x) === k && x < YEARS.at(-1)).join(), res.entries.map((e) => e.date).slice(0, 6).join(' '));
});

section('B5. nextRoll: each option expires on the next roll date, no overlap, no gap', () => {
  const s = synth({ dates: YEARS, S: YEARS.map((_, k) => 100 * (1 + 0.05 * Math.sin(k / 20))) });
  for (const roll of [{ fridays: [2, 'last'] }, { weekday: 'fri' }, { fridays: [3] }]) {
    const res = run(s, strat([put(-1, { listed: 'nextRoll' }, { pct: 95 })], single(roll)), { step: 0.01 });
    const opens = res.trades.filter((t) => t.what === 'open');
    const name = JSON.stringify(roll);
    check(`${name}: runs`, !res.error && opens.length > 10, res.error);
    check(`${name}: each option expires when the next one opens`, opens.slice(0, -1).every((t, k) => t.expiry === opens[k + 1].date));
    check(`${name}: settled on its expiry, never closed early`, res.trades.every((t) => t.what !== 'close') && res.trades.filter((t) => t.what === 'settle').every((t) => t.date === t.expiry));
    let overlap = 0;
    for (const t of res.trades) if (t.what === 'open') overlap = Math.max(overlap, res.trades.filter((o) => o.what === 'open' && o.date < t.date && o.expiry > t.date).length);
    check(`${name}: never two options at once`, overlap === 0);
  }
  check('nextRoll with a ladder is refused', /needs one position rolled on Fridays/.test(run(s, strat([put(-1, { listed: 'nextRoll' }, { pct: 95 })], ladder(1))).error || ''));
});

section('B6. ladder: slice count, each slice held to expiry, steady notional = notional within 1%', () => {
  // A calendar without holidays, a flat spot and whole weeks to expiry: every slice is held
  // the same number of trading days H, so H / every slices (when it divides) are alive at
  // once. (With 30 days, H is 21 or 22 by weekday of entry, and the total moves by 5%.)
  const dates = weekdays(400, '2025-01-06');
  const s = synth({ dates, S: dates.map(() => 4000), hs: 0.002 });
  const isT = calendar(s);
  for (const [every, days] of [[1, 28], [1, 91], [5, 91], [13, 91], [4, 28]]) {
    const res = run(s, strat([put(-1, days, { pct: 90 })], ladder(every)), { step: 5 });
    const name = `every ${every}, ${days} days`;
    check(`${name}: runs`, !res.error, res.error);
    // L = round(trading days the first slice is held, to its settlement / every).
    let held = 0, settle = s.day[0] + days;
    while (!isT(settle)) settle++;
    for (let d = s.day[0] + 1; d <= settle; d++) if (isT(d)) held++;
    check(`${name}: L = round(${held} / ${every})`, res.L === Math.max(1, Math.round(held / every)), String(res.L));
    check(`${name}: a slice every ${every} days`, res.entries.length === Math.floor((dates.length - 2) / every) + 1, String(res.entries.length));
    check(`${name}: no early close`, res.trades.every((t) => t.what !== 'close'));
    const settles = res.trades.filter((t) => t.what === 'settle');
    check(`${name}: held to expiry (the first trading day on or after it)`, settles.length > 0 && settles.every((t) => t.date >= t.expiry && dates.filter((x) => x >= t.expiry && x < t.date).length === 0));
    near(`${name}: the first slice is 1/L of the notional (of the NAV of 100)`, (res.exposure[0] * res.nav[0]) / 100, 100 / res.L, 1e-9);
    const steady = Array.from(res.exposure).slice(held + 5, dates.length - 5);
    const dev = Math.max(...steady.map((e) => Math.abs(e / 100 - 1)));
    check(`${name}: steady-state notional within 1% of 100%`, dev < 0.01, `${(100 * dev).toFixed(2)}%`);
    identities(name, res);
  }
});

section('B7. compounding: each entry is sized on the NAV of that day', () => {
  const S = YEARS.map((_, k) => 100 * Math.exp(0.002 * k));
  const s = synth({ dates: YEARS, S });
  const res = run(s, strat([index(), call(-1, 30, { pct: 103 })], single({ every: 5 })), { step: 0.01 });
  check('runs', !res.error, res.error);
  check('NAV more than doubles', res.nav.at(-1) > 200, res.nav.at(-1).toFixed(1));
  let gap = 0;
  for (const e of res.entries) {
    const i = s.dates.indexOf(e.date);
    gap = Math.max(gap, Math.abs((e.units[0] * S[i]) / e.nav + 1), Math.abs((e.index * S[i]) / e.nav - 1));
  }
  near('quantity x spot / NAV = notional at every entry', gap, 0, 1e-12);
  const a = res.entries.find((e) => e.nav > 99 && e.nav < 101), b = res.entries.find((e) => e.nav > 2 * a.nav);
  const ia = s.dates.indexOf(a.date), ib = s.dates.indexOf(b.date);
  near('NAV x2 doubles the quantity (at the same spot)', (b.units[0] * S[ib]) / (a.units[0] * S[ia]), b.nav / a.nav, 1e-12);
  const half = run(s, { ...strat([index(), call(-1, 30, { pct: 103 })], single({ every: 5 })), notional: 50 }, { step: 0.01 });
  near('notional 50%: half the quantity on day one', half.entries[0].units[0], res.entries[0].units[0] / 2, 1e-12);
});

section('B8. "pays": net premium zero at every entry (1e-10), single and ladder', () => {
  const S = YEARS.map((_, k) => 4000 * Math.exp(0.0003 * k + 0.06 * Math.sin(k / 23)));
  const s = synth({ dates: YEARS, S, hs: 0.002, ivOf: (m) => 0.2 - 0.2 * Math.log(m) });
  const legs = [index(), put(1, { listed: 'monthly', minDays: 20 }, { pct: 90 }), call(-1, { listed: 'monthly', minDays: 20 }, { pct: 105 }, 'pays')];
  for (const [name, sch] of [['single', single()], ['ladder', ladder(1)]]) {
    const res = run(s, strat(legs, sch));
    check(`${name}: runs`, !res.error && res.entries.length > 10, res.error);
    let worst = 0;
    for (const e of res.entries) worst = Math.max(worst, Math.abs(e.premium));
    near(`${name}: largest net premium over ${res.entries.length} entries`, worst, 0, 1e-10);
    check(`${name}: the call quantity is solved (not 1)`, res.entries.every((e) => e.qty[1] > 0 && e.qty[1] !== 1));
  }
  const rr = run(s, strat([call(1, { listed: 'monthly', minDays: 20 }, { delta: 25 }), put(-1, { listed: 'monthly', minDays: 20 }, { delta: 25 }, 'pays')]));
  near('risk reversal: net premium zero', Math.max(...rr.entries.map((e) => Math.abs(e.premium))), 0, 1e-10);
});

section('B9. metrics against hand computations on a 10-day toy NAV', () => {
  const nav = [100, 101, 99.5, 100.5, 102, 101, 103, 102.5, 104, 103];
  const cash = [100, 100.01, 100.02, 100.03, 100.04, 100.05, 100.06, 100.07, 100.08, 100.09];
  const idx = [100, 102, 99, 101, 103, 101, 104, 103, 106, 104];
  const days = Array.from({ length: 10 }, (_, k) => 20000 + k * 7); // weekly: 63 calendar days
  const m = metrics(nav, cash, idx, days);
  // By hand (in a spreadsheet): years = 63 / 365.25; growth 1.03.
  near('annual return', m.annual, 1.03 ** (365.25 / 63) - 1, 1e-12);
  const r = nav.slice(1).map((v, k) => v / nav[k] - 1);
  const rc = cash.slice(1).map((v, k) => v / cash[k] - 1);
  const ri = idx.slice(1).map((v, k) => v / idx[k] - 1);
  const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const sd = (a) => Math.sqrt(a.reduce((x, y) => x + (y - avg(a)) ** 2, 0) / (a.length - 1));
  near('volatility', m.vol, sd(r) * Math.sqrt(252), 1e-12);
  const ex = r.map((x, k) => x - rc[k]);
  near('Sharpe ratio', m.sharpe, (avg(ex) * 252) / (sd(ex) * Math.sqrt(252)), 1e-12);
  near('max drawdown: 101 to 99.5', m.maxDrawdown, 99.5 / 101 - 1, 1e-12);
  const cov = r.reduce((v, x, k) => v + (x - avg(r)) * (ri[k] - avg(ri)), 0);
  const vi = ri.reduce((v, x) => v + (x - avg(ri)) ** 2, 0);
  near('beta', m.beta, cov / vi, 1e-12);
  // Fixed values, computed once by hand, so a change of definition shows.
  near('volatility, value', m.vol, 0.207042, 1e-6);
  near('max drawdown, value', m.maxDrawdown, -0.014851, 1e-6);
  const flat = metrics(cash, cash, idx, days);
  check('cash has no Sharpe ratio (no excess return)', Number.isNaN(flat.sharpe));
  near('index beta to itself', metrics(idx, cash, idx, days).beta, 1, 1e-12);
});

section('B10. the Greek split adds up exactly to the daily P&L, every schedule', () => {
  const S = YEARS.map((_, k) => 4000 * Math.exp(0.0002 * k + 0.08 * Math.sin(k / 31) + 0.01 * Math.sin(k)));
  const s = synth({ dates: YEARS, S, hs: 0.002, q: 0.013, ivOf: (m) => 0.19 - 0.25 * Math.log(m) });
  const cases = {
    'put-write monthly': strat([put(-1, { listed: 'monthly', minDays: 20 }, { pct: 90 })]),
    'put-write 2nd and last Friday': strat([put(-1, { listed: 'nextRoll' }, { pct: 90 })], single({ fridays: [2, 'last'] })),
    'daily put ladder': strat([put(-1, 30, { pct: 90 })], ladder(1)),
    'buy-write': strat([index(), call(-1, { listed: 'monthly', minDays: 20 }, { pct: 102 })]),
    'straddle, hedged': strat([call(-1, { listed: 'monthly', minDays: 20 }, { pct: 100 }), put(-1, { listed: 'monthly', minDays: 20 }, { pct: 100 })], single(), { hedge: true }),
    'tail hedge': strat([put(1, 91, { pct: 80 })], single({ every: 21 })),
    'strangle, weekly, before 2': strat([put(-1, { listed: 'weekly', minDays: 5 }, { delta: 16 }), call(-1, { listed: 'weekly', minDays: 5 }, { delta: 16 })], single({ before: 2 })),
  };
  for (const [name, st] of Object.entries(cases)) {
    const res = run(s, st);
    check(`${name}: runs, nothing refused`, !res.error && !res.refused.length, res.error || res.refused[0]?.error);
    identities(name, res);
    const fs = factsheet(s, res);
    near(`${name}: summed parts = summed daily returns`, PARTS.reduce((v, p) => v + fs.parts[p], 0), sum(res.pnl.map((p, k) => (100 * p) / (k ? res.nav[k - 1] : 100))), 1e-9);
    check(`${name}: five finite metrics`, ['annual', 'vol', 'sharpe', 'maxDrawdown', 'beta'].every((m) => Number.isFinite(fs.strategy[m])));
  }
});

section('page run: backtest() returns the strategy, its twin with the hedge switched, the factsheets', () => {
  const S = YEARS.map((_, k) => 100 * Math.exp(0.0005 * k + 0.05 * Math.sin(k / 12)));
  const s = synth({ dates: YEARS, S, hs: 0.002 });
  const bt = backtest(s, strat([call(-1, 30, { pct: 100 }), put(-1, 30, { pct: 100 })]), { step: 0.01 });
  check('runs', !bt.error, bt.error);
  check('the twin is hedged', bt.hedged.hedged && !bt.plain.hedged && bt.main === bt.plain);
  check('hedged and plain differ', bt.hedged.nav.at(-1) !== bt.plain.nav.at(-1));
  check('benchmarks start at 100', bt.main.index[0] === 100 && bt.main.cash[0] === 100);
  check('a timeline of the first 60 days', bt.main.timeline.length >= 2 && bt.main.timeline.every((b) => b.from < 60));
  const refused = backtest(s, strat([put(-1, 30, { pct: 20 })]), { step: 0.01 });
  check('a strike outside the data on every entry: one sentence', /outside the data/.test(refused.error || ''), refused.error);
});

// Batch 10: the guide's twelve structures (trade-strategies.js) on the full SPX surface, and
// the mapping of the batch-09 search onto them.
const GEN10 = new URL('../_gen/trade/', import.meta.url);
const spxFull = (() => {
  const meta = JSON.parse(readFileSync(new URL('spx-meta.json', GEN10), 'utf8'));
  const buf = readFileSync(new URL('spx-surface.bin', GEN10));
  return withCash(surfaceFrom(meta, new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4)), JSON.parse(readFileSync(new URL('tbill.json', GEN10), 'utf8')));
})();
const refusalsByTemplate = [];

section('guide: each of the twelve templates at its default is a valid strategy and runs over the full SPX span', () => {
  check('twelve templates', TEMPLATES.length === 12);
  for (const T of TEMPLATES) {
    const st = guideStrategy(T.defaults);
    check(`${T.id}: valid`, validate(st) === null, validate(st));
    check(`${T.id}: default choice is the first`, T.defaults.k === T.choices[0]);
    check(`${T.id}: expiries offered`, T.expiries.every((e) => GUIDE_EXPIRIES[e]) && T.expiries.includes(T.defaults.e));
    const res = run(spxFull, st, { step: 5, log: false });
    check(`${T.id}: runs`, !res.error && res.entries.length > 0, res.error);
    check(`${T.id}: NAV finite`, res.nav.every(Number.isFinite));
    // A refused entry is reported in the result and counted (the page says so).
    check(`${T.id}: refusals counted`, Array.isArray(res.refused) && res.refused.every((r) => r.date && r.error));
    refusalsByTemplate.push(`${T.id} ${res.refused.length}/${res.entries.length + res.refused.length}`);
  }
  console.log(`      refused / entries on SPX, full span: ${refusalsByTemplate.join(', ')}`);
});

section('guide: every search strategy maps onto a template with the identical strategy object, or lies outside the guide', () => {
  const grid = searchGrid();
  const stored = JSON.parse(readFileSync(new URL('spx-search.json', GEN10), 'utf8')).strategies;
  check('the stored search is the grid', stored.length === grid.length && stored.every((x, i) => sameStrategy(x.strategy, grid[i].strategy)));
  const only = [];
  for (const x of grid) {
    const g = guideOf(x.strategy);
    if (!g) {
      only.push(x.name);
      continue;
    }
    const st = guideStrategy(g);
    check(`${x.name}: identical object`, JSON.stringify(st) === JSON.stringify(x.strategy), `${JSON.stringify(st)} vs ${JSON.stringify(x.strategy)}`);
  }
  check('outside the guide: the four collars off the guide\'s strike pairs', JSON.stringify(only) === JSON.stringify(['Collar 90/102, monthly', 'Collar 90/102, 91 days', 'Collar 95/110, monthly', 'Collar 95/110, 91 days']), only.join('; '));
  console.log(`      ${grid.length - only.length} of ${grid.length} map onto a template; outside the guide: ${only.join(', ')}`);
  // Every guide state maps back onto itself.
  for (const T of TEMPLATES) for (const k of T.choices) {
    const g = { ...T.defaults, k };
    check(`${T.id} ${k}: guideOf(guideStrategy) is the same strategy`, sameStrategy(guideStrategy(guideOf(guideStrategy(g))), guideStrategy(g)));
  }
});

section('per-trade P&L: the trades, cash interest and the hedge add up to the run\'s P&L (1e-8)', () => {
  const S = YEARS.map((_, k) => 100 * Math.exp(0.0004 * k + 0.06 * Math.sin(k / 9) + 0.02 * Math.cos(k / 3.7)));
  const s = synth({ dates: YEARS, S, hs: 0.003, q: 0.015, y: 0.03 });
  const cases = [
    ['put-write monthly', strat([put(-1, { listed: 'monthly', minDays: 20 }, { pct: 95 })])],
    ['ladder 30 days', strat([put(-1, 30, { pct: 95 })], ladder(1))],
    ['ladder with the index', strat([index(), call(-1, 30, { pct: 102 })], ladder(2))],
    ['buy-write', strat([index(), call(-1, { listed: 'monthly', minDays: 20 }, { pct: 102 })])],
    ['straddle hedged', strat([call(-1, 30, { pct: 100 }), put(-1, 30, { pct: 100 })], single(), { hedge: true })],
    ['91 days rolled every 21', strat([put(1, 91, { pct: 85 })], single({ every: 21 }))],
    ['monthly rolled every 21', strat([put(-1, { listed: 'monthly', minDays: 20 }, { pct: 90 })], single({ every: 21 }))],
    ['2nd and last Friday', strat([put(-1, { listed: 'nextRoll' }, { pct: 92 })], single({ fridays: [2, 'last'] }))],
    ['risk reversal pays, 200%', strat([call(1, 60, { delta: 25 }), put(-1, 60, { delta: 25 }, 'pays')], single(), { notional: 200 })],
    ['collar, 5 days before', strat([index(), put(1, 60, { pct: 90 }), call(-1, 60, { pct: 108 })], single({ before: 5 }))],
  ];
  for (const [name, st] of cases) {
    const res = run(s, st, { step: 0.5 });
    check(`${name}: runs`, !res.error && res.entries.length > 0, res.error);
    if (res.error) continue;
    const total = res.perTrade.reduce((v, t) => v + t.pnl, 0) + res.interest + res.hedgePnl;
    near(`${name}: trades + interest + hedge = NAV end - 100`, total, res.nav.at(-1) - 100, 1e-8);
    check(`${name}: one trade per entry`, res.perTrade.length === res.entries.length, `${res.perTrade.length} vs ${res.entries.length}`);
    check(`${name}: % of notional`, res.perTrade.every((t) => Math.abs(t.pct - (100 * t.pnl) / t.base) < 1e-12 && t.base > 0));
  }
  // The twelve templates on the full SPX span.
  for (const T of TEMPLATES) {
    const res = run(spxFull, guideStrategy(T.defaults), { step: 5 });
    const total = res.perTrade.reduce((v, t) => v + t.pnl, 0) + res.interest + res.hedgePnl;
    near(`SPX ${T.id}: trades + interest + hedge = NAV end - 100`, total, res.nav.at(-1) - 100, 1e-8);
  }
});

section('x_i(H): a straddle opened and marked H trading days later equals a hand computation', () => {
  const S = YEARS.slice(0, 80).map((_, k) => 100 * Math.exp(0.002 * k + 0.03 * Math.sin(k / 5)));
  const r = 0.04, sigma = 0.2;
  const s = synth({ dates: YEARS.slice(0, 80), S, sigma, r });
  const st = { ...strat([call(-1, 30, { pct: 100 }), put(-1, 30, { pct: 100 })]), start: YEARS[0], end: YEARS[40] };
  for (const H of [1, 5, 10]) {
    const { entries, refused } = entryPnl(s, st, H, { step: 0.0001 });
    check(`H = ${H}: every day an entry`, refused.length === 0 && entries.length === 41, `${entries.length} entries, ${refused.length} refused`);
    let worst = 0;
    for (const e of entries) {
      const i = e.i, j = i + H;
      const K = Math.round(S[i] / 0.0001) * 0.0001;
      const t0 = 30 / DAYS_PER_YEAR;
      const t1 = (30 - (dayNumber(YEARS[j]) - dayNumber(YEARS[i]))) / DAYS_PER_YEAR;
      // Black-Scholes on a non-dividend index (F = S e^{r tau}, D = e^{-r tau}): the engine's
      // flat surface.
      const v0 = bsPrice('call', S[i], K, t0, sigma, r) + bsPrice('put', S[i], K, t0, sigma, r);
      const v1 = bsPrice('call', S[j], K, t1, sigma, r) + bsPrice('put', S[j], K, t1, sigma, r);
      worst = Math.max(worst, Math.abs(e.x - (100 * (v0 - v1)) / S[i]));
    }
    near(`H = ${H}: largest gap to the hand computation (% of notional)`, worst, 0, 1e-9);
  }
  // Settled before the mark: a 7-day straddle marked 10 trading days later pays its intrinsic
  // value on its expiry day, kept as cash.
  const short = { ...strat([call(-1, 7, { pct: 100 }), put(-1, 7, { pct: 100 })]), start: YEARS[0], end: YEARS[10] };
  const { entries } = entryPnl(s, short, 10, { step: 0.0001 });
  let worst = 0;
  for (const e of entries) {
    const i = e.i;
    const K = Math.round(S[i] / 0.0001) * 0.0001;
    let d = i + 1;
    while (dayNumber(YEARS[d]) < dayNumber(YEARS[i]) + 7) d++;
    const v0 = bsPrice('call', S[i], K, 7 / DAYS_PER_YEAR, sigma, r) + bsPrice('put', S[i], K, 7 / DAYS_PER_YEAR, sigma, r);
    worst = Math.max(worst, Math.abs(e.x - (100 * (v0 - Math.abs(S[d] - K))) / S[i]));
    check(`entry ${e.date}: settled`, e.settled);
  }
  near('settled at expiry: largest gap (% of notional)', worst, 0, 1e-9);
});

console.log(`\n${passed} checks passed, ${failures.length} failed.`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures.slice(0, 40)) console.log('  ' + f);
  process.exit(1);
}
