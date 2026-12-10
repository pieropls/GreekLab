// Backtest engine of the Trade page: pure functions, no DOM.
//
// The surface (scripts/trade/build_surface.py): one record per trading day, S, r, ln(F/S)
// and ln D on the tenor grid, implied vol and half-spread (in vol) on tenor x K/F; the meta
// carries q, the implied dividend yield. Every option is priced from it with Black's formula
// on the forward. Cash earns the 3-month T-bill (_gen/trade/tbill.json, attached by withCash).
//
// A strategy is data (the shelf and the search grid are in trade-strategies.js):
//   { underlying, legs, schedule, notional, hedge, start, end }
//   leg: { side: +1 buys | -1 sells, type: 'call' | 'put' | 'index', expiry, strike, qty }
//     expiry { days: N } (N calendar days after entry) | { listed: 'monthly', minDays } (the
//       first third Friday at least minDays away) | { listed: 'weekly', minDays } (the first
//       Friday) | { listed: 'nextRoll' } (the next date of the roll calendar); a listed Friday
//       that is a holiday becomes the trading day before
//     strike { pct } (% of spot) | { delta } (1 to 99), rounded to the strike step
//     qty: options per unit of index notional, or 'pays' (sized at each entry so that the
//       option premiums net to zero at mid)
//   schedule { mode: 'single', roll } (one position, re-struck by the roll rule:
//       { atExpiry } | { before: N } calendar days | { every: N } trading days |
//       { fridays: [1..4 | 'last'] } | { weekday: 'fri' }; a holiday moves to the next day)
//     | { mode: 'ladder', every: N } (a new slice every N trading days, held to expiry)
//   notional: % of the strategy's value exposed to the index (100: fully collateralised)
//   hedge: daily delta hedge with the index
// Accounting like an index: NAV starts at 100; positions are sized on notional % x NAV at
// entry (returns compound); premiums, costs and the index go through cash, which earns the
// T-bill; the index (leg and hedge) earns its implied dividend, reinvested.

import { normCdf, normPdf } from './bs.js';

export const DAYS_PER_YEAR = 365;
const YEAR_DAYS = 365.25; // calendar years, for annual returns
const TRADING_DAYS = 252;
const DAY_MS = 86400000;
export const PARTS = ['delta', 'gamma', 'vega', 'theta', 'costs', 'residual'];

// ---------------------------------------------------------------------------
// The surface

// From the meta (JSON) and the binary (Float32, little-endian), or from plain arrays (tests).
export function surfaceFrom(meta, data) {
  const NT = meta.tenors.length;
  const NM = meta.moneyness.length;
  const R = meta.fields.reduce((n, f) => n + f.count, 0);
  const n = meta.dates.length;
  if (data.length !== n * R) throw new Error(`surface has ${data.length} values, the meta announces ${n * R}`);
  const field = {};
  let off = 0;
  for (const f of meta.fields) {
    field[f.name] = { off, count: f.count };
    off += f.count;
  }
  const take = (name) => {
    const { off: o, count } = field[name];
    const out = new Float64Array(n * count);
    for (let i = 0; i < n; i++) for (let j = 0; j < count; j++) out[i * count + j] = data[i * R + o + j];
    return out;
  };
  return makeSurface({ meta, S: take('S'), r: take('r'), lnFS: take('lnFS'), lnD: take('lnD'), iv: take('iv'), hs: take('hs') });
}

// y: the cash yield of each day (the parity rate r until withCash attaches the T-bill);
// q: the implied dividend yield (meta.q, or 0).
export function makeSurface({ meta, S, r, lnFS, lnD, iv, hs, y = null, q = null }) {
  const T = Float64Array.from(meta.tenors, (d) => d / DAYS_PER_YEAR);
  const K = Float64Array.from(meta.moneyness, Math.log);
  const day = meta.dates.map(dayNumber);
  const n = meta.dates.length;
  const qq = q || (meta.q && meta.q.length === n ? Float64Array.from(meta.q) : new Float64Array(n));
  return { meta, dates: meta.dates, n, T, K, NT: T.length, NM: K.length, day, S, r, lnFS, lnD, iv, hs, y: y || Float64Array.from(r), q: qq, cash: y ? 'given' : 'parity' };
}

// The T-bill yield of each trading day (the last FRED date on or before it); without the
// file, the parity rate of the surface stays, and s.cash says so.
export function withCash(s, tbill) {
  if (!tbill || !tbill.dates || !tbill.dates.length) return Object.assign(s, { y: Float64Array.from(s.r), cash: 'parity' });
  const y = new Float64Array(s.n);
  let k = 0;
  for (let i = 0; i < s.n; i++) {
    while (k + 1 < tbill.dates.length && tbill.dates[k + 1] <= s.dates[i]) k++;
    y[i] = tbill.yield[k];
  }
  return Object.assign(s, { y, cash: 'tbill' });
}

export async function loadSurface(base, key) {
  const [meta, buf] = await Promise.all([
    fetch(`${base}${key}-meta.json`).then((r) => r.json()),
    fetch(`${base}${key}-surface.bin`).then((r) => r.arrayBuffer()),
  ]);
  const view = new DataView(buf);
  const data = new Float32Array(buf.byteLength / 4);
  for (let i = 0; i < data.length; i++) data[i] = view.getFloat32(4 * i, true);
  return surfaceFrom(meta, data);
}

// Weighted average that skips a zero weight (so a NaN neighbour with no weight does not count).
const lerp = (a, b, f) => (f === 0 ? a : f === 1 ? b : (1 - f) * a + f * b);
// Index j of the grid node at or below x, clamped to [0, n - 2], and the fraction to j + 1.
function bracket(grid, x) {
  let j = 0;
  while (j < grid.length - 2 && grid[j + 1] <= x) j++;
  const f = (x - grid[j]) / (grid[j + 1] - grid[j]);
  return [j, Math.min(1, Math.max(0, f))];
}

// ln(F/S) or ln D at tau: linear between 0 (at tau = 0) and the grid tenors, flat beyond.
export function curveAt(s, i, arr, tau) {
  const { T, NT } = s;
  if (tau <= 0) return 0;
  if (tau >= T[NT - 1]) return arr[i * NT + NT - 1];
  if (tau <= T[0]) return (arr[i * NT] * tau) / T[0];
  const [j, f] = bracket(T, tau);
  return lerp(arr[i * NT + j], arr[i * NT + j + 1], f);
}
export const forward = (s, i, tau) => s.S[i] * Math.exp(curveAt(s, i, s.lnFS, tau));
export const discount = (s, i, tau) => Math.exp(curveAt(s, i, s.lnD, tau));

