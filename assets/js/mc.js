// Autocall Monte Carlo (batch 05, B4): the Athena and Phoenix pages. Small on purpose: the
// Price section will bring a general Monte Carlo engine, which may replace this module.
//
// Model: Black-Scholes, constant sigma and r, no dividends. ln S is simulated exactly on the
// observation dates only (no time-stepping error):
//   ln S_{t_i} = ln S_{t_{i-1}} + (r - sigma^2/2) dt_i + sigma sqrt(dt_i) Z_i.
// The capital barrier is observed at maturity only (European), so no path between dates is
// needed. Normals: mulberry32 (seed 7) and the Marsaglia polar method, generated once and
// reused for every spot, bump and control (common random numbers).
//
// A contract: {dates: [t_1, ..., t_n] (years), S0 (initial level), trigger, capital,
//   coupon: {kind: 'athena', rate}          rate per year elapsed, paid at autocall, or
//           {kind: 'phoenix', amount, barrier, memory}   paid on each date at or above barrier}.
// At the first date with S >= trigger the note pays 100 (plus the Athena coupon rate * t_i,
// or the Phoenix coupon of that date) and ends. If never called, at t_n: the Phoenix coupon
// if due, and 100 if S >= capital, else 100 S / S0. Values in percent of a notional of 100.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Standard normals from a uniform generator, Marsaglia polar method (two per accepted pair).
export function polar(u) {
  let spare = null;
  return () => {
    if (spare !== null) {
      const z = spare;
      spare = null;
      return z;
    }
    let x, y, s;
    do {
      x = 2 * u() - 1;
      y = 2 * u() - 1;
      s = x * x + y * y;
    } while (s >= 1 || s === 0);
    const m = Math.sqrt((-2 * Math.log(s)) / s);
    spare = y * m;
    return x * m;
  };
}

// N paths of n normals each, path after path, seed 7 unless given; cached, so a page
// draws them once. Returns {Z}.
const cache = new Map();
export function normals(N, n, seed = 7) {
  const key = `${N}:${n}:${seed}`;
  if (!cache.has(key)) {
    const next = polar(mulberry32(seed));
    const Z = new Float64Array(N * n);
    for (let k = 0; k < Z.length; k++) Z[k] = next();
    cache.set(key, { Z });
  }
  return cache.get(key);
}

// Log-paths m_i = ln(S_{t_i} / S) of every path, for given sigma, r and a valuation `shift`
// years after issue (every date minus shift), and the discount factors of the dates.
function logPaths(c, Z, N, sigma, r, shift) {
  const n = c.dates.length;
  const t = c.dates.map((d) => d - shift);
  const dt = t.map((d, i) => d - (i ? t[i - 1] : 0));
  const mu = dt.map((h) => (r - 0.5 * sigma * sigma) * h);
  const sd = dt.map((h) => sigma * Math.sqrt(h));
  const m = new Float64Array(N * n);
  for (let p = 0; p < N; p++) {
    let x = 0;
    for (let i = 0; i < n; i++) {
      x += mu[i] + sd[i] * Z[p * n + i];
      m[p * n + i] = x;
    }
  }
  return { m, t, df: t.map((d) => Math.exp(-r * d)) };
}

// Discounted payoff of path p from spot S; out (optional) collects its outcome:
// {date: index called or -1, loss, coupons (undiscounted), pieces}. The pieces add up to
// the payoff (the replication of the autocall pages): coupons (the Phoenix coupon digitals),
// calls (the autocall digitals: 100, plus the Athena coupon), notional (100 at maturity if
// never called) and put (minus the down-and-in put struck at S0, barrier at maturity:
// -(100 - 100 S_T / S0) if never called and S_T < capital).
function payoff(c, lp, p, S, out) {
  const n = c.dates.length;
  const { m, t, df } = lp;
  const lnTrig = Math.log(c.trigger / S);
  const cp = c.coupon;
  const lnCB = cp.kind === 'phoenix' ? Math.log(cp.barrier / S) : 0;
  let v = 0;
  let coupons = 0;
  let missed = 0;
  let cpv = 0; // present value of the Phoenix coupons
  for (let i = 0; i < n; i++) {
    const x = m[p * n + i];
    if (cp.kind === 'phoenix') {
      if (x >= lnCB) {
        const due = cp.amount * (cp.memory ? 1 + missed : 1);
        v += df[i] * due;
        cpv += df[i] * due;
        coupons += due;
        missed = 0;
      } else missed++;
    }
    if (x >= lnTrig) {
      // The Athena coupon is fixed by the contract: rate times the years from issue to t_i.
      const bonus = cp.kind === 'athena' ? cp.rate * c.dates[i] : 0;
      v += df[i] * (100 + bonus);
      coupons += bonus;
      if (out) Object.assign(out, { date: i, loss: false, coupons, pieces: { coupons: cpv, calls: df[i] * (100 + bonus), notional: 0, put: 0 } });
      return v;
    }
  }
  const ST = S * Math.exp(m[p * n + n - 1]);
  const loss = ST < c.capital;
  v += df[n - 1] * (loss ? (100 * ST) / c.S0 : 100);
  if (out) Object.assign(out, { date: -1, loss, coupons, pieces: { coupons: cpv, calls: 0, notional: df[n - 1] * 100, put: loss ? -df[n - 1] * (100 - (100 * ST) / c.S0) : 0 } });
  return v;
}

