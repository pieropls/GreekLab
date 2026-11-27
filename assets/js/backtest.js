// Backtest engine of the Trade page: pure functions, no DOM.
//
// The surface (scripts/trade/build_surface.py): one record per trading day, S, r, ln(F/S)
// and ln D on the tenor grid, implied vol and half-spread (in vol) on tenor x K/F. Every
// option is priced from it with Black's formula on the forward.
//
// A strategy is data: {legs: [{side, type, tenor, strike, qty}], roll, hedge, start, end}.
//   side +1 buys, -1 sells; type 'call' | 'put' | 'index'; tenor in calendar days;
//   strike {pct} (% of spot) or {delta} (1 to 99: call delta, or absolute put delta);
//   qty a number (qty 1 holds 100/S units: positions are per 100 of notional) or 'finance'
//   (sized on each entry so that the net premium at mid is zero);
//   roll {atExpiry: true} | {every: N} (trading days) | {before: N} (calendar days left);
//   hedge: daily delta hedge with the index.
// Equity is 100 plus the cumulative P&L (additive, on a fixed notional of 100).

import { normCdf, normPdf } from './bs.js';

export const DAYS_PER_YEAR = 365;
const TRADING_DAYS = 252;
const DAY_MS = 86400000;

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

export function makeSurface({ meta, S, r, lnFS, lnD, iv, hs }) {
  const T = Float64Array.from(meta.tenors, (d) => d / DAYS_PER_YEAR);
  const K = Float64Array.from(meta.moneyness, Math.log);
  const day = meta.dates.map((d) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY_MS));
  return { meta, dates: meta.dates, n: meta.dates.length, T, K, NT: T.length, NM: K.length, day, S, r, lnFS, lnD, iv, hs };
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
// Strikes, labels, dates

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function fmtDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}
const isoOf = (dayNumber) => new Date(dayNumber * DAY_MS).toISOString().slice(0, 10);
const pctText = (x) => `${+(100 * x).toFixed(0)}%`;
export const legName = (L) => (L.type === 'index' ? 'index' : `${L.tenor}-day ${L.type}`);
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