// Implied vol at (tau in years, m = K / F(tau)) on day i, as build_surface.interp: total
// variance linear in log-moneyness on each grid tenor, then linear in tau between grid
// tenors; below the first tenor, that tenor's vol (flat); NaN outside the grid.
export function vol(s, i, tau, m) {
  const { T, K, NT, NM, iv } = s;
  const k = Math.log(m);
  if (!(tau > 0) || !(k >= K[0] - 1e-12 && k <= K[NM - 1] + 1e-12) || tau > T[NT - 1] + 1e-12) return NaN;
  const [kj, fk] = bracket(K, k);
  const rowW = (t) => lerp(iv[(i * NT + t) * NM + kj] ** 2, iv[(i * NT + t) * NM + kj + 1] ** 2, fk) * T[t];
  if (tau < T[0]) return Math.sqrt(rowW(0) / T[0]);
  const [ti, ft] = bracket(T, tau);
  return Math.sqrt(Math.max(lerp(rowW(ti), rowW(ti + 1), ft), 0) / tau);
}

// The vol of an option already held: vol(), or, where its strike has moved outside the
// surface, the vol at the nearest edge of each tenor row (flat beyond the data).
export function markVol(s, i, tau, m) {
  const v = vol(s, i, tau, m);
  if (Number.isFinite(v) || !(tau > 0)) return v;
  const { T, K, NT, NM, iv } = s;
  const k = Math.log(m);
  const rowVar = (t) => {
    const at = (j) => iv[(i * NT + t) * NM + j];
    let lo = -1, hi = -1;
    for (let j = 0; j < NM; j++) if (Number.isFinite(at(j))) {
      if (K[j] <= k) lo = j;
      if (K[j] >= k && hi < 0) hi = j;
    }
    if (lo < 0 && hi < 0) return NaN;
    if (lo < 0) return at(hi) ** 2;
    if (hi < 0 || hi === lo) return at(lo) ** 2;
    return lerp(at(lo) ** 2, at(hi) ** 2, (k - K[lo]) / (K[hi] - K[lo]));
  };
  const t = Math.min(tau, T[NT - 1]);
  if (t < T[0]) return Math.sqrt(rowVar(0));
  const [ti, ft] = bracket(T, t);
  const a = rowVar(ti), b = rowVar(ti + 1);
  if (!Number.isFinite(a)) return Math.sqrt(b);
  if (!Number.isFinite(b)) return Math.sqrt(a);
  return Math.sqrt(Math.max(lerp(a * T[ti], b * T[ti + 1], ft), 0) / t);
}

// Half the bid-ask spread in vol (decimal) at (tau, m): linear in log-moneyness and tau,
// flat below the first tenor; where the grid has none, the nearest node that has one.
export function halfSpread(s, i, tau, m) {
  const { T, K, NT, NM, hs } = s;
  const k = Math.log(Math.min(Math.max(m, Math.exp(K[0])), Math.exp(K[NM - 1])));
  const t = Math.min(Math.max(tau, T[0]), T[NT - 1]);
  const [kj, fk] = bracket(K, k);
  const [ti, ft] = bracket(T, t);
  const at = (a, b) => hs[(i * NT + a) * NM + b];
  const h = lerp(lerp(at(ti, kj), at(ti, kj + 1), fk), lerp(at(ti + 1, kj), at(ti + 1, kj + 1), fk), ft);
  if (Number.isFinite(h)) return h;
  const a0 = ft < 0.5 ? ti : ti + 1, b0 = fk < 0.5 ? kj : kj + 1;
  let best = NaN, dist = Infinity;
  for (let a = 0; a < NT; a++) for (let b = 0; b < NM; b++) {
    const d = Math.abs(a - a0) + Math.abs(b - b0);
    if (d < dist && Number.isFinite(at(a, b))) [best, dist] = [at(a, b), d];
  }
  return best;
}

// ---------------------------------------------------------------------------
// Black on the forward

export function black(type, F, K, tau, sigma) {
  if (!(tau > 0)) return type === 'call' ? Math.max(F - K, 0) : Math.max(K - F, 0);
  const sq = sigma * Math.sqrt(tau);
  const d1 = (Math.log(F / K) + 0.5 * sq * sq) / sq;
  const d2 = d1 - sq;
  return type === 'call' ? F * normCdf(d1) - K * normCdf(d2) : K * normCdf(-d2) - F * normCdf(-d1);
}

// Value and Greeks of one option on day i: value D Black(F, K, tau, sigma); delta, gamma
// with respect to S (F proportional to S); vega per unit of vol; theta per year of calendar
// time at fixed S and vol (the zero rate r = -ln D / tau and carry b = ln(F/S) / tau of the
// option's own tenor held constant). At tau <= 0: intrinsic value against the day's S.
export function option(s, i, type, K, tau, sigma = markVol(s, i, tau, K / forward(s, i, tau))) {
  if (!(tau > 0)) {
    const S = s.S[i];
    const itm = type === 'call' ? S > K : S < K;
    return { value: type === 'call' ? Math.max(S - K, 0) : Math.max(K - S, 0), delta: itm ? (type === 'call' ? 1 : -1) : 0, gamma: 0, vega: 0, theta: 0, sigma: NaN };
  }
  const lnFS = curveAt(s, i, s.lnFS, tau);
  const lnD = curveAt(s, i, s.lnD, tau);
  const g = Math.exp(lnFS);
  const D = Math.exp(lnD);
  const F = s.S[i] * g;
  const sqt = Math.sqrt(tau);
  const sq = sigma * sqt;
  const d1 = (Math.log(F / K) + 0.5 * sq * sq) / sq;
  const d2 = d1 - sq;
  const call = type === 'call';
  const B = call ? F * normCdf(d1) - K * normCdf(d2) : K * normCdf(-d2) - F * normCdf(-d1);
  const dB = call ? normCdf(d1) : normCdf(d1) - 1;
  const n1 = normPdf(d1);
  const value = D * B;
  const r = -lnD / tau;
  const b = lnFS / tau;
  return {
    value,
    delta: D * g * dB,
    gamma: (D * g * g * n1) / (F * sq),
    vega: D * F * sqt * n1,
    theta: r * value - D * b * F * dB - (D * F * n1 * sigma) / (2 * sqt),
    sigma,
  };
}