// Mean and standard error of the discounted payoff at spot S.
function mean(c, lp, N, S) {
  let s = 0;
  let s2 = 0;
  for (let p = 0; p < N; p++) {
    const v = payoff(c, lp, p, S);
    s += v;
    s2 += v * v;
  }
  const mu = s / N;
  return { value: mu, se: Math.sqrt(Math.max(s2 / N - mu * mu, 0) / (N - 1)) };
}

// Bumps of the Greeks: S +- 1, sigma +- 1 vol point, one day later, r +- 1 bp.
export const BUMP = { S: 1, sigma: 0.01, day: 1 / 365, r: 1e-4 };

// Value and the five Greeks (delta, gamma, vega per unit sigma, theta per year, rho per
// unit r) on a spot grid (default 41 spots, 50 to 150), with the value's standard error.
export const SPOTS = Array.from({ length: 41 }, (_, i) => 50 + 2.5 * i);
export function autocallCurves(c, { sigma, r, N = 50000, seed = 7, spots = SPOTS }) {
  const n = c.dates.length;
  const { Z } = normals(N, n, seed);
  const base = logPaths(c, Z, N, sigma, r, 0);
  const sp = logPaths(c, Z, N, sigma + BUMP.sigma, r, 0);
  const sm = logPaths(c, Z, N, sigma - BUMP.sigma, r, 0);
  const rp = logPaths(c, Z, N, sigma, r + BUMP.r, 0);
  const rm = logPaths(c, Z, N, sigma, r - BUMP.r, 0);
  const day = logPaths(c, Z, N, sigma, r, BUMP.day);
  const out = { spots, value: [], se: [], delta: [], gamma: [], vega: [], theta: [], rho: [] };
  for (const S of spots) {
    const v = mean(c, base, N, S);
    const up = mean(c, base, N, S + BUMP.S).value;
    const dn = mean(c, base, N, S - BUMP.S).value;
    out.value.push(v.value);
    out.se.push(v.se);
    out.delta.push((up - dn) / (2 * BUMP.S));
    out.gamma.push((up - 2 * v.value + dn) / (BUMP.S * BUMP.S));
    out.vega.push((mean(c, sp, N, S).value - mean(c, sm, N, S).value) / (2 * BUMP.sigma));
    out.theta.push((mean(c, day, N, S).value - v.value) / BUMP.day);
    out.rho.push((mean(c, rp, N, S).value - mean(c, rm, N, S).value) / (2 * BUMP.r));
  }
  return out;
}

// The five Greeks at one spot with their standard errors (each estimator's per-path
// differences on the same normals), for the tests and the report.
export function autocallGreeksAt(c, { S = 100, sigma, r, N = 50000, seed = 7 }) {
  const n = c.dates.length;
  const { Z } = normals(N, n, seed);
  const lp = {
    base: logPaths(c, Z, N, sigma, r, 0), sp: logPaths(c, Z, N, sigma + BUMP.sigma, r, 0), sm: logPaths(c, Z, N, sigma - BUMP.sigma, r, 0),
    rp: logPaths(c, Z, N, sigma, r + BUMP.r, 0), rm: logPaths(c, Z, N, sigma, r - BUMP.r, 0), day: logPaths(c, Z, N, sigma, r, BUMP.day),
  };
  const est = {
    value: (p) => payoff(c, lp.base, p, S),
    delta: (p) => (payoff(c, lp.base, p, S + BUMP.S) - payoff(c, lp.base, p, S - BUMP.S)) / (2 * BUMP.S),
    gamma: (p) => (payoff(c, lp.base, p, S + BUMP.S) - 2 * payoff(c, lp.base, p, S) + payoff(c, lp.base, p, S - BUMP.S)) / (BUMP.S * BUMP.S),
    vega: (p) => (payoff(c, lp.sp, p, S) - payoff(c, lp.sm, p, S)) / (2 * BUMP.sigma),
    theta: (p) => (payoff(c, lp.day, p, S) - payoff(c, lp.base, p, S)) / BUMP.day,
    rho: (p) => (payoff(c, lp.rp, p, S) - payoff(c, lp.rm, p, S)) / (2 * BUMP.r),
  };
  const res = {};
  for (const [k, f] of Object.entries(est)) {
    let s = 0;
    let s2 = 0;
    for (let p = 0; p < N; p++) {
      const x = f(p);
      s += x;
      s2 += x * x;
    }
    const mu = s / N;
    res[k] = { value: mu, se: Math.sqrt(Math.max(s2 / N - mu * mu, 0) / (N - 1)) };
  }
  return res;
}