// The strike of a leg entered on day i, rounded to the strike step; or {error}.
export function strikeOf(s, i, L, step) {
  const tau = L.tenor / DAYS_PER_YEAR;
  const S = s.S[i];
  const F = forward(s, i, tau);
  const round = (K) => Math.max(step, Math.round(K / step) * step);
  const date = fmtDate(s.dates[i]);
  const range = finiteRange(s, i, tau);
  const what = `The ${legName(L)} at ${strikeText(L)}`;
  if (!range) return { error: `${what} has no quotes at its tenor on ${date}: the surface is empty there.` };
  if (L.strike.pct != null) {
    const K = round((L.strike.pct / 100) * S);
    if (Number.isFinite(vol(s, i, tau, K / F))) return { K };
    const side = K / F < range[0] ? `below ${pctText((range[0] * F) / S)}` : `above ${pctText((range[1] * F) / S)}`;
    return { error: `${what} is outside the data on ${date}: the surface has no strike ${side} of spot at that tenor.` };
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
  for (let it = 0; it < 80; it++) {
    const c = 0.5 * (a + b);
    const above = deltaAt(Math.exp(c)) > target;
    if (above === call) a = c;
    else b = c;
  }
  const K = round(Math.exp(0.5 * (a + b)) * F);
  if (!Number.isFinite(vol(s, i, tau, K / F))) return { error: `${what} rounds to the strike ${K}, just outside the data on ${date}.` };
  return { K };
}

// ---------------------------------------------------------------------------
// The run

export function validate(strategy) {
  const legs = strategy.legs || [];
  const options = legs.filter((L) => L.type !== 'index');
  if (!legs.length) return 'Add a leg to start.';
  if (options.length > 4) return 'At most 4 option legs.';
  if (legs.length - options.length > 1) return 'At most 1 index leg.';
  for (const L of options) {
    if (!(L.tenor >= 7 && L.tenor <= 730)) return `A tenor is between 7 and 730 days (the ${L.type} has ${L.tenor}).`;
    if (L.strike.pct != null && !(L.strike.pct > 0)) return 'A strike in % of spot is above 0.';
    if (L.strike.delta != null && !(L.strike.delta >= 1 && L.strike.delta <= 99)) return 'A delta strike is between 1 and 99.';
    if (L.qty !== 'finance' && !(L.qty > 0)) return 'A size is above 0, or "financed".';
  }
  for (const L of legs) if (L.type === 'index' && !(L.qty > 0)) return 'The index leg has a size above 0.';
  if (options.some((L) => L.qty === 'finance') && !legs.some((L) => L.qty !== 'finance' && L.type !== 'index'))
    return 'Financed legs pay for the others: give at least one option leg a size.';
  const roll = strategy.roll || {};
  if (roll.every != null && !(roll.every >= 1)) return 'Roll every 1 trading day or more.';
  if (roll.before != null) {
    if (!(roll.before >= 1)) return 'Roll 1 day before expiry or more.';
    const shortest = Math.min(...options.map((L) => L.tenor));
    if (options.length && roll.before >= shortest) return `Roll before expiry needs fewer days than the shortest tenor (${shortest} days).`;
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

// One run, with or without the daily delta hedge. Returns {error} or the daily series:
// equity (100 + cumulative P&L), the benchmark (SPX rebased to 100), the P&L and its parts
// (delta, gamma, vega, theta, costs, residual; theta includes the interest on cash and the
// hedge's carry), the entries and the costs.
export function run(s, strategy, { hedge = !!strategy.hedge, step = 5 } = {}) {
  const bad = validate(strategy);
  if (bad) return { error: bad };
  const [i0, i1] = periodOf(s, strategy);
  if (i1 - i0 < 1) return { error: 'The period needs at least two trading days.' };
  const roll = strategy.roll || { atExpiry: true };
  const optLegs = strategy.legs.filter((L) => L.type !== 'index');
  const idxLeg = strategy.legs.find((L) => L.type === 'index');
  const N = i1 - i0 + 1;
  const out = {
    dates: s.dates.slice(i0, i1 + 1), i0, i1, hedged: hedge,
    equity: new Float64Array(N), bench: new Float64Array(N), pnl: new Float64Array(N),
    parts: Object.fromEntries(['delta', 'gamma', 'vega', 'theta', 'costs', 'residual'].map((k) => [k, new Float64Array(N)])),
    interest: new Float64Array(N), entries: [], costs: 0,
  };
  let held = []; // [{type, K, expiry (day number), units, tenor}]
  let index = 0; // units of the index leg
  let cash = 0;
  let last = i0; // day of the last re-strike
  let expiredAt = null; // atExpiry: the day the shortest leg of the set expired
  const tauOf = (leg, i) => (leg.expiry - s.day[i]) / DAYS_PER_YEAR;
  // A held leg on day i; on a day the surface has nothing near it, the last vol it had.
  const at = (leg, i) => {
    const tau = tauOf(leg, i);
    let sigma = tau > 0 ? markVol(s, i, tau, leg.K / forward(s, i, tau)) : NaN;
    if (tau > 0 && !Number.isFinite(sigma)) sigma = leg.sigma;
    else if (tau > 0) leg.sigma = sigma;
    return option(s, i, leg.type, leg.K, tau, sigma);
  };
  const costOf = (leg, i) => {
    const tau = tauOf(leg, i);
    if (!(tau > 0)) return 0;
    return Math.abs(leg.units) * at(leg, i).vega * halfSpread(s, i, tau, leg.K / forward(s, i, tau));
  };

  // Close everything (expired legs settle at no cost) and open the new set on day i.
  function restrike(i) {
    let cost = 0;
    for (const leg of held) {
      cost += costOf(leg, i);
      cash += leg.units * at(leg, i).value;
    }
    held = [];
    const S = s.S[i];
    const fresh = [];
    for (const L of optLegs) {
      const k = strikeOf(s, i, L, step);
      if (k.error) return { error: k.error };
      const leg = { type: L.type, K: k.K, expiry: s.day[i] + L.tenor, tenor: L.tenor, side: L.side, qty: L.qty };
      leg.unit = at(leg, i).value * (100 / S);
      if (!Number.isFinite(leg.unit)) return { error: `The ${legName(L)} at ${strikeText(L)} cannot be priced on ${fmtDate(s.dates[i])}.` };
      fresh.push(leg);
    }
    // Financed legs: one common size, so that the net premium at mid is zero.
    const fixed = fresh.filter((l) => l.qty !== 'finance').reduce((v, l) => v + l.side * l.qty * l.unit, 0);
    const fin = fresh.filter((l) => l.qty === 'finance').reduce((v, l) => v + l.side * l.unit, 0);
    let x = 0;
    if (fresh.some((l) => l.qty === 'finance')) {
      x = -fixed / fin;
      if (!(x > 0) || !Number.isFinite(x))
        return { error: `On ${fmtDate(s.dates[i])} the financed legs cannot pay for the others: they ${fixed > 0 ? 'cost' : 'bring in'} premium too. Put a financed leg on the other side.` };
    }
    let premium = 0;
    for (const l of fresh) {
      l.units = l.side * (l.qty === 'finance' ? x : l.qty) * (100 / S);
      premium += l.units * at(l, i).value;
      cost += costOf(l, i);
    }
    cash -= premium;
    held = fresh;
    index = idxLeg ? idxLeg.side * idxLeg.qty * (100 / S) : 0;
    last = i;
    expiredAt = null;
    out.entries.push({ i, date: s.dates[i], premium, legs: fresh.map((l) => ({ type: l.type, K: l.K, expiry: isoOf(l.expiry), tenor: l.tenor, units: l.units, qty: l.qty === 'finance' ? x : l.qty, side: l.side })), index });
    return { cost };
  }

  const r0 = restrike(i0);
  if (r0.error) return { ...r0, date: s.dates[i0] };
  cash -= r0.cost;
  out.costs += r0.cost;
  out.equity[0] = 100 - r0.cost;
  out.pnl[0] = -r0.cost;
  out.parts.costs[0] = -r0.cost;
  out.bench[0] = 100;
  let equity = out.equity[0];

  for (let j = i0; j < i1; j++) {
    const d = j + 1;
    const k = d - i0;
    const S0 = s.S[j], S1 = s.S[d];
    const dS = S1 - S0;
    const dt = (s.day[d] - s.day[j]) / DAYS_PER_YEAR;
    // Start-of-day Greeks of what is held over the day.
    let delta = index, gamma = 0, theta = 0, vega = 0, mtm = 0;
    for (const leg of held) {
      const tau0 = tauOf(leg, j);
      const o0 = at(leg, j);
      const o1 = at(leg, d);
      delta += leg.units * o0.delta;
      gamma += leg.units * o0.gamma;
      theta += leg.units * o0.theta;
      if (tau0 > 0 && Number.isFinite(o1.sigma)) vega += leg.units * o0.vega * (o1.sigma - o0.sigma);
      mtm += leg.units * (o1.value - o0.value);
    }
    const h = hedge ? -delta : 0;
    const carry = curveAt(s, j, s.lnFS, 30 / DAYS_PER_YEAR) / (30 / DAYS_PER_YEAR);
    const hedgePnl = h * dS - h * S0 * carry * dt;
    const interest = cash * (Math.exp(s.r[j] * dt) - 1);
    cash += interest;
    let pnl = mtm + index * dS + hedgePnl + interest;

    // Trades at the close of day d: the roll, or the settlement of expired legs.
    const daysLeft = held.length ? Math.min(...held.map((l) => l.expiry - s.day[d])) : Infinity;
    const due = roll.atExpiry ? expiredAt != null : roll.every != null ? d - last >= roll.every : daysLeft <= roll.before;
    let cost = 0;
    if (due) {
      const r1 = restrike(d);
      if (r1.error) return { ...r1, date: s.dates[d] };
      cost = r1.cost;
    } else {
      // Expired legs settle at their intrinsic value, at no cost; at expiry, the whole
      // position is re-struck on the next trading day after its shortest leg expires.
      const shortest = held.length ? Math.min(...held.map((l) => l.expiry)) : null;
      for (const leg of held) if (tauOf(leg, d) <= 0) cash += leg.units * at(leg, d).value;
      held = held.filter((l) => tauOf(l, d) > 0);
      if (roll.atExpiry && shortest != null && s.day[d] >= shortest) expiredAt = d;
    }
    cash -= cost;
    out.costs += cost;
    pnl -= cost;
    equity += pnl;
    out.equity[k] = equity;
    out.pnl[k] = pnl;
    out.interest[k] = interest;
    out.bench[k] = (100 * S1) / s.S[i0];
    const P = out.parts;
    P.delta[k] = (delta + h) * dS;
    P.gamma[k] = 0.5 * gamma * dS * dS;
    P.vega[k] = vega;
    P.theta[k] = theta * dt + interest - h * S0 * carry * dt;
    P.costs[k] = -cost;
    P.residual[k] = pnl - P.delta[k] - P.gamma[k] - P.vega[k] - P.theta[k] - P.costs[k];
  }
  return out;
}

// ---------------------------------------------------------------------------
// Statistics

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const std = (a) => {
  const m = mean(a);
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / Math.max(1, a.length - 1));
};
// The 30-day at-the-money vol of day i.
export const atmVol = (s, i) => vol(s, i, 30 / DAYS_PER_YEAR, 1);

// Stats of one run (all in % of the notional of 100): P&L total and per year, annualised
// volatility of the daily P&L, their ratio, max drawdown, worst day, worst month, share of
// positive months (months with at least 10 trading days in the period), costs per year.
export function stats(s, res) {
  const N = res.equity.length;
  const years = (s.day[res.i1] - s.day[res.i0]) / DAYS_PER_YEAR;
  const daily = Array.from(res.pnl).slice(1);
  const total = res.equity[N - 1] - 100;
  let peak = -Infinity, mdd = 0;
  const drawdown = new Float64Array(N);
  for (let k = 0; k < N; k++) {
    peak = Math.max(peak, res.equity[k]);
    drawdown[k] = res.equity[k] - peak;
    mdd = Math.min(mdd, drawdown[k]);
  }
  const months = new Map();
  for (let k = 1; k < N; k++) {
    const m = res.dates[k].slice(0, 7);
    const v = months.get(m) || { pnl: 0, days: 0 };
    v.pnl += res.pnl[k];
    v.days++;
    months.set(m, v);
  }
  const full = [...months.entries()].filter(([, v]) => v.days >= 10);
  const volYear = std(daily) * Math.sqrt(TRADING_DAYS);
  let worstDay = 1;
  for (let k = 2; k < N; k++) if (res.pnl[k] < res.pnl[worstDay]) worstDay = k;
  const worstMonth = full.length ? full.reduce((a, b) => (b[1].pnl < a[1].pnl ? b : a)) : null;
  return {
    years, total, perYear: total / years, volYear, ratio: volYear > 0 ? total / years / volYear : NaN,
    maxDrawdown: mdd, drawdown, worstDay: { date: res.dates[worstDay], pnl: res.pnl[worstDay] },
    worstMonth: worstMonth ? { month: worstMonth[0], pnl: worstMonth[1].pnl } : null,
    positiveMonths: full.length ? full.filter(([, v]) => v.pnl > 0).length / full.length : NaN, months: full.length,
    costsPerYear: res.costs / years,
    parts: Object.fromEntries(Object.entries(res.parts).map(([k, a]) => [k, a.reduce((x, y) => x + y, 0)])),
  };
}

// Days of the run tagged by the terciles of the 30-day at-the-money vol over the whole
// surface (low, middle, high), from the start of each day; per regime, the average daily
// P&L, its volatility and the share of positive days.
export function regimes(s, res) {
  const all = Array.from({ length: s.n }, (_, i) => atmVol(s, i)).filter(Number.isFinite).sort((a, b) => a - b);
  const q = (p) => all[Math.min(all.length - 1, Math.floor(p * all.length))];
  const cuts = [q(1 / 3), q(2 / 3)];
  const groups = [[], [], []];
  for (let k = 1; k < res.dates.length; k++) {
    const v = atmVol(s, res.i0 + k - 1);
    if (!Number.isFinite(v)) continue;
    groups[v < cuts[0] ? 0 : v < cuts[1] ? 1 : 2].push(res.pnl[k]);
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

// SPX's daily moves over the run: [{k, date, move (in %), pnl}] sorted by size of move.
export function moves(s, res) {
  const out = [];
  for (let k = 1; k < res.dates.length; k++) {
    const i = res.i0 + k;
    out.push({ k, date: res.dates[k], move: 100 * (s.S[i] / s.S[i - 1] - 1), pnl: res.pnl[k] });
  }
  return out.sort((a, b) => Math.abs(b.move) - Math.abs(a.move));
}

// Events of the underlying inside the run: P&L of the strategy and of SPX over each window.
export function events(s, res, list) {
  return list.map(([name, from, to]) => {
    const ks = res.dates.map((d, k) => [d, k]).filter(([d]) => d >= from && d <= to).map(([, k]) => k);
    if (ks.length < 2) return null;
    const a = ks[0], b = ks.at(-1);
    return { name, from: res.dates[a], to: res.dates[b], pnl: res.equity[b] - res.equity[a], spx: 100 * (res.bench[b] / res.bench[a] - 1) };
  }).filter(Boolean);
}

// Both runs (unhedged and hedged) and their statistics.
export function backtest(s, strategy, opts = {}) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const plain = run(s, strategy, { ...opts, hedge: false });
  if (plain.error) return { error: plain.error };
  const hedged = run(s, strategy, { ...opts, hedge: true });
  if (hedged.error) return { error: hedged.error };
  const main = strategy.hedge ? hedged : plain;
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return { main, plain, hedged, stats: { main: stats(s, main), plain: stats(s, plain), hedged: stats(s, hedged) }, ms: t1 - t0 };
}