// ---------------------------------------------------------------------------
// Dates and the calendar. Day numbers count days since 1970-01-01 (a Thursday).

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function fmtDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}
export const dayNumber = (iso) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
export const isoOf = (d) => new Date(d * DAY_MS).toISOString().slice(0, 10);
const weekdayOf = (d) => (d + 3) % 7; // Monday 0 ... Friday 4
const FRIDAY = 4;

// Trading days: the surface's dates inside its range; beyond it, every weekday. No trade
// opens on the last day of a run (its options would only pay the spread).
export function calendar(s) {
  const set = new Set(s.day);
  const first = s.day[0], last = s.day[s.n - 1];
  return (d) => (d >= first && d <= last ? set.has(d) : weekdayOf(d) < 5);
}
const back = (isT, d) => { while (!isT(d)) d--; return d; };
const ahead = (isT, d) => { while (!isT(d)) d++; return d; };

// The Fridays of the month of day d, as day numbers.
function fridaysOf(y, m) {
  const first = dayNumber(`${y}-${String(m).padStart(2, '0')}-01`);
  const out = [];
  for (let f = first + ((FRIDAY - weekdayOf(first) + 7) % 7); isoOf(f).slice(5, 7) === String(m).padStart(2, '0'); f += 7) out.push(f);
  return out;
}
const ymOf = (d) => isoOf(d).slice(0, 7).split('-').map(Number);

// The expiry of a listed contract entered on day e: the first third Friday (monthly) or
// Friday (weekly) at least minDays later; a Friday holiday becomes the trading day before.
export function listedExpiry(isT, e, kind, minDays = 0) {
  if (kind === 'monthly') {
    let [y, m] = ymOf(e);
    for (let k = 0; k < 60; k++) {
      const x = back(isT, fridaysOf(y, m)[2]);
      if (x > e && x - e >= minDays) return x;
      if (++m > 12) [y, m] = [y + 1, 1];
    }
  }
  for (let f = e + ((FRIDAY - weekdayOf(e) + 7) % 7); ; f += 7) {
    const x = back(isT, f);
    if (x > e && x - e >= minDays) return x;
  }
}

// The roll calendar of a single position, as sorted trading days from day a to day b:
// { fridays: [1..4 | 'last'] } or { weekday: 'fri' }; a holiday moves to the next trading day.
export function rollDates(isT, a, b, roll) {
  const out = new Set();
  let [y, m] = ymOf(a);
  for (;;) {
    const fr = fridaysOf(y, m);
    if (fr[0] > b) break;
    const picks = roll.weekday ? fr : roll.fridays.map((n) => (n === 'last' ? fr.at(-1) : fr[n - 1])).filter((x) => x != null);
    for (const f of picks) {
      const x = ahead(isT, f);
      if (x >= a && x <= b) out.add(x);
    }
    if (++m > 12) [y, m] = [y + 1, 1];
  }
  return [...out].sort((p, q) => p - q);
}

const calendarRoll = (roll) => !!roll && (Array.isArray(roll.fridays) || roll.weekday === 'fri');

// ---------------------------------------------------------------------------
// Strikes and labels

const pctText = (x) => `${+(100 * x).toFixed(0)}%`;
export function expiryName(e) {
  if (e.days != null) return `${e.days}-day`;
  if (e.listed === 'monthly') return 'monthly';
  if (e.listed === 'weekly') return 'Friday';
  return 'next-roll';
}
export const legName = (L) => (L.type === 'index' ? 'index' : `${expiryName(L.expiry)} ${L.type}`);
export const strikeText = (L) => (L.strike.delta != null ? `delta ${L.strike.delta}` : `${+L.strike.pct.toFixed(2)}% of spot`);

// The finite range of moneyness of the surface at tau on day i, as [lo, hi] in K/F.
function finiteRange(s, i, tau) {
  let lo = null, hi = null;
  for (let j = 0; j < s.NM; j++) {
    const m = Math.exp(s.K[j]);
    if (Number.isFinite(vol(s, i, tau, m))) {
      if (lo == null) lo = m;
      hi = m;
    }
  }
  return lo == null ? null : [lo, hi];
}

// The strike of a leg entered on day i with time to expiry tau, rounded to the strike
// step; or {error}, one plain sentence. A strike within one strike step of the range the
// surface covers at that expiry is accepted (the rounding to the step, or a forward a
// little below spot, must not refuse it), priced with the vol at the edge (markVol).
export function strikeOf(s, i, L, tau, step) {
  const S = s.S[i];
  const F = forward(s, i, tau);
  const round = (K) => Math.max(step, Math.round(K / step) * step);
  const date = fmtDate(s.dates[i]);
  const range = finiteRange(s, i, tau);
  const what = `The ${legName(L)} at ${strikeText(L)}`;
  if (!range) return { error: `${what} has no quotes at its expiry on ${date}: the surface is empty there.` };
  const near = (K) => Number.isFinite(vol(s, i, tau, K / F)) || (K >= range[0] * F - step && K <= range[1] * F + step);
  if (L.strike.pct != null) {
    const K = round((L.strike.pct / 100) * S);
    if (near(K)) return { K };
    const side = K / F < range[0] ? `below ${pctText((range[0] * F) / S)}` : `above ${pctText((range[1] * F) / S)}`;
    return { error: `${what} is outside the data on ${date}: the surface has no strike ${side} of spot at that expiry.` };
  }
  // Delta: bisection in log-moneyness inside the surface's range (delta is monotone in K).
  const target = L.strike.delta / 100;
  const deltaAt = (m) => Math.abs(option(s, i, L.type, m * F, tau, vol(s, i, tau, m)).delta);
  let [a, b] = [Math.log(range[0]), Math.log(range[1])];
  const [da, db] = [deltaAt(range[0]), deltaAt(range[1])];
  const call = L.type === 'call';
  // A call's delta falls with the strike, a put's rises.
  if (call ? target > da : target < da) return { error: `${what} needs a strike below ${pctText((range[0] * F) / S)} of spot on ${date}, outside the data.` };
  if (call ? target < db : target > db) return { error: `${what} needs a strike above ${pctText((range[1] * F) / S)} of spot on ${date}, outside the data.` };
  for (let it = 0; it < 50; it++) {
    const c = 0.5 * (a + b);
    const above = deltaAt(Math.exp(c)) > target;
    if (above === call) a = c;
    else b = c;
  }
  const K = round(Math.exp(0.5 * (a + b)) * F);
  if (!near(K)) return { error: `${what} rounds to the strike ${K}, just outside the data on ${date}.` };
  return { K };
}