// Outcome statistics at spot S: probability of an autocall at each date, of the full
// capital back at maturity, of a loss; expected life (years) and expected coupons paid
// (undiscounted, per 100); the value and its standard error; the mean of each piece.
export function autocallStats(c, { S = 100, sigma, r, N = 50000, seed = 7 }) {
  const n = c.dates.length;
  const { Z } = normals(N, n, seed);
  const lp = logPaths(c, Z, N, sigma, r, 0);
  const called = new Array(n).fill(0);
  let returned = 0;
  let loss = 0;
  let life = 0;
  let coupons = 0;
  let s = 0;
  let s2 = 0;
  const pieces = { coupons: 0, calls: 0, notional: 0, put: 0 };
  const o = {};
  for (let p = 0; p < N; p++) {
    const v = payoff(c, lp, p, S, o);
    s += v;
    s2 += v * v;
    for (const k in pieces) pieces[k] += o.pieces[k];
    if (o.date >= 0) {
      called[o.date]++;
      life += c.dates[o.date];
    } else {
      life += c.dates[n - 1];
      if (o.loss) loss++;
      else returned++;
    }
    coupons += o.coupons;
  }
  const mu = s / N;
  return {
    value: mu, se: Math.sqrt(Math.max(s2 / N - mu * mu, 0) / (N - 1)),
    called: called.map((k) => k / N), returned: returned / N, loss: loss / N, life: life / N, coupons: coupons / N,
    pieces: Object.fromEntries(Object.entries(pieces).map(([k, x]) => [k, x / N])),
  };
}

// The first `count` simulated paths from spot S, for display: their values on the
// observation dates are those priced above; between dates, a Brownian bridge on normals from
// a second mulberry32 stream (seed + 1), `perYear` points a year. Each path stops at its
// autocall date. [{t: [...], s: [...], outcome: 'called' | 'returned' | 'loss'}].
export function samplePaths(c, { S = 100, sigma, r, N = 50000, seed = 7, count = 40, perYear = 52 }) {
  const n = c.dates.length;
  const { Z } = normals(N, n, seed);
  const lp = logPaths(c, Z, count, sigma, r, 0);
  const bridge = polar(mulberry32(seed + 1));
  const out = [];
  const o = {};
  for (let p = 0; p < count; p++) {
    payoff(c, lp, p, S, o);
    const last = o.date >= 0 ? o.date : n - 1;
    const t = [0];
    const x = [0];
    for (let i = 0; i <= last; i++) {
      const t0 = i ? c.dates[i - 1] : 0;
      const t1 = c.dates[i];
      const x0 = i ? lp.m[p * n + i - 1] : 0;
      const x1 = lp.m[p * n + i];
      const k = Math.max(1, Math.round((t1 - t0) * perYear));
      // Brownian bridge from (t0, x0) to (t1, x1) on k steps.
      let xa = x0;
      for (let j = 1; j < k; j++) {
        const ta = t0 + ((j - 1) * (t1 - t0)) / k;
        const tb = t0 + (j * (t1 - t0)) / k;
        const mu = xa + ((x1 - xa) * (tb - ta)) / (t1 - ta);
        const sd = sigma * Math.sqrt(((tb - ta) * (t1 - tb)) / (t1 - ta));
        xa = mu + sd * bridge();
        t.push(tb);
        x.push(xa);
      }
      t.push(t1);
      x.push(x1);
    }
    out.push({ t, s: x.map((v) => S * Math.exp(v)), outcome: o.date >= 0 ? 'called' : o.loss ? 'loss' : 'returned' });
  }
  return out;
}

// The contract's maturity redemption if the note was not called before maturity, as a
// function of S_T: an autocall at the last date (100 plus the Athena coupon), else 100 above
// the capital barrier, 100 S_T / S0 below; plus the Phoenix coupon of the last date when
// due (every earlier coupon assumed paid).
export function maturityValue(c, ST) {
  const T = c.dates.at(-1);
  const cp = c.coupon;
  const coupon = cp.kind === 'phoenix' ? (ST >= cp.barrier ? cp.amount : 0) : ST >= c.trigger ? cp.rate * T : 0;
  const redemption = ST >= c.trigger || ST >= c.capital ? 100 : (100 * ST) / c.S0;
  return coupon + redemption;
}

// Levels of the contract, in increasing order: capital barrier, coupon barrier, trigger.
export const levelsOf = (c) => [c.capital, ...(c.coupon.kind === 'phoenix' ? [c.coupon.barrier] : []), c.trigger];
