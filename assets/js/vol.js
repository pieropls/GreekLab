// The pipeline of the volatility tutorial (volatility/surface.html), pure functions, no DOM:
// quotes -> clean -> parity -> iv -> smiles -> svi -> arbitrage -> surface -> localVol -> vix.
// Each stage is a function of the previous ones and of its own settings. It mirrors the
// Python reference scripts/vol/surface.py line by line (same algorithms, sequential sums,
// fixed starts and tolerances); tests/vol.test.mjs checks the two against each other.
// Vols are decimals (0.2 = 20%), times in years of 365 days, total variance w = sigma^2 tau.

// exp and log from +, -, *, / only (correctly rounded operations), written the same way in
// scripts/vol/surface.py, so that both pipelines are bit for bit identical: a Nelder-Mead fit
// then takes the same path in both. Accurate to about one unit in the last place.
const LN2_HI = 6.93147180369123816490e-01, LN2_LO = 1.90821492927058770002e-10, INV_LN2 = 1.44269504088896338700e+00;
const SQRT2 = 1.4142135623730951, SQRT1_2 = 0.7071067811865476;
const POW2 = new DataView(new ArrayBuffer(8));
function ldexp(p, n) {
  POW2.setUint32(0, (n + 1023) << 20); POW2.setUint32(4, 0);
  return p * POW2.getFloat64(0);
}
export function xexp(x) {
  if (x !== x) return NaN;
  if (x > 709.7) return Infinity;
  if (x < -745.2) return 0;
  const n = Math.floor(x * INV_LN2 + 0.5);
  const r = (x - n * LN2_HI) - n * LN2_LO;
  let p = 1;
  for (let k = 13; k > 0; k--) p = 1 + r * p / k;
  return n < -1000 ? ldexp(ldexp(p, n + 600), -600) : n > 1023 ? ldexp(ldexp(p, n - 600), 600) : ldexp(p, n);
}
export function xlog(x) {
  if (!(x > 0)) return x === 0 ? -Infinity : NaN;
  if (x === Infinity) return Infinity;
  let m = x, e = 0;
  while (m >= SQRT2) { m *= 0.5; e++; }
  while (m < SQRT1_2) { m *= 2; e--; }
  const s = (m - 1) / (m + 1), s2 = s * s;
  let p = 1 / 23;
  for (let k = 21; k > 0; k -= 2) p = 1 / k + s2 * p;
  return e * LN2_HI + (e * LN2_LO + 2 * s * p);
}

// Hart's normal distribution (as assets/js/bs.js), on xexp
const SQRT_2PI = Math.sqrt(2 * Math.PI);
export const normPdf = (x) => xexp(-0.5 * x * x) / SQRT_2PI;
export function normCdf(x) {
  const a = Math.abs(x);
  let c;
  if (a > 37) c = 0;
  else {
    const e = xexp(-0.5 * a * a);
    if (a < 7.07106781186547) {
      let n = 3.52624965998911e-2 * a + 0.700383064443688;
      n = n * a + 6.37396220353165;
      n = n * a + 33.912866078383;
      n = n * a + 112.079291497871;
      n = n * a + 221.213596169931;
      n = n * a + 220.206867912376;
      let d = 8.83883476483184e-2 * a + 1.75566716318264;
      d = d * a + 16.064177579207;
      d = d * a + 86.7807322029461;
      d = d * a + 296.564248779674;
      d = d * a + 637.333633378831;
      d = d * a + 793.826512519948;
      d = d * a + 440.413735824752;
      c = (e * n) / d;
    } else {
      let b = a + 0.65;
      b = a + 4 / b;
      b = a + 3 / b;
      b = a + 2 / b;
      b = a + 1 / b;
      c = e / b / 2.506628274631;
    }
  }
  return x > 0 ? 1 - c : c;
}

export const DEFAULTS = { zeroBid: true, crossed: true, wide: true, wideMax: 0.5, short: true, minDays: 1, expiries: 'monthlies' };
export const STAGES = ['quotes', 'clean', 'parity', 'iv', 'smiles', 'svi', 'arbitrage', 'surface', 'localVol', 'vix'];
export const FILTERS = ['zeroBid', 'crossed', 'wide', 'short'];

const PARITY_BAND = 0.10, MIN_PAIRS = 5, D_RANGE = [0.8, 1.05];
const SPREAD_FLOOR = 0.01, WIDTH_FLOOR = 1e-4;
export const MIN_FIT = 8;
const GRID_N = 201, SIGMA_FLOOR = 0.1;
export const SURF_M = Array.from({ length: 41 }, (_, i) => 0.70 + 0.015 * i);
const T0 = Math.sqrt(7 / 365), T1 = Math.sqrt(730 / 365);
export const SURF_T = Array.from({ length: 30 }, (_, j) => { const x = T0 + (T1 - T0) * j / 29; return x * x; });
const YEAR_MIN = 525600;

// ---------------------------------------------------------------------------
// Black on the forward and its inverse

export function black(F, K, tau, sigma, call) {
  const s = sigma * Math.sqrt(tau);
  if (!(s > 0)) return call ? Math.max(F - K, 0) : Math.max(K - F, 0);
  const d1 = (xlog(F / K) + 0.5 * s * s) / s;
  const d2 = d1 - s;
  return call ? F * normCdf(d1) - K * normCdf(d2) : K * normCdf(-d2) - F * normCdf(-d1);
}

// Implied vol of an option price (discounted by D): Newton's method from the inflection point
// sqrt(2|ln F/K| / tau) clamped to [0.05, 5], bisection on [0, 10] whenever a step leaves the
// bracket. { vol, steps, path } (path: the iterates, kept when asked); vol NaN outside the
// no-arbitrage bounds or above 1000%.
export function impliedVol(price, F, K, tau, D, call, keepPath = false) {
  const t = price / D;
  const intrinsic = call ? Math.max(F - K, 0) : Math.max(K - F, 0);
  const upper = call ? F : K;
  const path = keepPath ? [] : null;
  if (!(tau > 0 && t > intrinsic && t < upper)) return { vol: NaN, steps: 0, path };
  let lo = 0, hi = 10;
  if (black(F, K, tau, hi, call) <= t) return { vol: NaN, steps: 0, path };
  const sq = Math.sqrt(tau);
  let x = Math.min(Math.max(Math.sqrt(2 * Math.abs(xlog(F / K)) / tau), 0.05), 5);
  for (let n = 1; n <= 100; n++) {
    if (path) path.push(x);
    const p = black(F, K, tau, x, call) - t;
    if (p === 0) return { vol: x, steps: n, path };
    if (p > 0) hi = x; else lo = x;
    const s = x * sq;
    const v = F * normPdf((xlog(F / K) + 0.5 * s * s) / s) * sq;
    let xn = v > 0 ? x - p / v : NaN;
    if (!(xn > lo && xn < hi)) xn = 0.5 * (lo + hi);
    if (Math.abs(xn - x) < 1e-12) { if (path) path.push(xn); return { vol: xn, steps: n, path }; }
    x = xn;
  }
  return { vol: x, steps: 100, path };
}