// ---------------------------------------------------------------------------
// Validation: one plain sentence, or null

const minDaysOf = (L) => (L.expiry.days != null ? L.expiry.days : L.expiry.minDays ?? 0);

export function validate(strategy) {
  const legs = strategy.legs || [];
  const options = legs.filter((L) => L.type !== 'index');
  const sched = strategy.schedule || { mode: 'single', roll: { atExpiry: true } };
  const ladder = sched.mode === 'ladder';
  const roll = ladder ? null : sched.roll || { atExpiry: true };
  if (options.length > 4) return 'At most 4 option lines.';
  if (legs.length - options.length > 1) return 'At most 1 index line.';
  for (const L of options) {
    const e = L.expiry || {};
    if (e.days != null && !(e.days >= 7 && e.days <= 730)) return `An expiry in days is between 7 and 730 (the ${L.type} has ${e.days}).`;
    if (e.listed && !['monthly', 'weekly', 'nextRoll'].includes(e.listed)) return 'An expiry is in days, monthly, Friday or the next roll date.';
    if (e.days == null && !e.listed) return 'Each option line needs an expiry.';
    if (e.minDays != null && !(e.minDays >= 0 && e.minDays <= 365)) return 'The days to the listed expiry are between 0 and 365.';
    if (e.listed === 'nextRoll' && (ladder || !calendarRoll(roll)))
      return '"Next roll date" needs one position rolled on Fridays (every Friday, or chosen Fridays of the month).';
    if (L.strike.pct != null && !(L.strike.pct > 0 && L.strike.pct <= 300)) return 'A strike in % of spot is between 1 and 300.';
    if (L.strike.delta != null && !(L.strike.delta >= 1 && L.strike.delta <= 99)) return 'A delta strike is between 1 and 99.';
    if (L.qty !== 'pays' && !(L.qty > 0 && L.qty <= 10)) return 'A quantity is between 0.01 and 10 options per unit of notional, or "pays for the others".';
  }
  for (const L of legs) if (L.type === 'index' && !(L.qty > 0 && L.qty <= 10)) return 'The index line has a quantity between 0.01 and 10.';
  if (options.some((L) => L.qty === 'pays') && !options.some((L) => L.qty !== 'pays'))
    return '"Pays for the others" needs another option line with a number as its quantity.';
  if (!((strategy.notional ?? 100) > 0 && (strategy.notional ?? 100) <= 500)) return 'The notional is between 1% and 500% of the strategy\'s value.';
  if (ladder) {
    if (!(sched.every >= 1 && Number.isInteger(sched.every))) return 'A ladder opens a slice every 1 trading day or more (whole days).';
    if (!options.length) return 'A ladder needs at least one option line: its slices are held to the options\' expiry.';
  } else {
    if (roll.every != null && !(roll.every >= 1 && Number.isInteger(roll.every))) return 'Roll every 1 trading day or more (whole days).';
    if (roll.before != null) {
      if (!(roll.before >= 1)) return 'Roll 1 day before expiry or more.';
      const shortest = Math.min(...options.map(minDaysOf));
      if (options.length && roll.before >= shortest) return `Rolling ${roll.before} days before expiry needs options with more days than that (the shortest has ${shortest}).`;
    }
    if (roll.fridays != null && !(roll.fridays.length && roll.fridays.every((n) => [1, 2, 3, 4, 'last'].includes(n)))) return 'Choose at least one Friday of the month (1st to 4th, or last).';
  }
  return null;
}

// Indices of the run's first and last day on the surface.
export function periodOf(s, strategy) {
  let i0 = 0, i1 = s.n - 1;
  if (strategy.start) while (i0 < s.n - 1 && s.dates[i0] < strategy.start) i0++;
  if (strategy.end) while (i1 > 0 && s.dates[i1] > strategy.end) i1--;
  return [i0, i1];
}

// ---------------------------------------------------------------------------
// The run

// One run, with or without the daily delta hedge. Returns {error} or the daily series:
// nav (starts at 100 before the first trade), the benchmarks (index with dividends, T-bills,
// both 100 on the first day), the daily P&L in NAV points and its parts in % of the day's
// starting NAV (delta, gamma, vega, theta with the interest and the dividends, costs,
// residual; they add up exactly), the trade log, the entries, the refused entries and the
// legs opened in the first 60 trading days (the timeline). Options: step (the strike step),
// log (keep the trade log, default true).
export function run(s, strategy, { hedge = !!strategy.hedge, step = 5, log = true } = {}) {
  const bad = validate(strategy);
  if (bad) return { error: bad };
  const [i0, i1] = periodOf(s, strategy);
  if (i1 - i0 < 1) return { error: 'The period needs at least two trading days.' };
  const sched = strategy.schedule || { mode: 'single', roll: { atExpiry: true } };
  const ladder = sched.mode === 'ladder';
  const roll = ladder ? null : sched.roll || { atExpiry: true };
  const notional = strategy.notional ?? 100;
  const isT = calendar(s);
  const rolls = calendarRoll(roll) ? rollDates(isT, s.day[i0], s.day[i1] + 120, roll) : null;
  const rollSet = rolls ? new Set(rolls) : null;
  const nextRoll = (d) => {
    let lo = 0, hi = rolls.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (rolls[m] > d) hi = m; else lo = m + 1; }
    return rolls[lo];
  };
  const legs = strategy.legs.map((L, n) => ({ ...L, n }));
  const optLegs = legs.filter((L) => L.type !== 'index');
  const idxLeg = legs.find((L) => L.type === 'index');
  const expiryOf = (L, i) => {
    const e = s.day[i];
    if (L.expiry.days != null) return e + L.expiry.days;
    if (L.expiry.listed === 'nextRoll') return nextRoll(e);
    return listedExpiry(isT, e, L.expiry.listed, L.expiry.minDays ?? 0);
  };

  const N = i1 - i0 + 1;
  const out = {
    dates: s.dates.slice(i0, i1 + 1), i0, i1, hedged: hedge, ladder,
    nav: new Float64Array(N), index: new Float64Array(N), cash: new Float64Array(N), pnl: new Float64Array(N),
    parts: Object.fromEntries(PARTS.map((k) => [k, new Float64Array(N)])), cost: new Float64Array(N),
    exposure: new Float64Array(N), trades: [], entries: [], refused: [], slices: 0, L: 1,
    perTrade: [], interest: 0, hedgePnl: 0,
  };

  // Ladder: L slices alive in steady state, from the first slice's holding in trading days.
  if (ladder) {
    const last = ahead(isT, Math.max(...optLegs.map((L) => expiryOf(L, i0)))); // settlement day
    let held = 0;
    for (let d = s.day[i0] + 1; d <= last; d++) if (isT(d)) held++;
    out.L = Math.max(1, Math.round(held / sched.every));
  }

  let slices = []; // [{id, entry, legs: [{n, type, side, K, expiry, units, o}], index}]
  let cash = 100;
  let h = 0; // hedge, in index units
  let lastEntry = i0;
  let opened = 0;
  const tau = (leg, i) => (leg.expiry - s.day[i]) / DAYS_PER_YEAR;
  // A held leg on day i; on a day the surface has nothing near it, the last vol it had.
  const at = (leg, i) => {
    const t = tau(leg, i);
    let sigma = t > 0 ? markVol(s, i, t, leg.K / forward(s, i, t)) : NaN;
    if (t > 0 && !Number.isFinite(sigma)) sigma = leg.o ? leg.o.sigma : NaN;
    return option(s, i, leg.type, leg.K, t, sigma);
  };
  const costOf = (leg, i, o) => {
    const t = tau(leg, i);
    return t > 0 ? Math.abs(leg.units) * o.vega * halfSpread(s, i, t, leg.K / forward(s, i, t)) : 0;
  };
  const navNow = (i) => {
    let v = cash + h * s.S[i];
    for (const sl of slices) {
      v += sl.index * s.S[i];
      for (const leg of sl.legs) v += leg.units * leg.o.value;
    }
    return v;
  };
  const trade = (i, sl, leg, what, price, cost, nav) => {
    if (!log) return;
    out.trades.push({
      k: i - i0, date: s.dates[i], slice: sl.id, leg: leg.n, what, type: leg.type, side: leg.side,
      K: leg.K ?? null, expiry: leg.expiry != null ? isoOf(leg.expiry) : null,
      notional: (100 * leg.units * s.S[i]) / nav, price, cost: leg.units ? cost / Math.abs(leg.units) : 0,
    });
  };

  // One position or slice, from its entry to its exit (or to the end of the run, still
  // open), its P&L in NAV points and in % of the notional it was opened on.
  const record = (sl, exit) => out.perTrade.push({ slice: sl.id, entry: s.dates[sl.entry], exit: exit == null ? null : s.dates[exit], pnl: sl.pnl, base: sl.base, pct: (100 * sl.pnl) / sl.base });
  // Close a slice at day i (its options at mid minus the half-spread; the index at no cost).
  function close(sl, i) {
    let cost = 0;
    const nav = navNow(i);
    for (const leg of sl.legs) {
      const c = costOf(leg, i, leg.o);
      cash += leg.units * leg.o.value - c;
      cost += c;
      trade(i, sl, leg, 'close', leg.o.value, c, nav);
    }
    if (sl.index) {
      trade(i, sl, { n: idxLeg.n, type: 'index', side: idxLeg.side, units: sl.index }, 'close', s.S[i], 0, nav);
      cash += sl.index * s.S[i];
    }
    sl.pnl -= cost;
    record(sl, sl.legs.length || sl.index ? i : sl.settled ?? i);
    sl.legs = [];
    sl.index = 0;
    return cost;
  }

  // Open a slice at day i sized on `share` of the notional: {cost} or {error}.
  function open(i, share) {
    const S = s.S[i];
    const fresh = [];
    for (const L of optLegs) {
      const expiry = expiryOf(L, i);
      const t = (expiry - s.day[i]) / DAYS_PER_YEAR;
      const k = strikeOf(s, i, L, t, step);
      if (k.error) return { error: k.error };
      const leg = { n: L.n, type: L.type, side: L.side, qty: L.qty, K: k.K, expiry, units: 0 };
      leg.o = at(leg, i);
      if (!Number.isFinite(leg.o.value)) return { error: `The ${legName(L)} at ${strikeText(L)} cannot be priced on ${fmtDate(s.dates[i])}.` };
      fresh.push(leg);
    }
    // 'pays': one common quantity, so that the option premiums net to zero at mid.
    const fixed = fresh.filter((l) => l.qty !== 'pays').reduce((v, l) => v + l.side * l.qty * l.o.value, 0);
    const pay = fresh.filter((l) => l.qty === 'pays').reduce((v, l) => v + l.side * l.o.value, 0);
    let x = 0;
    if (fresh.some((l) => l.qty === 'pays')) {
      x = -fixed / pay;
      if (!(x > 0) || !Number.isFinite(x))
        return { error: `On ${fmtDate(s.dates[i])} the line that pays for the others cannot: it ${fixed > 0 ? 'costs' : 'brings in'} premium too. Put it on the other side.` };
    }
    const nav = navNow(i);
    const base = ((notional / 100) * share * nav) / S;
    const sl = { id: ++opened, entry: i, legs: fresh, index: 0, pnl: 0, base: (notional / 100) * share * nav, settled: null };
    let cost = 0, premium = 0;
    for (const l of fresh) {
      l.qty = l.qty === 'pays' ? x : l.qty;
      l.units = l.side * l.qty * base;
      const c = costOf(l, i, l.o);
      premium += l.units * l.o.value;
      cash -= l.units * l.o.value + c;
      cost += c;
      trade(i, sl, l, 'open', l.o.value, c, nav);
    }
    sl.pnl -= cost;
    if (idxLeg) {
      sl.index = idxLeg.side * idxLeg.qty * base;
      cash -= sl.index * S;
      trade(i, sl, { n: idxLeg.n, type: 'index', side: idxLeg.side, units: sl.index }, 'open', S, 0, nav);
    }
    slices.push(sl);
    lastEntry = i;
    out.entries.push({ i, date: s.dates[i], slice: sl.id, nav, premium, units: fresh.map((l) => l.units), qty: fresh.map((l) => l.qty), index: sl.index, legs: fresh.map((l) => ({ n: l.n, type: l.type, K: l.K, expiry: isoOf(l.expiry) })) });
    return { cost };
  }
  const tryOpen = (i, share) => {
    if (!optLegs.length && !idxLeg) return 0;
    const r = open(i, share);
    if (r.error) {
      out.refused.push({ date: s.dates[i], error: r.error });
      return 0;
    }
    return r.cost;
  };
  const rehedge = (i) => {
    if (!hedge) return;
    let delta = 0;
    for (const sl of slices) {
      delta += sl.index;
      for (const leg of sl.legs) delta += leg.units * leg.o.delta;
    }
    cash -= (-delta - h) * s.S[i];
    h = -delta;
  };
  const exposureOf = (i, nav) => {
    let e = 0;
    for (const sl of slices) for (const leg of sl.legs) e += Math.abs(leg.units);
    return (100 * e * s.S[i]) / nav;
  };

  // Day i0: the first entry.
  let cost0 = tryOpen(i0, ladder ? 1 / out.L : 1);
  rehedge(i0);
  out.nav[0] = navNow(i0);
  out.pnl[0] = -cost0;
  out.cost[0] = cost0;
  out.parts.costs[0] = -cost0; // in % of the starting NAV of 100
  out.index[0] = 100;
  out.cash[0] = 100;
  out.exposure[0] = exposureOf(i0, out.nav[0]);

  for (let j = i0; j < i1; j++) {
    const d = j + 1;
    const k = d - i0;
    const S0 = s.S[j], S1 = s.S[d];
    const dS = S1 - S0;
    const days = s.day[d] - s.day[j];
    const dt = days / DAYS_PER_YEAR;
    const grow = Math.exp(s.q[j] * dt);
    const nav0 = out.nav[k - 1];
    // Marks, from the start-of-day Greeks of what is held over the day.
    let delta = h, gamma = 0, theta = 0, vega = 0, mtm = 0, units = h;
    for (const sl of slices) {
      delta += sl.index;
      units += sl.index;
      sl.pnl += sl.index * (dS + S1 * (grow - 1));
      for (const leg of sl.legs) {
        const o0 = leg.o, o1 = at(leg, d);
        delta += leg.units * o0.delta;
        gamma += leg.units * o0.gamma;
        theta += leg.units * o0.theta;
        if (Number.isFinite(o0.sigma) && Number.isFinite(o1.sigma)) vega += leg.units * o0.vega * (o1.sigma - o0.sigma);
        mtm += leg.units * (o1.value - o0.value);
        sl.pnl += leg.units * (o1.value - o0.value);
        leg.o = o1;
      }
    }
    const interest = cash * s.y[j] * days / DAYS_PER_YEAR;
    out.interest += interest;
    out.hedgePnl += h * (dS + S1 * (grow - 1));
    const dividends = units * S1 * (grow - 1);
    cash += interest;
    h *= grow;
    for (const sl of slices) sl.index *= grow;
    const pnl = mtm + units * dS + dividends + interest;

    // Trades at the snapshot of day d: settlements, then the roll or the new slice.
    let cost = 0;
    const navD = navNow(d);
    for (const sl of slices) {
      const keep = [];
      for (const leg of sl.legs) {
        if (tau(leg, d) > 0) keep.push(leg);
        else {
          cash += leg.units * leg.o.value;
          trade(d, sl, leg, 'settle', leg.o.value, 0, navD);
          sl.settled = d;
        }
      }
      sl.expired = keep.length < sl.legs.length;
      sl.legs = keep;
    }
    if (ladder) {
      for (const sl of slices) {
        if (!sl.legs.length && sl.index) cost += close(sl, d);
        else if (!sl.legs.length) record(sl, d);
      }
      slices = slices.filter((sl) => sl.legs.length);
      if ((d - i0) % sched.every === 0 && d < i1) cost += tryOpen(d, 1 / out.L);
    } else {
      const sl = slices[0];
      const empty = !sl || (!sl.legs.length && optLegs.length > 0);
      const left = sl && sl.legs.length ? Math.min(...sl.legs.map((l) => l.expiry - s.day[d])) : Infinity;
      const due = rollSet ? rollSet.has(s.day[d])
        : roll.every != null ? d - lastEntry >= roll.every
        : roll.before != null ? (empty && optLegs.length > 0) || left <= roll.before
        : (sl && sl.expired) || (empty && optLegs.length > 0);
      if (due && d < i1) {
        for (const x of slices) cost += close(x, d);
        slices = [];
        cost += tryOpen(d, 1);
      }
    }
    for (const sl of slices) sl.expired = false;
    rehedge(d);
    const nav = navNow(d);
    out.nav[k] = nav;
    out.pnl[k] = pnl - cost;
    out.cost[k] = cost;
    out.exposure[k] = exposureOf(d, nav);
    out.index[k] = out.index[k - 1] * (S1 / S0) * grow;
    out.cash[k] = out.cash[k - 1] * (1 + s.y[j] * days / DAYS_PER_YEAR);
    const P = out.parts, f = 100 / nav0;
    P.delta[k] = delta * dS * f;
    P.gamma[k] = 0.5 * gamma * dS * dS * f;
    P.vega[k] = vega * f;
    P.theta[k] = (theta * dt + interest + dividends) * f;
    P.costs[k] = -cost * f;
    P.residual[k] = (pnl - cost) * f - P.delta[k] - P.gamma[k] - P.vega[k] - P.theta[k] - P.costs[k];
  }
  // Positions still open at the end: their P&L to the last mark.
  for (const sl of slices) if (sl.legs.length || sl.index) record(sl, null);
    else record(sl, sl.settled);
  out.slices = opened;
  out.timeline = timeline(out, Math.min(60, N));
  return out;
}