// ---------------------------------------------------------------------------
// Stage 1: quotes (from _gen/vol/spx-<date>-vols.json). The file holds no prices: each quote's
// mid is rebuilt from its implied vol on its expiry's parity F and D, its bid and ask from its
// relative spread s = (ask - bid) / mid, exactly as scripts/vol/surface.py does.

export function quotes(day) {
  const e = day.expiries, q = day.quotes, n = q.e.length;
  const expiries = e.date.map((date, i) => ({ i, date, root: e.root[i], settle: e.settle[i], tau: e.tau[i], monthly: e.root[i] === 'SPX' }));
  const Q = { day, expiries, n, e: Int32Array.from(q.e), call: new Uint8Array(n), K: Float64Array.from(q.strike), bid: new Float64Array(n), ask: new Float64Array(n) };
  for (let i = 0; i < n; i++) {
    Q.call[i] = q.type.charCodeAt(i) === 67 ? 1 : 0;
    const x = Q.e[i];
    const mid = e.D[x] * black(e.F[x], Q.K[i], e.tau[x], q.iv[i], Q.call[i] === 1);
    Q.bid[i] = mid * (1 - q.s[i] / 2);
    Q.ask[i] = mid * (1 + q.s[i] / 2);
  }
  // Quotes of each expiry are contiguous (the file is sorted by expiry, strike, type)
  Q.start = new Int32Array(expiries.length + 1);
  for (let i = 0; i < n; i++) Q.start[Q.e[i] + 1] = i + 1;
  for (let j = 1; j <= expiries.length; j++) Q.start[j] = Math.max(Q.start[j], Q.start[j - 1]);
  return Q;
}

// ---------------------------------------------------------------------------
// Stage 2: clean. The filters apply in order; each counts the quotes it removes that no
// earlier filter removed. reason: 0 kept, 1 + index in FILTERS otherwise.

export function clean(Q, st) {
  const reason = new Uint8Array(Q.n);
  const removed = { zeroBid: 0, crossed: 0, wide: 0, short: 0 };
  const kept = [];
  for (let i = 0; i < Q.n; i++) {
    const b = Q.bid[i], a = Q.ask[i], tau = Q.expiries[Q.e[i]].tau;
    let r = 0;
    if (st.zeroBid && !(b > 0)) r = 1;
    else if (st.crossed && b >= a) r = 2;
    else if (st.wide && (a - b) > st.wideMax * 0.5 * (a + b)) r = 3;
    else if (st.short && tau * 365 < st.minDays) r = 4;
    reason[i] = r;
    if (r) removed[FILTERS[r - 1]]++; else kept.push(i);
  }
  return { reason, removed, kept: Int32Array.from(kept) };
}

// ---------------------------------------------------------------------------
// Stage 3: parity. Per expiry, C - P = D (F - K) by weighted least squares (weights 1 / the
// spread of C - P) on the strikes within 10% of the forward: a first pass around the strike
// where |C - P| is smallest, a second around the forward of the first.

function wls(K, y, w) {
  let sw = 0, swk = 0, swy = 0;
  for (let i = 0; i < K.length; i++) sw += w[i];
  for (let i = 0; i < K.length; i++) swk += w[i] * K[i];
  for (let i = 0; i < K.length; i++) swy += w[i] * y[i];
  const kc = swk / sw, yc = swy / sw;
  let num = 0, den = 0;
  for (let i = 0; i < K.length; i++) num += w[i] * (K[i] - kc) * (y[i] - yc);
  for (let i = 0; i < K.length; i++) { const d = K[i] - kc; den += w[i] * (d * d); }
  const b = num / den;
  return [yc - b * kc, b];
}

const mid = (Q, i) => 0.5 * (Q.bid[i] + Q.ask[i]);

// The strikes of one expiry with both a call and a put among the given quotes, ascending:
// { K, c, p } (quote indices).
export function pairs(Q, idx) {
  const calls = new Map(), puts = new Map();
  for (const i of idx) (Q.call[i] ? calls : puts).set(Q.K[i], i);
  const ks = [...calls.keys()].filter((k) => puts.has(k)).sort((a, b) => a - b);
  return ks.map((k) => ({ K: k, c: calls.get(k), p: puts.get(k) }));
}