// The legs opened in the first `days` trading days of a run: one bar per leg and slice,
// from its entry to its close or settlement (null while it is still held at the end).
function timeline(res, days) {
  const bars = new Map();
  for (const t of res.trades) {
    if (t.type === 'index') continue;
    const id = `${t.slice}:${t.leg}`;
    if (t.what === 'open' && t.k < days) bars.set(id, { slice: t.slice, leg: t.leg, type: t.type, side: t.side, K: t.K, expiry: t.expiry, from: t.k, to: null, end: null, price: t.price });
    else if (t.what !== 'open' && bars.has(id)) Object.assign(bars.get(id), { to: t.k, end: t.what, exitPrice: t.price });
  }
  return [...bars.values()];
}

// ---------------------------------------------------------------------------
// Metrics: five, the same for the strategy, the index and cash

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const std = (a) => {
  const m = mean(a);
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / Math.max(1, a.length - 1));
};
export const returnsOf = (v) => Array.from({ length: v.length - 1 }, (_, k) => v[k + 1] / v[k] - 1);

// nav, cash and index are value series on the same days (cash and index start at 100);
// start is the value before the first trade (100). Returns, as decimals: annual (compounded
// growth per calendar year), vol (daily returns x sqrt 252), sharpe (mean daily excess over
// cash x 252 / (its std x sqrt 252)), maxDrawdown (largest fall from a peak, negative),
// beta (daily returns regressed on the index's).
export function metrics(nav, cash, index, days, { start = nav[0], periods = TRADING_DAYS } = {}) {
  const n = nav.length;
  const years = (days[n - 1] - days[0]) / YEAR_DAYS;
  const r = returnsOf(nav), rc = returnsOf(cash), ri = returnsOf(index);
  const ex = r.map((x, k) => x - rc[k]);
  const sx = std(ex);
  let peak = start, mdd = 0;
  for (let k = 0; k < n; k++) {
    peak = Math.max(peak, nav[k]);
    mdd = Math.min(mdd, nav[k] / peak - 1);
  }
  const mi = mean(ri), mr = mean(r);
  let cov = 0, vi = 0;
  for (let k = 0; k < r.length; k++) {
    cov += (r[k] - mr) * (ri[k] - mi);
    vi += (ri[k] - mi) ** 2;
  }
  return {
    annual: (nav[n - 1] / start) ** (1 / years) - 1,
    vol: std(r) * Math.sqrt(periods),
    sharpe: sx > 1e-12 ? (mean(ex) * periods) / (sx * Math.sqrt(periods)) : NaN,
    maxDrawdown: mdd,
    beta: vi > 0 ? cov / vi : NaN,
  };
}

// Returns by calendar year and by month (year-end or month-end values; the first period
// from the start), as [{key, strategy, index, cash, days}].
export function periodReturns(res, by, start = 100) {
  const len = by === 'year' ? 4 : 7;
  const out = [];
  let prev = { nav: start, index: 100, cash: 100 };
  for (let k = 0; k < res.dates.length; k++) {
    const key = res.dates[k].slice(0, len);
    const lastOfKey = k === res.dates.length - 1 || res.dates[k + 1].slice(0, len) !== key;
    if (!out.length || out.at(-1).key !== key) out.push({ key, days: 0 });
    out.at(-1).days++;
    if (lastOfKey) {
      Object.assign(out.at(-1), { strategy: res.nav[k] / prev.nav - 1, index: res.index[k] / prev.index - 1, cash: res.cash[k] / prev.cash - 1 });
      prev = { nav: res.nav[k], index: res.index[k], cash: res.cash[k] };
    }
  }
  return out;
}

// Everything the factsheet shows for one run: the five metrics of the strategy, the index
// and cash; drawdown; years; months; worst day; costs a year (% of NAV); share of positive
// months (those with at least 10 trading days); the Greek parts summed (% of NAV).
export function factsheet(s, res) {
  const days = res.dates.map(dayNumber);
  const N = res.nav.length;
  const years = (days[N - 1] - days[0]) / YEAR_DAYS;
  const drawdown = new Float64Array(N);
  let peak = 100;
  for (let k = 0; k < N; k++) {
    peak = Math.max(peak, res.nav[k]);
    drawdown[k] = res.nav[k] / peak - 1;
  }
  const r = returnsOf(res.nav);
  let worst = 0;
  for (let k = 1; k < r.length; k++) if (r[k] < r[worst]) worst = k;
  const months = periodReturns(res, 'month');
  const full = months.filter((m) => m.days >= 10);
  const costPct = res.cost.reduce((v, c, k) => v + (100 * c) / (k ? res.nav[k - 1] : 100), 0);
  return {
    years,
    strategy: metrics(res.nav, res.cash, res.index, days, { start: 100 }),
    index: metrics(res.index, res.cash, res.index, days),
    cash: metrics(res.cash, res.cash, res.index, days),
    drawdown,
    calendar: periodReturns(res, 'year'),
    months,
    worstDay: { date: res.dates[worst + 1], ret: r[worst] },
    costsPerYear: costPct / years,
    positiveMonths: full.length ? full.filter((m) => m.strategy > 0).length / full.length : NaN,
    fullMonths: full.length,
    parts: Object.fromEntries(PARTS.map((p) => [p, res.parts[p].reduce((x, y) => x + y, 0)])),
  };
}

// ---------------------------------------------------------------------------
// Markets: regimes, big days, events, implied against realised

// The 30-day at-the-money vol of day i.
export const atmVol = (s, i) => vol(s, i, 30 / DAYS_PER_YEAR, 1);

// Days of the run tagged by the terciles of the 30-day at-the-money vol over the whole
// surface (low, middle, high), from the start of each day; per regime, the average daily
// return (%), its volatility and the share of positive days.
export function regimes(s, res) {
  const all = Array.from({ length: s.n }, (_, i) => atmVol(s, i)).filter(Number.isFinite).sort((a, b) => a - b);
  const q = (p) => all[Math.min(all.length - 1, Math.floor(p * all.length))];
  const cuts = [q(1 / 3), q(2 / 3)];
  const groups = [[], [], []];
  for (let k = 1; k < res.dates.length; k++) {
    const v = atmVol(s, res.i0 + k - 1);
    if (!Number.isFinite(v)) continue;
    groups[v < cuts[0] ? 0 : v < cuts[1] ? 1 : 2].push(100 * (res.nav[k] / res.nav[k - 1] - 1));
  }
  return {
    cuts,
    rows: ['low', 'middle', 'high'].map((name, g) => ({
      name, days: groups[g].length,
      mean: groups[g].length ? mean(groups[g]) : NaN,
      vol: groups[g].length > 1 ? std(groups[g]) : NaN,
      positive: groups[g].length ? groups[g].filter((x) => x > 0).length / groups[g].length : NaN,
    })),
  };
}

// The index's daily moves over the run: [{k, date, move, ret}] in %, sorted by size of move.
export function moves(s, res) {
  const out = [];
  for (let k = 1; k < res.dates.length; k++) {
    const i = res.i0 + k;
    out.push({ k, date: res.dates[k], move: 100 * (s.S[i] / s.S[i - 1] - 1), ret: 100 * (res.nav[k] / res.nav[k - 1] - 1) });
  }
  return out.sort((a, b) => Math.abs(b.move) - Math.abs(a.move));
}