export function parity(Q, C) {
  const by = new Map();
  for (const i of C.kept) {
    const e = Q.e[i];
    if (!by.has(e)) by.set(e, []);
    by.get(e).push(i);
  }
  const out = new Map();
  for (const e of [...by.keys()].sort((a, b) => a - b)) {
    const pr = pairs(Q, by.get(e));
    const rec = { e, pairs: pr.length };
    out.set(e, rec);
    if (pr.length < MIN_PAIRS) { rec.reason = `only ${pr.length} strikes with both a call and a put`; continue; }
    const K = pr.map((x) => x.K);
    const y = pr.map((x) => mid(Q, x.c) - mid(Q, x.p));
    const w = pr.map((x) => 1 / Math.max((Q.ask[x.c] - Q.bid[x.c]) + (Q.ask[x.p] - Q.bid[x.p]), SPREAD_FLOOR));
    let j0 = 0;
    for (let j = 1; j < y.length; j++) if (Math.abs(y[j]) < Math.abs(y[j0])) j0 = j;
    let Fc = K[j0], ok = true, a, b, D, F, band;
    for (let pass = 0; pass < 2; pass++) {
      band = K.map((k) => Math.abs(k / Fc - 1) <= PARITY_BAND);
      const sel = (arr) => arr.filter((_, j) => band[j]);
      if (sel(K).length < MIN_PAIRS) { ok = false; break; }
      [a, b] = wls(sel(K), sel(y), sel(w));
      D = -b;
      if (!(D_RANGE[0] < D && D < D_RANGE[1])) { ok = false; break; }
      F = a / D;
      Fc = F;
    }
    if (!ok) { rec.reason = 'no stable line'; continue; }
    const tau = Q.expiries[e].tau;
    let maxres = 0, nb = 0;
    for (let j = 0; j < K.length; j++) if (band[j]) { nb++; maxres = Math.max(maxres, Math.abs(y[j] - (a + b * K[j]))); }
    Object.assign(rec, { D, F, a, b, band: nb, maxres, r: -xlog(D) / tau, carry: xlog(F / Q.day.spot) / tau });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Stage 4: implied vols of every kept quote of an expiry with a forward: mid, bid and ask.
// Arrays over all quotes; has[i] = 1 where computed.

export function iv(Q, C, P) {
  const n = Q.n;
  const V = { has: new Uint8Array(n), mid: new Float64Array(n).fill(NaN), bid: new Float64Array(n).fill(NaN), ask: new Float64Array(n).fill(NaN), steps: new Uint8Array(n), otm: new Uint8Array(n), k: new Float64Array(n).fill(NaN), count: 0, otmCount: 0 };
  for (const i of C.kept) {
    const e = Q.e[i];
    const p = P.get(e);
    if (!p || p.F === undefined) continue;
    const F = p.F, D = p.D, tau = Q.expiries[e].tau, K = Q.K[i], call = Q.call[i] === 1;
    const b = Q.bid[i], a = Q.ask[i];
    const m = impliedVol(0.5 * (b + a), F, K, tau, D, call);
    V.has[i] = 1;
    V.mid[i] = m.vol;
    V.steps[i] = m.steps;
    V.bid[i] = b > 0 ? impliedVol(b, F, K, tau, D, call).vol : NaN;
    V.ask[i] = impliedVol(a, F, K, tau, D, call).vol;
    V.otm[i] = (call ? K >= F : K < F) ? 1 : 0;
    V.k[i] = xlog(K / F);
    V.count++;
    if (V.otm[i] && Number.isFinite(m.vol)) V.otmCount++;
  }
  return V;
}

// ---------------------------------------------------------------------------
// Stage 5: smiles of the shown expiries (out-of-the-money mids), at-the-money vol, 25-delta
// risk reversal, one-month and one-year at-the-money vols.

export function interp(x, xs, ys) {
  if (x <= xs[0]) return ys[0];
  if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
  let j = 0;
  while (xs[j + 1] < x) j++;
  const f = (x - xs[j]) / (xs[j + 1] - xs[j]);
  return ys[j] + f * (ys[j + 1] - ys[j]);
}

function deltaVol(pts, target) {
  for (let j = 0; j + 1 < pts.length; j++) {
    const [c0, v0] = pts[j], [c1, v1] = pts[j + 1];
    if ((c0 - target) * (c1 - target) <= 0 && c0 !== c1) return v0 + (target - c0) / (c1 - c0) * (v1 - v0);
  }
  return NaN;
}

export function shownExpiries(Q, st) {
  return Q.expiries.filter((x) => x.monthly || st.expiries === 'all');
}

export function smiles(Q, C, P, V, st) {
  const list = [];
  for (const x of shownExpiries(Q, st)) {
    const e = x.i;
    const idx = [];
    for (let i = Q.start[e]; i < Q.start[e + 1]; i++) if (V.has[i] && V.otm[i] && Number.isFinite(V.mid[i])) idx.push(i);
    idx.sort((a, b) => V.k[a] - V.k[b] || a - b);
    const rec = { e, tau: x.tau, n: idx.length, idx };
    if (idx.length >= 2) {
      const ks = idx.map((i) => V.k[i]), vs = idx.map((i) => V.mid[i]);
      rec.atm = ks[0] <= 0 && 0 <= ks[ks.length - 1] ? interp(0, ks, vs) : NaN;
      const st_ = Math.sqrt(x.tau);
      const cd = ks.map((k, j) => normCdf((-k + 0.5 * vs[j] * vs[j] * x.tau) / (vs[j] * st_)));
      const puts = [], calls = [];
      ks.forEach((k, j) => (k < 0 ? puts : calls).push([cd[j], vs[j]]));
      rec.p25 = deltaVol(puts, 0.75);
      rec.c25 = deltaVol(calls, 0.25);
      rec.rr25 = rec.p25 - rec.c25;
    } else Object.assign(rec, { atm: NaN, p25: NaN, c25: NaN, rr25: NaN });
    list.push(rec);
  }
  const withAtm = list.filter((r) => Number.isFinite(r.atm));
  const ts = withAtm.map((r) => r.tau);
  const atmAt = (days) => {
    const T = days / 365;
    if (!ts.length || T > ts[ts.length - 1]) return NaN;
    const wv = withAtm.map((r) => r.atm * r.atm * r.tau);
    return T >= ts[0] ? Math.sqrt(interp(T, ts, wv) / T) : withAtm[0].atm;
  };
  const withRr = list.filter((r) => Number.isFinite(r.rr25));
  const rr1m = withRr.length ? interp(30 / 365, withRr.map((r) => r.tau), withRr.map((r) => r.rr25)) : NaN;
  return { list, v1m: atmAt(30), v3m: atmAt(91), v1y: atmAt(365), rr1m };
}

// ---------------------------------------------------------------------------
// SVI: w(k) = a + b (rho (k - m) + sqrt((k - m)^2 + sigma^2)), p = [a, b, rho, m, sigma]

export function sviW(p, k) {
  const y = k - p[3];
  return p[0] + p[1] * (p[2] * y + Math.sqrt(y * y + p[4] * p[4]));
}

// w, w', w'' at k
export function sviD(p, k) {
  const [a, b, rho, m, s] = p;
  const y = k - m;
  const r = Math.sqrt(y * y + s * s);
  return [a + b * (rho * y + r), b * (rho + y / r), b * s * s / (r * r * r)];
}

// Gatheral's g(k): the risk-neutral density is non-negative where g >= 0 (sviD inlined: no
// allocation in the fits' inner loops; the same operations in the same order)
export function gFn(p, k) {
  const b = p[1], s = p[4], y = k - p[3];
  const r = Math.sqrt(y * y + s * s);
  const w = p[0] + b * (p[2] * y + r), w1 = b * (p[2] + y / r), w2 = b * s * s / (r * r * r);
  const t = 1 - k * w1 / (2 * w);
  return t * t - w1 * w1 / 4 * (1 / w + 0.25) + w2 / 2;
}

// Density of the index at expiry per unit of strike, from an SVI slice: g(k) phi(d2) / (K sqrt w)
export function sviDensity(p, k, F) {
  const w = sviW(p, k);
  const d2 = -k / Math.sqrt(w) - Math.sqrt(w) / 2;
  return gFn(p, k) * normPdf(d2) / Math.sqrt(w) / (F * xexp(k));
}

// onIter(x, f), when given, sees the best vertex after each iteration (the page animates the search).
export function nelderMead(f, x0, step, maxIter, ftol = 1e-12, xtol = 1e-10, onIter = null) {
  const n = x0.length;
  let xs = [x0.slice()];
  for (let i = 0; i < n; i++) xs.push(x0.map((v, j) => v + (j === i ? step[j] : 0)));
  let fs = xs.map(f);
  let it = 0;
  const cmp = (a, b) => (fs[a] < fs[b] ? -1 : fs[a] > fs[b] ? 1 : 0);
  for (it = 0; it < maxIter; it++) {
    const order = Array.from({ length: n + 1 }, (_, i) => i).sort(cmp);
    xs = order.map((i) => xs[i]);
    fs = order.map((i) => fs[i]);
    let spread = 0;
    for (let i = 1; i <= n; i++) for (let j = 0; j < n; j++) spread = Math.max(spread, Math.abs(xs[i][j] - xs[0][j]));
    if (onIter) onIter(xs[0], fs[0]);
    if (fs[n] - fs[0] <= ftol * Math.abs(fs[0]) + 1e-300 && spread <= xtol) break;
    const c = new Array(n).fill(0);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) c[j] += xs[i][j];
    for (let j = 0; j < n; j++) c[j] /= n;
    const w = xs[n];
    const xr = c.map((v, j) => v + (v - w[j]));
    const fr = f(xr);
    if (fr < fs[0]) {
      const xe = c.map((v, j) => v + 2 * (v - w[j]));
      const fe = f(xe);
      if (fe < fr) { xs[n] = xe; fs[n] = fe; } else { xs[n] = xr; fs[n] = fr; }
    } else if (fr < fs[n - 1]) {
      xs[n] = xr; fs[n] = fr;
    } else {
      let xc, fc, accept;
      if (fr < fs[n]) { xc = c.map((v, j) => v + 0.5 * (xr[j] - v)); fc = f(xc); accept = fc <= fr; }
      else { xc = c.map((v, j) => v + 0.5 * (w[j] - v)); fc = f(xc); accept = fc < fs[n]; }
      if (accept) { xs[n] = xc; fs[n] = fc; }
      else for (let i = 1; i <= n; i++) { xs[i] = xs[i].map((v, j) => xs[0][j] + 0.5 * (v - xs[0][j])); fs[i] = f(xs[i]); }
    }
  }
  let b = 0;
  for (let i = 1; i <= n; i++) if (fs[i] < fs[b]) b = i;
  return { x: xs[b], f: fs[b], iter: it + 1 };
}

// Nelder-Mead, restarted from its best point with a fresh simplex while that improves
export function nmRestart(f, x0, step, maxIter) {
  let r = nelderMead(f, x0, step, maxIter);
  for (let i = 0; i < 10; i++) {
    const y = nelderMead(f, r.x, step, maxIter);
    if (!(y.f < r.f)) break;
    r = y;
  }
  return r;
}

// Points of one smile for the fit: k, total variance of the mid, weight 1 / bid-ask width in
// vol, the mid, bid and ask vols.
export function fitPoints(Q, V, rec) {
  const idx = rec.idx.filter((i) => Number.isFinite(V.bid[i]) && Number.isFinite(V.ask[i]));
  const n = idx.length;
  const F = { idx, tau: rec.tau, k: new Float64Array(n), W: new Float64Array(n), om: new Float64Array(n), mid: new Float64Array(n), bid: new Float64Array(n), ask: new Float64Array(n) };
  idx.forEach((i, j) => {
    F.k[j] = V.k[i]; F.mid[j] = V.mid[i]; F.bid[j] = V.bid[i]; F.ask[j] = V.ask[i];
    F.W[j] = V.mid[i] * V.mid[i] * rec.tau;
    F.om[j] = 1 / Math.max(V.ask[i] - V.bid[i], WIDTH_FLOOR);
  });
  return F;
}

// For fixed m and sigma, w = a + c y + d z (y = k - m, z = sqrt(y^2 + sigma^2)) is linear in
// (a, c, d): least squares with a profiled out, (c, d) in d >= |c| (|rho| <= 1) and
// d + |c| <= 2 (Lee's bound on the wings). [objective, a, c, d]
let Y = new Float64Array(0), Zs = new Float64Array(0);
function inner(k, W, om, m, s) {
  const n = k.length;
  if (Y.length < n) { Y = new Float64Array(n); Zs = new Float64Array(n); }
  // Each sum still runs in index order, as in the Python (fused loops, same operations)
  let sw = 0, sy = 0, sz = 0, sW = 0;
  for (let i = 0; i < n; i++) {
    const y = k[i] - m, z = Math.sqrt(y * y + s * s);
    Y[i] = y; Zs[i] = z;
    sw += om[i]; sy += om[i] * y; sz += om[i] * z; sW += om[i] * W[i];
  }
  const ym = sy / sw, zm = sz / sw, Wm = sW / sw;
  let syy = 0, syz = 0, szz = 0, syw = 0, szw = 0, sww = 0;
  for (let i = 0; i < n; i++) {
    const yc = Y[i] - ym, zc = Zs[i] - zm, Wc = W[i] - Wm, o = om[i];
    syy += o * yc * yc; syz += o * yc * zc; szz += o * zc * zc; syw += o * yc * Wc; szw += o * zc * Wc; sww += o * Wc * Wc;
  }
  const q = (c, d) => sww - 2 * c * syw - 2 * d * szw + c * c * syy + 2 * c * d * syz + d * d * szz;
  const det = syy * szz - syz * syz;
  let best = null;
  if (det > 0) {
    const c = (syw * szz - szw * syz) / det;
    const d = (szw * syy - syw * syz) / det;
    if (d >= Math.abs(c) && d + Math.abs(c) <= 2) best = [q(c, d), c, d];
  }
  if (best === null) {
    const corners = [[0, 0], [1, 1], [0, 2], [-1, 1]];
    for (let e = 0; e < 4; e++) {
      const [c0, d0] = corners[e], [c1, d1] = corners[(e + 1) % 4];
      const dc = c1 - c0, dd = d1 - d0;
      const A = dc * dc * syy + 2 * dc * dd * syz + dd * dd * szz;
      const B = (c0 * dc * syy + (c0 * dd + d0 * dc) * syz + d0 * dd * szz) - (dc * syw + dd * szw);
      const t = A > 0 ? Math.min(Math.max(-B / A, 0), 1) : 0;
      const c = c0 + t * dc, d = d0 + t * dd;
      const v = q(c, d);
      if (best === null || v < best[0]) best = [v, c, d];
    }
  }
  const [v, c, d] = best;
  return [v, Wm - c * ym - d * zm, c, d];
}

function fitAtm(F) {
  return F.k.length ? Math.sqrt(Math.max(interp(0, F.k, F.W), 1e-8) / F.tau) : 0.2;
}

// Weighted least squares on total variance (weights 1 / bid-ask width in vol): Nelder-Mead on
// (m, sqrt sigma) from four starts, (a, b, rho) solved exactly inside. Only +, -, *, / and sqrt
// in the objective: correctly rounded everywhere, so Python and JavaScript take the same path.
function sviObjective(F) {
  const { k, W, om, tau } = F;
  let sw = 0;
  for (let i = 0; i < om.length; i++) sw += om[i];
  const sk = Math.sqrt(tau) * fitAtm(F);
  const smin = SIGMA_FLOOR * sk;
  const obj = (x) => {
    const m = x[0], s = x[1] * x[1];
    if (!(smin <= s && s <= 10 && Math.abs(m) <= 2 && x[1] > 0)) return Infinity;
    const [v, a, c, d] = inner(k, W, om, m, s);
    const minvar = a + s * Math.sqrt(Math.max(d * d - c * c, 0));
    return v + (minvar < 0 ? 100 * sw * minvar * minvar : 0);
  };
  const params = (x) => { const m = x[0], s = x[1] * x[1]; const [, a, c, d] = inner(k, W, om, m, s); return [a, d, d > 0 ? c / d : 0, m, s]; };
  return { obj, params, sk, smin };
}

export function sviRaw(F) {
  const { obj, params, sk } = sviObjective(F);
  let best = null;
  for (const [m0, s0] of [[0, sk], [-sk, sk], [sk, sk], [0, 0.3 * sk]]) {
    const r = nelderMead(obj, [m0, Math.sqrt(s0)], [0.5 * sk, 0.3 * Math.sqrt(sk)], 400);
    if (best === null || r.f < best.f) best = r;
  }
  return params(best.x);
}

// One search from the reader's own m and sigma (step 6's Fit): the parameters after each
// Nelder-Mead iteration, and the objective at the end (to compare with the four-start fit).
export function sviSearch(F, m0, s0) {
  const { obj, params, sk, smin } = sviObjective(F);
  const path = [];
  const r = nelderMead(obj, [Math.min(Math.max(m0, -2), 2), Math.sqrt(Math.min(Math.max(s0, smin * 1.01), 10))], [0.5 * sk, 0.3 * Math.sqrt(sk)], 400, 1e-12, 1e-10, (x) => path.push(params(x)));
  return { path, f: r.f, best: obj };
}

export function fitStats(p, F) {
  const n = F.k.length;
  let sse = 0, inside = 0;
  for (let i = 0; i < n; i++) {
    const v = Math.sqrt(Math.max(sviW(p, F.k[i]), 0) / F.tau);
    const err = v - F.mid[i];
    sse += err * err;
    if (v >= F.bid[i] && v <= F.ask[i]) inside++;
  }
  return { rmse: Math.sqrt(sse / n), inside: inside / n, sse, n };
}

// Fits are pure functions of their points: the worker keeps the last ones, keyed by their
// exact inputs, so that a change that leaves an expiry's quotes alone does not refit it.
const memo = new Map();
function remember(key, f) {
  if (memo.has(key)) return memo.get(key);
  const v = f();
  if (memo.size > 2000) memo.delete(memo.keys().next().value);
  memo.set(key, v);
  return v;
}
const keyOf = (...arrs) => arrs.map((a) => Array.prototype.join.call(a, ',')).join('|');

export function svi(Q, V, S) {
  return S.list.map((rec) => {
    const F = fitPoints(Q, V, rec);
    const r = { e: rec.e, tau: rec.tau, n: F.idx.length, F };
    if (F.idx.length < MIN_FIT) r.reason = `only ${F.idx.length} quotes with a bid and an ask vol`;
    else {
      F.key = keyOf([rec.tau], F.k, F.W, F.om, F.mid, F.bid, F.ask);
      r.p = remember(`raw|${F.key}`, () => sviRaw(F));
      Object.assign(r, fitStats(r.p, F));
      r.smin = SIGMA_FLOOR * Math.sqrt(rec.tau) * fitAtm(F);
      let lo = Infinity, hi = -Infinity;
      for (const x of F.k) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
      r.grid = [lo, hi];
    }
    return r;
  });
}

// ---------------------------------------------------------------------------
// Stage 7: arbitrage checks and the arbitrage-free refit

export function linspace(lo, hi, n = GRID_N) {
  return Array.from({ length: n }, (_, j) => lo + (hi - lo) * j / (n - 1));
}

// Butterfly grid: the expiry's quoted range of k
export const gridOf = (r) => linspace(r.grid[0], r.grid[1]);

// Calendar grid: where both expiries are quoted (null if nowhere)
export function overlap(r, prev) {
  const lo = Math.max(r.grid[0], prev.grid[0]), hi = Math.min(r.grid[1], prev.grid[1]);
  return hi > lo ? linspace(lo, hi) : null;
}

export function runs(neg) {
  const out = [];
  let start = null;
  neg.forEach((v, j) => {
    if (v && start === null) start = j;
    if (!v && start !== null) { out.push([start, j - 1]); start = null; }
  });
  if (start !== null) out.push([start, neg.length - 1]);
  return out;
}

// Butterfly: expiries where g < 0 somewhere on their quoted range. Calendar: runs of the
// overlap of two neighbouring fitted expiries where the later one's total variance is below.
export function violations(fits, key) {
  const butterfly = [], calendar = [];
  let prev = null;
  for (const r of fits) {
    if (!r[key]) continue;
    const g = gridOf(r).map((k) => gFn(r[key], k));
    if (g.some((x) => x < 0)) butterfly.push({ e: r.e, points: g.filter((x) => x < 0).length, min: Math.min(...g) });
    const H = prev ? overlap(r, prev) : null;
    if (H) {
      const d = H.map((k) => sviW(r[key], k) - sviW(prev[key], k));
      for (const [a, b] of runs(d.map((x) => x < 0))) calendar.push({ e: r.e, prev: prev.e, k0: H[a], k1: H[b] });
    }
    prev = r;
  }
  return { butterfly, calendar };
}

// Refit from the raw fit with penalties keeping g >= 0.001 on the quoted range and w at least
// the previous expiry's (plus 1e-6 of the mean variance) where both are quoted; the penalty
// weight grows 100-fold until no violation is left.
function arbFree(r, prev) {
  const F = r.F;
  const G = gridOf(r);
  const H = prev ? overlap(r, prev) : null;
  const wprev = H ? H.map((k) => sviW(prev.pa, k)) : null;
  const { k, W, om } = F;
  let sW = 0, sw = 0;
  for (let i = 0; i < W.length; i++) sW += W[i];
  for (let i = 0; i < om.length; i++) sw += om[i];
  const wbar = sW / W.length;
  const norm = sw * wbar * wbar;
  const cleanNow = (p) => {
    for (const x of G) if (gFn(p, x) < 0) return false;
    if (wprev) for (let j = 0; j < H.length; j++) if (sviW(p, H[j]) < wprev[j]) return false;
    return true;
  };
  if (cleanNow(r.p)) return [r.p.slice(), 0];
  const [a, b, rho0, m, s] = r.p;
  const rho = Math.min(Math.max(rho0, -0.999), 0.999);
  let u = [a, Math.sqrt(Math.max(b, 1e-6)), rho / Math.sqrt(1 - rho * rho), m, Math.sqrt(Math.max(s, r.smin * 1.001))];
  let step = [0.1 * wbar, 0.05 + 0.1 * u[1], 0.1 + 0.1 * Math.abs(u[2]), 0.1 * Math.sqrt(wbar), 0.1 * u[4]];
  // b = x1^2, rho = x2 / sqrt(1 + x2^2), sigma = x4^2: algebraic, as in the raw fit
  const unpack = (x) => [x[0], x[1] * x[1], x[2] / Math.sqrt(1 + x[2] * x[2]), x[3], x[4] * x[4]];
  let rounds = 0, lam = 10, p = r.p.slice();
  while (lam <= 1e7) {
    rounds++;
    const L = lam;
    const obj = (x) => {
      const q = unpack(x);
      if (!(r.smin <= q[4] && q[4] <= 10 && Math.abs(q[3]) <= 2 && q[1] < 50)) return Infinity;
      let data = 0;
      for (let i = 0; i < k.length; i++) { const d = sviW(q, k[i]) - W[i]; data += om[i] * (d * d); }
      data /= norm;
      const minvar = q[0] + q[1] * q[4] * Math.sqrt(1 - q[2] * q[2]);
      if (minvar <= 0) return Infinity;
      let pen = 0;
      for (const x of G) { const gd = Math.max(0, 1e-3 - gFn(q, x)); pen += gd * gd; }
      if (wprev) {
        let pc = 0;
        for (let j = 0; j < H.length; j++) { const cd = Math.max(0, (wprev[j] + 1e-6 * wbar - sviW(q, H[j])) / wbar); pc += cd * cd; }
        pen += pc;
      }
      const lee = q[1] * (1 + Math.abs(q[2])) - 2;
      if (lee > 0) pen += lee * lee;
      return data + L * pen;
    };
    u = nmRestart(obj, u, step, 3000).x;
    p = unpack(u);
    if (cleanNow(p)) break;
    lam *= 100;
    step = step.map((x) => x * 0.5);
  }
  return [p, rounds];
}

export function arbitrage(fits) {
  let prev = null;
  for (const r of fits) {
    if (!r.p) continue;
    [r.pa, r.rounds] = remember(`af|${r.F.key}|${r.p.join(',')}|${prev ? `${prev.pa.join(',')}|${prev.grid.join(',')}` : ''}`, () => arbFree(r, prev));
    const s = fitStats(r.pa, r.F);
    Object.assign(r, { rmse_a: s.rmse, inside_a: s.inside, sse_a: s.sse });
    prev = r;
  }
  const fitted = fits.filter((r) => r.p);
  const n = fitted.reduce((t, r) => t + r.n, 0);
  let sse = 0, sseA = 0;
  for (const r of fitted) sse += r.sse;
  for (const r of fitted) sseA += r.sse_a;
  const raw = violations(fits, 'p'), af = violations(fits, 'pa');
  raw.rmse = n ? Math.sqrt(sse / n) : NaN;
  af.rmse = n ? Math.sqrt(sseA / n) : NaN;
  return { raw, af };
}

// Breeden-Litzenberger on the raw out-of-the-money mids of one expiry: call prices (puts
// through parity), second differences divided by D, on strikes at least a tenth of a standard
// deviation apart (h = 0.1 F atm sqrt(tau)). { K, density, dips, pts (the quotes used) }
export function rawDensity(Q, V, P, rec) {
  const p = P.get(rec.e);
  const h = 0.1 * p.F * rec.atm * Math.sqrt(rec.tau);
  const all = [];
  for (let i = Q.start[rec.e]; i < Q.start[rec.e + 1]; i++) if (V.has[i] && V.otm[i]) all.push(i);
  all.sort((a, b) => Q.K[a] - Q.K[b] || a - b);
  const pts = [];
  for (const i of all) if (!pts.length || Q.K[i] - Q.K[pts[pts.length - 1]] >= h) pts.push(i);
  const K = pts.map((i) => Q.K[i]);
  const Cp = pts.map((i) => (Q.call[i] ? mid(Q, i) : mid(Q, i) + p.D * (p.F - Q.K[i])));
  const density = [];
  for (let j = 1; j < K.length - 1; j++) {
    const s1 = (Cp[j] - Cp[j - 1]) / (K[j] - K[j - 1]);
    const s2 = (Cp[j + 1] - Cp[j]) / (K[j + 1] - K[j]);
    density.push(2 * (s2 - s1) / (K[j + 1] - K[j - 1]) / p.D);
  }
  return { K: K.slice(1, -1), density, dips: runs(density.map((x) => x < 0)).length, pts };
}

// ---------------------------------------------------------------------------
// Stages 8 and 9: the surface (total variance linear in maturity between the fitted expiries
// at fixed k = ln K/F, constant implied vol before the first and after the last) and local vol.

export const slicesOf = (fits, key = 'pa') => fits.filter((r) => r[key]).map((r) => [r.tau, r[key], r.grid]);

// w, dw/dT, dw/dk, d2w/dk2 at (k, T)
export function wAt(sl, k, T) {
  const [t0, p0] = sl[0];
  if (T < t0) {
    const [w, w1, w2] = sviD(p0, k);
    const f = T / t0;
    return [w * f, w / t0, w1 * f, w2 * f];
  }
  let j = 0;
  while (j + 1 < sl.length && sl[j + 1][0] <= T) j++;
  if (j + 1 === sl.length) {
    const [w, w1, w2] = sviD(sl[j][1], k);
    const f = T / sl[j][0];
    return [w * f, w / sl[j][0], w1 * f, w2 * f];
  }
  const [ta, pa] = sl[j], [tb, pb] = sl[j + 1];
  const [wa, wa1, wa2] = sviD(pa, k), [wb, wb1, wb2] = sviD(pb, k);
  const f = (T - ta) / (tb - ta);
  return [wa + f * (wb - wa), (wb - wa) / (tb - ta), wa1 + f * (wb1 - wa1), wa2 + f * (wb2 - wa2)];
}

// Is k quoted on the expiries that make the surface at T (both neighbours, or the nearest one)?
export function quotedAt(sl, k, T) {
  let j = 0;
  while (j + 1 < sl.length && sl[j + 1][0] <= T) j++;
  const g = T < sl[0][0] || j + 1 === sl.length ? sl[T < sl[0][0] ? 0 : j][2] : [Math.max(sl[j][2][0], sl[j + 1][2][0]), Math.min(sl[j][2][1], sl[j + 1][2][1])];
  return k >= g[0] && k <= g[1];
}

// Gatheral's local variance from the total-variance surface; NaN where it is not defined
export function localVar(w, wT, w1, w2, k) {
  const den = 1 - k / w * w1 + 0.25 * (-0.25 - 1 / w + k * k / (w * w)) * w1 * w1 + 0.5 * w2;
  return w > 0 && wT > 0 && den > 0 ? wT / den : NaN;
}

export function surface(fits, M = SURF_M, Ts = SURF_T) {
  const sl = slicesOf(fits);
  return Ts.map((T) => M.map((x) => { const w = wAt(sl, xlog(x), T)[0]; return w > 0 ? Math.sqrt(w / T) : NaN; }));
}

// Local vol on the grid, where the market quotes (beyond, its derivatives come from the
// extrapolated wings of the fits and mean nothing)
export function localVol(fits, M = SURF_M, Ts = SURF_T) {
  const sl = slicesOf(fits);
  return Ts.map((T) => M.map((x) => {
    const k = xlog(x);
    if (!quotedAt(sl, k, T)) return NaN;
    const [w, wT, w1, w2] = wAt(sl, k, T);
    const v = localVar(w, wT, w1, w2, k);
    return v === v ? Math.sqrt(v) : NaN;
  }));
}

// Implied and local vol along one maturity, at the given k
export function sliceAt(fits, T, ks) {
  const sl = slicesOf(fits);
  return ks.map((k) => {
    const [w, wT, w1, w2] = wAt(sl, k, T);
    const lv = quotedAt(sl, k, T) ? localVar(w, wT, w1, w2, k) : NaN;
    return { k, iv: w > 0 ? Math.sqrt(w / T) : NaN, lv: lv === lv ? Math.sqrt(lv) : NaN };
  });
}

// Local over implied skew at the money: slopes in k at k = 0 (h = 0.01)
export function skewRatio(fits, T) {
  const sl = slicesOf(fits);
  const h = 0.01;
  const both = (k) => {
    const [w, wT, w1, w2] = wAt(sl, k, T);
    return [Math.sqrt(w / T), Math.sqrt(localVar(w, wT, w1, w2, k))];
  };
  const [i1, l1] = both(h), [i0, l0] = both(-h);
  return (l1 - l0) / (i1 - i0);
}

// ---------------------------------------------------------------------------
// Stage 10: the VIX, Cboe's way

// rows: [K, call bid, call ask, put bid, put ask] by strike (null where not quoted). rule
// 'cboe': Cboe's strip (no zero bids, stop after two consecutive zero bids); 'all': every row.
export function vixTerm(rows, T, D, rule) {
  const growth = 1 / D;
  const both = rows.filter((r) => r[1] !== null && r[3] !== null && (rule === 'all' || (r[1] > 0 && r[3] > 0)));
  if (!both.length) return null;
  const diff = both.map((r) => Math.abs(0.5 * (r[1] + r[2]) - 0.5 * (r[3] + r[4])));
  let j = 0;
  for (let i = 1; i < diff.length; i++) if (diff[i] < diff[j]) j = i;
  const ks = both[j][0], cmid = 0.5 * (both[j][1] + both[j][2]), pmid = 0.5 * (both[j][3] + both[j][4]);
  const F = ks + growth * (cmid - pmid);
  let i0 = -1;
  rows.forEach((r, i) => { if (r[0] <= F) i0 = i; });
  if (i0 < 0) return null;
  const K0 = rows[i0][0];
  const strip = [];
  let zeros = 0;
  for (let i = i0 - 1; i >= 0; i--) {
    const r = rows[i];
    if (r[3] === null) continue;
    if (rule === 'cboe') {
      if (!(r[3] > 0)) { zeros++; if (zeros === 2) break; continue; }
      zeros = 0;
    }
    strip.push([r[0], 'P', 0.5 * (r[3] + r[4])]);
  }
  strip.reverse();
  const r0 = rows[i0];
  const mids = [];
  if (r0[1] !== null) mids.push(0.5 * (r0[1] + r0[2]));
  if (r0[3] !== null) mids.push(0.5 * (r0[3] + r0[4]));
  strip.push([K0, 'PC', mids.reduce((a, b) => a + b, 0) / mids.length]);
  zeros = 0;
  for (let i = i0 + 1; i < rows.length; i++) {
    const r = rows[i];
    if (r[1] === null) continue;
    if (rule === 'cboe') {
      if (!(r[1] > 0)) { zeros++; if (zeros === 2) break; continue; }
      zeros = 0;
    }
    strip.push([r[0], 'C', 0.5 * (r[1] + r[2])]);
  }
  const n = strip.length;
  let total = 0;
  strip.forEach((s, i) => {
    let dK;
    if (n === 1) dK = 0;
    else if (i === 0) dK = strip[1][0] - s[0];
    else if (i === n - 1) dK = s[0] - strip[i - 1][0];
    else dK = 0.5 * (strip[i + 1][0] - strip[i - 1][0]);
    const c = dK / (s[0] * s[0]) * growth * s[2];
    s.push(dK, c);
    total += c;
  });
  const term2 = (F / K0 - 1) * (F / K0 - 1) / T;
  return { F, K0, Kstar: ks, strip, sum: total, term1: 2 / T * total, term2, var: 2 / T * total - term2 };
}

export function vixCombine(T1, v1, T2, v2) {
  const N1 = T1 * YEAR_MIN, N2 = T2 * YEAR_MIN, N30 = 30 * 1440, N365 = 365 * 1440;
  const x = (T1 * v1 * (N2 - N30) / (N2 - N1) + T2 * v2 * (N30 - N1) / (N2 - N1)) * N365 / N30;
  return x > 0 ? 100 * Math.sqrt(x) : NaN;
}

// Monday of the week of an ISO date (the week key)
function weekOf(iso) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

// Cboe's universe: the AM-settled SPX monthlies and the PM-settled SPXW expiring at the end of
// a week (the last SPXW expiry of its week), except on the date of an SPX monthly. Near: the
// latest with 23 to 30 days; next: the earliest with more than 30 and at most 37 days.
export function vixExpiries(Q) {
  const ex = Q.expiries;
  const am = new Set(ex.filter((x) => x.root === 'SPX').map((x) => x.date));
  const weeks = new Map();
  for (const x of ex) if (x.root === 'SPXW') { const wk = weekOf(x.date); if (!weeks.has(wk) || x.date > weeks.get(wk)) weeks.set(wk, x.date); }
  const ends = new Set(weeks.values());
  const ok = ex.filter((x) => x.root === 'SPX' || (ends.has(x.date) && !am.has(x.date)));
  const days = (x) => x.tau * 365;
  const pick = (arr, better) => arr.reduce((a, x) => (a === null || better(x, a) ? x : a), null);
  const later = (x, a) => days(x) > days(a), sooner = (x, a) => days(x) < days(a);
  const near = pick(ok.filter((x) => days(x) >= 23 && days(x) <= 30), later) ?? pick(ok.filter((x) => days(x) <= 30), later);
  const next = pick(ok.filter((x) => days(x) > 30 && days(x) <= 37), sooner) ?? pick(ok.filter((x) => days(x) > 30), sooner);
  return [near, next];
}

export function vixRows(Q, idx) {
  const by = new Map();
  for (const i of idx) {
    const K = Q.K[i];
    if (!by.has(K)) by.set(K, [K, null, null, null, null]);
    const r = by.get(K);
    if (Q.call[i]) { r[1] = Q.bid[i]; r[2] = Q.ask[i]; } else { r[3] = Q.bid[i]; r[4] = Q.ask[i]; }
  }
  return [...by.keys()].sort((a, b) => a - b).map((k) => by.get(k));
}

export function vix(Q, C, P, rule) {
  const [n1, n2] = vixExpiries(Q);
  if (!n1 || !n2) return null;
  const kept = new Uint8Array(Q.n);
  for (const i of C.kept) kept[i] = 1;
  const terms = [];
  for (const x of [n1, n2]) {
    const e = x.i;
    const idx = [];
    for (let i = Q.start[e]; i < Q.start[e + 1]; i++) if (rule === 'cboe' || kept[i]) idx.push(i);
    const p = P.get(e);
    const D = p && p.D !== undefined ? p.D : xexp(-Q.day.tbill_3m * x.tau);
    const t = vixTerm(vixRows(Q, idx), x.tau, D, rule);
    if (!t) return null;
    Object.assign(t, { e, T: x.tau, D, R: -xlog(D) / x.tau });
    terms.push(t);
  }
  return { near: terms[0], next: terms[1], vix: vixCombine(terms[0].T, terms[0].var, terms[1].T, terms[1].var) };
}

// ---------------------------------------------------------------------------
// The pipeline: run from stage `from` (0 = everything) with the given settings, reusing the
// earlier stages of `prev`. Returns the results and the time each stage took.

export function selectedDefault(Q, S) {
  const ok = S.list.filter((r) => r.n >= MIN_FIT);
  return ok.length ? ok.reduce((a, r) => (Math.abs(r.tau * 365 - 30) < Math.abs(a.tau * 365 - 30) ? r : a)).e : null;
}

export function run(day, st, prev = null, from = 0, onStage = null) {
  const R = prev && from > 0 ? { ...prev } : {};
  const ms = { ...(R.ms || {}) };
  const t = (name, f) => { const t0 = performance.now(); R[name] = f(); ms[name] = performance.now() - t0; if (onStage) onStage(STAGES.indexOf(name)); };
  if (from <= 0) t('quotes', () => quotes(day));
  if (from <= 1) t('clean', () => clean(R.quotes, st));
  if (from <= 2) t('parity', () => parity(R.quotes, R.clean));
  if (from <= 3) t('iv', () => iv(R.quotes, R.clean, R.parity));
  if (from <= 4) t('smiles', () => smiles(R.quotes, R.clean, R.parity, R.iv, st));
  if (from <= 5) t('svi', () => svi(R.quotes, R.iv, R.smiles));
  if (from <= 6) t('arbitrage', () => arbitrage(R.svi));
  if (from <= 7) t('surface', () => (R.svi.some((r) => r.pa) ? surface(R.svi) : null));
  if (from <= 8) t('localVol', () => (R.svi.some((r) => r.pa) ? localVol(R.svi) : null));
  if (from <= 9) t('vix', () => ({ cboe: vix(R.quotes, R.clean, R.parity, 'cboe'), all: vix(R.quotes, R.clean, R.parity, 'all') }));
  R.ms = ms;
  return R;
}