// Events of the underlying inside the run: the strategy's and the index's return (%) over
// each window (with dividends).
export function events(s, res, list) {
  return list.map(([name, from, to]) => {
    const ks = res.dates.map((d, k) => [d, k]).filter(([d]) => d >= from && d <= to).map(([, k]) => k);
    if (ks.length < 2) return null;
    const a = ks[0] - (ks[0] > 0 ? 1 : 0), b = ks.at(-1);
    return { name, from: res.dates[a], to: res.dates[b], ret: 100 * (res.nav[b] / res.nav[a] - 1), index: 100 * (res.index[b] / res.index[a] - 1) };
  }).filter(Boolean);
}

// 30-day at-the-money implied vol on each day of [i0, i1] against the realised vol of the
// following 30 calendar days (sqrt(252 x mean of squared daily log returns)); averages over
// the days that have both.
export function impliedRealised(s, i0, i1) {
  const iv = [], rv = [];
  for (let i = i0; i <= i1; i++) {
    iv.push(atmVol(s, i));
    let n = 0, ss = 0, j = i;
    while (j + 1 < s.n && s.day[j + 1] <= s.day[i] + 30) {
      ss += Math.log(s.S[j + 1] / s.S[j]) ** 2;
      n++;
      j++;
    }
    rv.push(s.day[i] + 30 <= s.day[s.n - 1] && n > 5 ? Math.sqrt((TRADING_DAYS * ss) / n) : NaN);
  }
  const both = iv.map((v, k) => [v, rv[k]]).filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
  return { iv, rv, days: both.length, iv0: both.length ? mean(both.map((x) => x[0])) : NaN, rv0: both.length ? mean(both.map((x) => x[1])) : NaN };
}

// ---------------------------------------------------------------------------
// The page's run: the strategy and its twin with the hedge switched (section 06)

export function backtest(s, strategy, opts = {}) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const main = run(s, strategy, opts);
  if (main.error) return { error: main.error };
  if (main.entries.length === 0 && strategy.legs.length) return { error: main.refused.length ? main.refused[0].error : 'No position could be opened in the period.' };
  const twin = run(s, { ...strategy, hedge: !strategy.hedge }, { ...opts, log: false });
  const plain = strategy.hedge ? twin : main, hedged = strategy.hedge ? main : twin;
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return { main, plain, hedged, sheet: factsheet(s, main), sheets: { plain: factsheet(s, plain), hedged: factsheet(s, hedged) }, ms: t1 - t0 };
}

// Isabella Lai's x_i(H) (trade/pnl-distribution.html): for every trading day i of the
// period, the strategy's legs opened at that day's strikes with fixed quantities (one unit
// of index notional; 'pays' sized at entry), marked at mid H trading days later, or settled
// at its expiry if that comes first (the settlement kept as cash until then); no costs, no
// funding, no dividends. Entries whose mark day is beyond the data are left out. Returns
// {entries: [{i, date, exit, x, settled}], refused: [{date, error}]}, x in % of the entry
// day's spot.
export function entryPnl(s, strategy, H, { step = 5 } = {}) {
  const [i0, i1] = periodOf(s, strategy);
  const isT = calendar(s);
  const entries = [], refused = [];
  for (let i = i0; i <= i1 && i + H < s.n; i++) {
    const e = s.day[i];
    const legs = [];
    let bad = null, pays = 1;
    for (const L of strategy.legs) {
      if (L.type === 'index') {
        legs.push({ L, index: true });
        continue;
      }
      const expiry = L.expiry.days != null ? e + L.expiry.days : listedExpiry(isT, e, L.expiry.listed === 'weekly' ? 'weekly' : 'monthly', L.expiry.minDays ?? 0);
      const tau = (expiry - e) / DAYS_PER_YEAR;
      const k = strikeOf(s, i, L, tau, step);
      if (k.error) { bad = k.error; break; }
      const o = option(s, i, L.type, k.K, tau);
      if (!Number.isFinite(o.value)) { bad = `The ${legName(L)} at ${strikeText(L)} cannot be priced on ${fmtDate(s.dates[i])}.`; break; }
      legs.push({ L, K: k.K, expiry, o });
    }
    if (!bad) {
      const fixed = legs.filter((l) => !l.index && l.L.qty !== 'pays').reduce((v, l) => v + l.L.side * l.L.qty * l.o.value, 0);
      const pay = legs.filter((l) => !l.index && l.L.qty === 'pays').reduce((v, l) => v + l.L.side * l.o.value, 0);
      if (legs.some((l) => l.L.qty === 'pays')) pays = -fixed / pay;
      if (!(pays > 0) || !Number.isFinite(pays)) bad = `On ${fmtDate(s.dates[i])} the line that pays for the others cannot.`;
    }
    if (bad) {
      refused.push({ date: s.dates[i], error: bad });
      continue;
    }
    const j = i + H;
    let pnl = 0, exit = j, settled = 0;
    for (const l of legs) {
      if (l.index) {
        pnl += l.L.side * l.L.qty * (s.S[j] - s.S[i]);
        continue;
      }
      const units = l.L.side * (l.L.qty === 'pays' ? pays : l.L.qty);
      let d = i + 1;
      while (d <= j && s.day[d] < l.expiry) d++;
      let v;
      if (d <= j) {
        v = l.L.type === 'call' ? Math.max(s.S[d] - l.K, 0) : Math.max(l.K - s.S[d], 0);
        settled++;
      } else {
        const tau = (l.expiry - s.day[j]) / DAYS_PER_YEAR;
        let sigma = markVol(s, j, tau, l.K / forward(s, j, tau));
        if (!Number.isFinite(sigma)) sigma = l.o.sigma;
        v = option(s, j, l.L.type, l.K, tau, sigma).value;
      }
      pnl += units * (v - l.o.value);
    }
    if (settled && settled === legs.filter((l) => !l.index).length && !legs.some((l) => l.index)) {
      exit = i + 1;
      while (exit < j && s.day[exit] < Math.max(...legs.map((l) => l.expiry))) exit++;
    }
    entries.push({ i, date: s.dates[i], exit: s.dates[exit], x: (100 * pnl) / s.S[i], settled: settled > 0 });
  }
  return { entries, refused };
}

// Month-end returns of one run, for the search: [{month, strategy, index, cash, refused}].
export function monthly(res) {
  const refused = new Set(res.refused.map((r) => r.date.slice(0, 7)));
  return periodReturns(res, 'month').map((m) => ({ month: m.key, strategy: m.strategy, index: m.index, cash: m.cash, refused: refused.has(m.key) }));
}
