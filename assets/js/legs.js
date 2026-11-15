// A strategy is {name, legs: [{type, side, K, T, qty}], stock?}. A leg of type 'bond' pays
// its face at T (no K). An option leg with notional N has quantity N / K (structured notes,
// quoted in percent of a notional of 100: qty 100/K). A note has notional (the issue
// price, 100) and coupon c; chips lists the maturity chips of its Greek pages; an autocall
// has a contract (assets/js/mc.js) instead of legs.
// side is +1 (long) or -1 (short); T is maturity in years from inception. Legs may expire
// on different dates (calendars): the earliest is the near expiry T1.
// t is the time elapsed since inception, so each leg has tau = max(T - t, 0).
// Greeks are additive across legs; a stock leg has delta = qty and nothing else.
// A leg may have a style: 'vanilla' (default), 'digital' (pays Q), 'barrier' (barrier H,
// dir 'down' | 'up', knock 'out' | 'in') or 'asian' (geometric average, call or put).

import { price, greeks, digitalPrice, digitalGreeks, barrierPrice, barrierGreeks, asianPrice, asianGreeks } from './bs.js';
import { GREEK_KEYS } from './greeks.js';
import { autocallGreeksAt } from './mc.js';

// A zero-coupon bond paying face at T: value face e^{-r tau}, theta r face e^{-r tau},
// rho -tau face e^{-r tau}, every other Greek 0.
const bondGreeks = (face, tau, r) => {
  const v = face * Math.exp(-r * tau);
  return { ...Object.fromEntries(GREEK_KEYS.map((k) => [k, 0])), theta: r * v, rho: -tau * v };
};
export const isOption = (L) => L.type === 'call' || L.type === 'put';
const optionLegs = (strategy) => strategy.legs.filter(isOption);

function legPrice(L, S, tau, sigma, r) {
  if (L.type === 'bond') return L.face * Math.exp(-r * tau);
  if (L.style === 'digital') return digitalPrice(L.type, S, L.K, tau, sigma, r, L.Q);
  if (L.style === 'barrier') return barrierPrice(L.type, S, L.K, L.H, tau, sigma, r, barrierDir(L), L.knock || 'out');
  if (L.style === 'asian') return asianPrice(S, L.K, tau, sigma, r, L.type);
  return price(L.type, S, L.K, tau, sigma, r);
}

function legGreeks(L, S, tau, sigma, r) {
  if (L.type === 'bond') return bondGreeks(L.face, tau, r);
  if (L.style === 'digital') return digitalGreeks(L.type, S, L.K, tau, sigma, r, L.Q);
  if (L.style === 'barrier') return barrierGreeks(L.type, S, L.K, L.H, tau, sigma, r, barrierDir(L), L.knock || 'out');
  if (L.style === 'asian') return asianGreeks(S, L.K, tau, sigma, r, L.type);
  return greeks(L.type, S, L.K, tau, sigma, r);
}

export function strategyPrice(strategy, S, sigma, r, t = 0) {
  let v = (strategy.stock || 0) * S;
  for (const L of strategy.legs) v += L.side * L.qty * legPrice(L, S, Math.max(L.T - t, 0), sigma, r);
  return v;
}

export function strategyGreeks(strategy, S, sigma, r, t = 0) {
  const out = Object.fromEntries(GREEK_KEYS.map((k) => [k, 0]));
  out.delta = strategy.stock || 0;
  for (const L of strategy.legs) {
    const g = legGreeks(L, S, Math.max(L.T - t, 0), sigma, r);
    for (const k of GREEK_KEYS) out[k] += L.side * L.qty * g[k];
  }
  return out;
}

// Payoff of one leg at its own expiry. A digital pays Q in the money; a knock-out is
// plotted as the vanilla payoff where S_T is on the live side of H and 0 beyond it; a
// knock-in as the vanilla payoff (paid if the barrier was touched, as it must have been
// beyond H); an Asian leg pays (G_T - K)^+, plotted against the average G_T.
function legPayoff(L, ST) {
  if (L.type === 'bond') return L.face;
  const itm = L.type === 'call' ? ST > L.K : ST < L.K;
  if (L.style === 'digital') return itm ? L.Q : 0;
  if (L.style === 'barrier' && L.knock !== 'in' && (barrierDir(L) === 'down' ? ST <= L.H : ST >= L.H)) return 0;
  return L.type === 'call' ? Math.max(ST - L.K, 0) : Math.max(L.K - ST, 0);
}

// Payoff at expiry of a strategy with barrier legs, as its payoff plot draws it: by default
// the spot reaches S_T by the most direct path, so a barrier counts as touched only when
// S_T is on or beyond it (a knock-in pays the vanilla there, a knock-out 0); with
// touched = true, the barrier was touched before and the spot came back (a knock-in pays
// the vanilla everywhere, a knock-out nothing). Other legs pay their payoff.
export function directPayoff(strategy, ST, touched = false) {
  let v = (strategy.stock || 0) * ST;
  for (const L of strategy.legs) {
    if (L.style !== 'barrier') {
      v += L.side * L.qty * legPayoff(L, ST);
      continue;
    }
    const hit = touched || (barrierDir(L) === 'down' ? ST <= L.H : ST >= L.H);
    const vanilla = L.type === 'call' ? Math.max(ST - L.K, 0) : Math.max(L.K - ST, 0);
    v += L.side * L.qty * ((L.knock === 'in') === hit ? vanilla : 0);
  }
  return v;
}

// Payoff at expiry when every leg expires on the same date.
export function payoffAtExpiry(strategy, ST) {
  let v = (strategy.stock || 0) * ST;
  for (const L of strategy.legs) v += L.side * L.qty * legPayoff(L, ST);
  return v;
}

// Near expiry T1, and whether the legs expire on different dates.
const nearExpiry = (strategy) => Math.min(...strategy.legs.map((L) => L.T));
const EPS_T = 1e-9;
export const severalExpiries = (strategy) => strategy.legs.some((L) => L.T > nearExpiry(strategy) + EPS_T);
// The P&L at the near expiry is piecewise linear unless legs expire at different dates or a
// digital leg makes it a step: then the markers are found numerically.
const numericMarkers = (strategy) => severalExpiries(strategy) || strategy.legs.some((L) => L.style === 'digital');

// Value at the near expiry T1, spot S: the legs expiring at T1 pay their payoff, later legs
// are priced by Black-Scholes at their remaining time (sigma and r unchanged). With one
// expiry it is the payoff.
export function valueAtFirstExpiry(strategy, S, sigma, r) {
  const T1 = nearExpiry(strategy);
  let v = (strategy.stock || 0) * S;
  for (const L of strategy.legs) {
    v += L.side * L.qty * (L.T > T1 + EPS_T ? legPrice(L, S, L.T - T1, sigma, r) : legPayoff(L, S));
  }
  return v;
}

// Markers when the P&L at the near expiry is not piecewise linear (several expiries, or a
// digital's step, whose breakeven is the strike when the P&L changes sign across it): a
// uniform grid of 20,001 points on [0, 4 max K]; breakevens are its sign changes refined
// by bisection to 1e-8; max loss and max gain are its extremes (and the values at the
// strikes), unbounded when the slope
// beyond the grid (net call quantity plus shares) runs in the losing or winning direction.
function numericShape(strategy, premium, sigma, r) {
  const f = (S) => valueAtFirstExpiry(strategy, S, sigma, r) - premium;
  const top = 4 * Math.max(...optionLegs(strategy).map((L) => L.K));
  const n = 20000;
  const xs = Array.from({ length: n + 1 }, (_, i) => (top * i) / n);
  const ys = xs.map(f);
  const roots = [];
  for (let i = 1; i <= n; i++) {
    let [a, b, fa] = [xs[i - 1], xs[i], ys[i - 1]];
    if (ys[i] === 0 && i < n) { roots.push(b); continue; }
    if (fa * ys[i] >= 0) continue;
    while (b - a > 1e-8) {
      const c = (a + b) / 2;
      const fc = f(c);
      if (fa * fc <= 0) b = c;
      else [a, fa] = [c, fc];
    }
    const root = (a + b) / 2;
    // A sign change across a digital's jump is the strike itself.
    const jump = strategy.legs.find((L) => L.style === 'digital' && Math.abs(L.K - root) < 1e-6);
    roots.push(jump ? jump.K : root);
  }
  // The extremes sit at kinks (strikes of the legs expiring at T1): include them exactly.
  const at = [...ys, ...optionLegs(strategy).map((L) => f(L.K))];
  return { roots, min: Math.min(...at), max: Math.max(...at), slope: netSlope(strategy) };
}

// Slope of the P&L above every strike: calls contribute side * qty, stock its quantity; a
// digital pays a fixed amount, and an up-and-out call nothing above its barrier, so they
// add no slope.
const upAndOut = (L) => L.style === 'barrier' && L.knock !== 'in' && barrierDir(L) === 'up';
const netSlope = (strategy) =>
  (strategy.stock || 0) + strategy.legs.reduce((s, L) => s + (L.type === 'call' && L.style !== 'digital' && !upAndOut(L) ? L.side * L.qty : 0), 0);

// P&L at expiry is piecewise linear in S_T, with kinks at the strikes. Breakevens,
// max loss and max gain follow exactly from its values at 0 and at each strike and
// from its slope beyond the last strike. premium = net amount paid at inception.
// A knock-out's payoff jumps at H when it is positive there (a reverse barrier): its value
// on the live side, a relative 1e-9 from H, joins the points (the supremum of a gain capped
// there), and the interval across the jump holds no breakeven.
function expiryShape(strategy) {
  const kinks = optionLegs(strategy).flatMap((L) => (L.style === 'barrier' ? [L.K, L.H] : [L.K]));
  const jumps = strategy.legs
    .filter((L) => L.style === 'barrier' && L.knock !== 'in')
    .map((L) => [L.H, L.H * (barrierDir(L) === 'down' ? 1 + 1e-9 : 1 - 1e-9)]);
  const points = [...new Set([0, ...kinks, ...jumps.map((j) => j[1])])].sort((a, b) => a - b);
  const across = (a, b) => jumps.some(([H, h]) => Math.min(H, h) === a && Math.max(H, h) === b);
  return { points, slope: netSlope(strategy), across };
}

// Breakevens, max loss and max gain of the P&L at the (near) expiry. sigma and r price the
// legs still alive at the near expiry; they are not used when every leg expires together.
export function breakevens(strategy, premium, sigma = 0.2, r = 0.04) {
  if (numericMarkers(strategy)) return numericShape(strategy, premium, sigma, r).roots;
  const { points, slope, across } = expiryShape(strategy);
  const f = (S) => payoffAtExpiry(strategy, S) - premium;
  const out = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const fa = f(a);
    if (fa === 0 && a > 0) out.push(a);
    if (i + 1 < points.length) {
      const b = points[i + 1];
      const fb = f(b);
      if (fa * fb < 0 && !across(a, b)) out.push(a + ((b - a) * fa) / (fa - fb));
    } else if (slope !== 0 && fa * slope < 0) {
      out.push(a - fa / slope); // root beyond the last strike
    }
  }
  return out;
}

// Largest possible loss (positive number), or Infinity when the loss is unbounded.
export function maxLoss(strategy, premium, sigma = 0.2, r = 0.04) {
  if (numericMarkers(strategy)) {
    const { min, slope } = numericShape(strategy, premium, sigma, r);
    return slope < 0 ? Infinity : -min;
  }
  const { points, slope } = expiryShape(strategy);
  if (slope < 0) return Infinity;
  return -Math.min(...points.map((S) => payoffAtExpiry(strategy, S) - premium));
}

// Largest possible gain, or Infinity when the gain is unbounded.
export function maxGain(strategy, premium, sigma = 0.2, r = 0.04) {
  if (numericMarkers(strategy)) {
    const { max, slope } = numericShape(strategy, premium, sigma, r);
    return slope > 0 ? Infinity : max;
  }
  const { points, slope } = expiryShape(strategy);
  if (slope > 0) return Infinity;
  return Math.max(...points.map((S) => payoffAtExpiry(strategy, S) - premium));
}

// Distinct strikes in increasing order, and the centre of every plot: the midpoint of
// the lowest and the highest strike (the strike itself for one strike).
export const strikesOf = (strategy) => [...new Set(optionLegs(strategy).map((L) => L.K))].sort((a, b) => a - b);
export function centreOf(strategy) {
  const ks = strikesOf(strategy);
  return (ks[0] + ks.at(-1)) / 2;
}

// Purchase spot of the catalogue sparklines.
export const REF_SPOT = 100;

// Maturity chips of the Greek pages (chips in LIVE): 3M 1M 1W 1D by default, 1Y 6M 3M 1M
// for the reverse convertibles, none for the autocalls (Greeks at issue). The first and
// third chips are the default curves, the thumbnails use the first, and the exposure
// classifier both.
export const TAUS = { '1Y': 1, '6M': 0.5, '3M': 0.25, '1M': 1 / 12, '1W': 7 / 365, '1D': 1 / 365 };
export const chipsOf = (strategy) => strategy.chips || ['3M', '1M', '1W', '1D'];
const classTaus = (strategy) => [TAUS[chipsOf(strategy)[0]], TAUS[chipsOf(strategy)[2]]];

// Spot grid on [K - w, K + w], denser near the strike where short-dated Greeks are
// sharpest (spacing about 0.4x uniform at K, 2.5x at the edges). Includes K itself.
// Shared by the charts and the exposure tags, so tags describe what is plotted.
export function spotGrid(K, w, n = 361) {
  const a = 2.5;
  return Array.from({ length: n }, (_, i) => K + (w * Math.sinh(a * (-1 + (2 * i) / (n - 1)))) / Math.sinh(a));
}

// Exposure classifier (the spec; documented in docs/strategy-template.md).
// The sign of one Greek, zone by zone between the strikes, computed from the legs at the
// default parameters (sigma 20%, r 4%) over the plotted grid (0.6m to 1.4m, m the centre
// of the strikes), for the 3M and 1W maturities, always at the reference legs:
// - In each zone, a sign counts if its share of the zone's area between the curve and
//   zero exceeds 1%. Area, not pointwise values: Greeks such as speed or charm change
//   sign slightly off the strike, and the sliver next to K must not make the zone mixed.
//   A zone with under 1% of the largest zone's area has no sign ('0').
// - Maturities combine: equal signs stay; where one maturity is mixed (or empty), the
//   other maturity's sign is used; opposite signs give '±'.
// - An outer zone (below the lowest strike or above the highest) mixed at both
//   maturities is split at the outermost zero crossing of its 3M curve: the part next to
//   the strike keeps the zone name, the far part is 'deep ITM' / 'deep OTM' (strike
//   zones: 'far below K₁' / 'far above Kₙ'). Each part is classified again by the rules
//   above; a part still mixed gets no tag.
// - Adjacent parts with the same sign merge. Zones are named by desk moneyness for
//   single-option strategies (one option leg; bonds and shares do not count; call: S < K is
//   OTM, S > K is ITM; put: the reverse), and relative to the strikes otherwise (below K₁,
//   K₁ to K₂, above K₂).
// The maturities are the first and third chips of the page (3M and 1W by default).
const SUB = '₀₁₂₃₄₅₆₇₈₉';
const sub = (n) => String(n).split('').map((d) => SUB[d]).join('');

function exposureZones(strategy, key, { sigma = 0.2, r = 0.04, taus = classTaus(strategy) } = {}) {
  const m = centreOf(strategy);
  const xs = spotGrid(m, 0.4 * m);
  const strikes = strikesOf(strategy);
  const curves = taus.map((tau) => {
    const strat = withParams(strategy, strikes, tau);
    return xs.map((S) => strategyGreeks(strat, S, sigma, r)[key]);
  });
  const opt = optionLegs(strategy);
  const single = opt.length === 1;
  const name = (i) => (strikes.length > 1 ? `K${sub(i + 1)}` : 'K');
  const nZones = strikes.length + 1;
  const label = ({ zLo, zHi, deep }) => {
    if (single) {
      const moneyness = (opt[0].type === 'call') === (zLo === 0) ? 'OTM' : 'ITM';
      return deep ? `deep ${moneyness}` : moneyness;
    }
    const base = zLo === 0 ? `below ${name(zHi)}` : zHi === nZones - 1 ? `above ${name(zLo - 1)}` : `${name(zLo - 1)} to ${name(zHi)}`;
    return deep ? `far ${base}` : base;
  };
  return classifyZones(xs, curves, strikes, label);
}

// The classifier proper: curves (one per maturity, the first used for the crossings) on
// the grid xs, zones split at the levels; label({zLo, zHi, deep}) names a merged part.
export function classifyZones(xs, curves, strikes, label) {
  const edges = [-Infinity, ...strikes, Infinity];
  const nZones = edges.length - 1;

  // Positive and negative area of a curve over [lo, hi] (grid segments inside it).
  const areas = (ys, lo, hi) => {
    let pos = 0;
    let neg = 0;
    for (let i = 1; i < xs.length; i++) {
      if (!(xs[i - 1] >= lo && xs[i] <= hi)) continue;
      const y = (ys[i] + ys[i - 1]) / 2;
      const dA = Math.abs(y) * (xs[i] - xs[i - 1]);
      if (y > 0) pos += dA;
      else neg += dA;
    }
    return { pos, neg };
  };
  // Reference area per maturity: the largest strike zone, for the '0' rule.
  const largest = curves.map((ys) => Math.max(...edges.slice(0, -1).map((lo, z) => {
    const a = areas(ys, lo, edges[z + 1]);
    return a.pos + a.neg;
  })));
  const signOf = (m, lo, hi) => {
    const { pos, neg } = areas(curves[m], lo, hi);
    const tot = pos + neg;
    if (!(tot > 0.01 * largest[m])) return '0';
    const p = pos >= 0.01 * tot;
    const n = neg >= 0.01 * tot;
    return p && n ? '±' : p ? '+' : '−';
  };
  const combine = (a, b) => (a === b ? a : a === '0' ? b : b === '0' ? a : a === '±' ? b : b === '±' ? a : '±');
  const classify = (lo, hi) => curves.map((_, m) => signOf(m, lo, hi)).reduce(combine);

  // Outermost zero crossing of the 3M curve inside [lo, hi], ignoring numerical noise.
  const crossing = (lo, hi, fromLeft) => {
    const ys = curves[0];
    const scale = Math.max(...ys.map(Math.abs));
    const found = [];
    for (let i = 1; i < xs.length; i++) {
      if (!(xs[i - 1] >= lo && xs[i] <= hi)) continue;
      const a = ys[i - 1];
      const b = ys[i];
      if (a * b < 0 && Math.min(Math.abs(a), Math.abs(b)) > 1e-9 * scale) found.push(xs[i - 1] + ((xs[i] - xs[i - 1]) * a) / (a - b));
    }
    return found.length ? (fromLeft ? found[0] : found.at(-1)) : null;
  };

  // Parts in increasing spot: {z (strike zone index), deep, lo, hi, sign}.
  const parts = [];
  for (let z = 0; z < nZones; z++) {
    const lo = edges[z];
    const hi = edges[z + 1];
    const sign = classify(lo, hi);
    const outer = z === 0 || z === nZones - 1;
    const xc = sign === '±' && outer ? crossing(lo, hi, z === 0) : null;
    if (xc === null) {
      parts.push({ z, deep: false, lo, hi, sign });
    } else if (z === 0) {
      parts.push({ z, deep: true, lo, hi: xc, sign: classify(lo, xc) }, { z, deep: false, lo: xc, hi, sign: classify(xc, hi) });
    } else {
      parts.push({ z, deep: false, lo, hi: xc, sign: classify(lo, xc) }, { z, deep: true, lo: xc, hi, sign: classify(xc, hi) });
    }
  }

  // Merge adjacent parts with the same sign; a deep part merged into its neighbour stops
  // being deep. Each merged part spans strike zones zLo..zHi.
  const merged = [];
  for (const p of parts) {
    const last = merged.at(-1);
    if (last && last.sign === p.sign) {
      last.zHi = p.z;
      last.deep = last.deep && p.deep;
    } else {
      merged.push({ zLo: p.z, zHi: p.z, deep: p.deep, sign: p.sign });
    }
  }

  return merged.map((m) => ({ sign: m.sign, deep: m.deep, label: label(m) }));
}

// A Greek identically zero (a synthetic forward's gamma, vega, ...): its largest absolute
// value over the classifier grid, at both maturities, is below 1e-9 times the same Greek's
// largest absolute value for one long call struck at the centre m. Below that, what the
// legs give is numerical noise, not a sign.
export function isZeroGreek(strategy, key, { sigma = 0.2, r = 0.04, taus = classTaus(strategy) } = {}) {
  const m = centreOf(strategy);
  const xs = spotGrid(m, 0.4 * m);
  const strikes = strikesOf(strategy);
  const call = { legs: [{ type: 'call', side: +1, K: m, T: nearExpiry(strategy), qty: 1 }] };
  let own = 0;
  let ref = 0;
  for (const tau of taus) {
    const a = withParams(strategy, strikes, tau);
    const b = withParams(call, [m], tau);
    for (const S of xs) {
      own = Math.max(own, Math.abs(strategyGreeks(a, S, sigma, r)[key]));
      ref = Math.max(ref, Math.abs(strategyGreeks(b, S, sigma, r)[key]));
    }
  }
  return own < 1e-9 * ref;
}

// Tags for a Greek page: [{side: 'long'|'short'|'zero', zone, text}].
// - A Greek identically zero: one 'zero' tag.
// - One sign everywhere: a single 'long' or 'short' (the page names the Greek).
// - Every part but a deep one shares a sign: that sign as a plain tag, then the deep part
//   as an exception ('short', 'long deep ITM').
// - Otherwise one tag per zone, in increasing spot.
export function exposureTags(strategy, key, opts) {
  if (isZeroGreek(strategy, key, opts)) return [{ side: 'zero', zone: null, text: 'zero' }];
  return tagsOfZones(exposureZones(strategy, key, opts));
}
export function tagsOfZones(zones) {
  const signed = zones.filter((z) => z.sign === '+' || z.sign === '−');
  if (!signed.length) return [];
  const side = (z) => (z.sign === '+' ? 'long' : 'short');
  const plain = (z) => ({ side: side(z), zone: null, text: side(z) });
  const tag = (z) => ({ side: side(z), zone: z.label, text: `${side(z)} ${z.label}` });
  if (zones.every((z) => z.sign === signed[0].sign || z.sign === '0')) return [plain(signed[0])];
  const deep = zones.filter((z) => z.deep && (z.sign === '+' || z.sign === '−'));
  const rest = zones.filter((z) => !deep.includes(z) && z.sign !== '0');
  if (deep.length && rest.length && rest.every((z) => z.sign === rest[0].sign) && deep.every((z) => z.sign !== rest[0].sign)) {
    return [plain(rest[0]), ...deep.map(tag)];
  }
  return signed.map(tag);
}

// Sign column of the exposure table, from the same tags: '+' or '−' when constant; a
// plain sign with its deep exception ('− · + deep ITM'); otherwise the zones
// ('+ OTM / − ITM'); '±' when no zone has a clear sign; '0' for a Greek identically zero.
// Returns {parts, sep}.
export function exposureSign(strategy, key, opts) {
  return signOfTags(exposureTags(strategy, key, opts));
}
export function signOfTags(tags) {
  if (!tags.length) return { parts: [{ sign: '±', zone: null }], sep: '' };
  if (tags[0].side === 'zero') return { parts: [{ sign: '0', zone: null }], sep: '' };
  const parts = tags.map((t) => ({ sign: t.side === 'long' ? '+' : '−', zone: t.zone }));
  return { parts, sep: parts[0].zone === null ? ' · ' : ' / ' };
}

// Same structure, re-struck and re-dated (used by the chart controls). Ks holds the
// distinct strikes in increasing order: each leg takes the value at the index of its
// reference strike. T sets the near expiry: every leg's maturity shifts by T - T0, T0 the
// earliest reference maturity, so the gap between expiries is kept. H, when given, is the
// barrier level of barrier legs.
export function withParams(strategy, Ks, T, H) {
  const ref = strikesOf(strategy);
  const T0 = nearExpiry(strategy);
  return {
    ...strategy,
    legs: strategy.legs.map((L) => {
      const leg = { ...L, T: L.T + (T - T0) };
      if (isOption(L)) {
        leg.K = Ks[ref.indexOf(L.K)];
        if (L.notional) leg.qty = L.notional / leg.K;
      }
      if (L.style === 'barrier' && H != null) leg.H = H;
      return leg;
    }),
  };
}

// The barrier leg of a strategy, if any (its H gets a slider and a marker), and its
// direction: down when the barrier is below the spot.
export const barrierLeg = (strategy) => strategy.legs.find((L) => L.style === 'barrier') || null;
export const barrierDir = (L) => L.dir || (L.type === 'call' ? 'down' : 'up');
// An Asian leg: the expiry P&L is drawn against the average G_T.
export const hasAsianLeg = (strategy) => strategy.legs.some((L) => L.style === 'asian');

export const LONG_CALL = { name: 'Long Call', legs: [{ type: 'call', side: +1, K: 100, T: 0.25, qty: 1 }] };

// Structured notes (batch 05, C4): Greek pages at 1Y 6M 3M 1M; the autocalls' contracts
// (assets/js/mc.js), Greeks at issue, first order only.
const NOTE_CHIPS = ['1Y', '6M', '3M', '1M'];
const FIRST_ORDER = ['delta', 'gamma', 'vega', 'theta', 'rho'];
const ATHENA = { dates: [1, 2, 3], S0: 100, trigger: 100, capital: 60, coupon: { kind: 'athena', rate: 8 } };
const PHOENIX = {
  dates: Array.from({ length: 12 }, (_, i) => 0.25 * (i + 1)), S0: 100, trigger: 100, capital: 60,
  coupon: { kind: 'phoenix', amount: 1.25, barrier: 70, memory: true },
};

// The catalogue: [{section, group, name, slug, dir, vol, extra, live, strategy}], section
// 'vanillas' or 'exotics' (the folder of the page). Vanilla groups pair each long
// position with its short counterpart. dir: bullish | bearish | neutral; vol: 'long vol' |
// 'short vol' | null, authored for vanillas and computed for exotics (the sign of the
// engine's vega at the reference point, S = 100, sigma 20%, r 4%); extra: further outlined
// grey tags (a barrier's regime, a note's 'capital at risk'). Live pages have a strategy
// object, {legs, stock?}, at the reference strikes and maturity; the catalogue adds its name.
const LIVE = {
  'long-call': { legs: LONG_CALL.legs },
  'short-call': { legs: [{ type: 'call', side: -1, K: 100, T: 0.25, qty: 1 }] },
  'long-put': { legs: [{ type: 'put', side: +1, K: 100, T: 0.25, qty: 1 }] },
  'short-put': { legs: [{ type: 'put', side: -1, K: 100, T: 0.25, qty: 1 }] },
  'covered-call': { legs: [{ type: 'call', side: -1, K: 105, T: 0.25, qty: 1 }], stock: 1 },
  'protective-put': { legs: [{ type: 'put', side: +1, K: 95, T: 0.25, qty: 1 }], stock: 1 },
  'collar': { legs: [{ type: 'put', side: +1, K: 95, T: 0.25, qty: 1 }, { type: 'call', side: -1, K: 105, T: 0.25, qty: 1 }], stock: 1 },
  'long-call-spread': { legs: [{ type: 'call', side: +1, K: 95, T: 0.25, qty: 1 }, { type: 'call', side: -1, K: 105, T: 0.25, qty: 1 }] },
  'short-call-spread': { legs: [{ type: 'call', side: -1, K: 95, T: 0.25, qty: 1 }, { type: 'call', side: +1, K: 105, T: 0.25, qty: 1 }] },
  'long-put-spread': { legs: [{ type: 'put', side: -1, K: 95, T: 0.25, qty: 1 }, { type: 'put', side: +1, K: 105, T: 0.25, qty: 1 }] },
  'short-put-spread': { legs: [{ type: 'put', side: +1, K: 95, T: 0.25, qty: 1 }, { type: 'put', side: -1, K: 105, T: 0.25, qty: 1 }] },
  'call-ratio-spread': { legs: [{ type: 'call', side: +1, K: 95, T: 0.25, qty: 1 }, { type: 'call', side: -1, K: 105, T: 0.25, qty: 2 }] },
  'call-backspread': { legs: [{ type: 'call', side: -1, K: 95, T: 0.25, qty: 1 }, { type: 'call', side: +1, K: 105, T: 0.25, qty: 2 }] },
  'put-ratio-spread': { legs: [{ type: 'put', side: -1, K: 95, T: 0.25, qty: 2 }, { type: 'put', side: +1, K: 105, T: 0.25, qty: 1 }] },
  'put-backspread': { legs: [{ type: 'put', side: +1, K: 95, T: 0.25, qty: 2 }, { type: 'put', side: -1, K: 105, T: 0.25, qty: 1 }] },
  'long-straddle': { legs: [{ type: 'call', side: +1, K: 100, T: 0.25, qty: 1 }, { type: 'put', side: +1, K: 100, T: 0.25, qty: 1 }] },
  'short-straddle': { legs: [{ type: 'call', side: -1, K: 100, T: 0.25, qty: 1 }, { type: 'put', side: -1, K: 100, T: 0.25, qty: 1 }] },
  'long-strangle': { legs: [{ type: 'put', side: +1, K: 95, T: 0.25, qty: 1 }, { type: 'call', side: +1, K: 105, T: 0.25, qty: 1 }] },
  'short-strangle': { legs: [{ type: 'put', side: -1, K: 95, T: 0.25, qty: 1 }, { type: 'call', side: -1, K: 105, T: 0.25, qty: 1 }] },
  'long-guts': { legs: [{ type: 'call', side: +1, K: 95, T: 0.25, qty: 1 }, { type: 'put', side: +1, K: 105, T: 0.25, qty: 1 }] },
  'short-guts': { legs: [{ type: 'call', side: -1, K: 95, T: 0.25, qty: 1 }, { type: 'put', side: -1, K: 105, T: 0.25, qty: 1 }] },
  'long-call-butterfly': { legs: [{ type: 'call', side: +1, K: 95, T: 0.25, qty: 1 }, { type: 'call', side: -1, K: 100, T: 0.25, qty: 2 }, { type: 'call', side: +1, K: 105, T: 0.25, qty: 1 }] },
  'short-call-butterfly': { legs: [{ type: 'call', side: -1, K: 95, T: 0.25, qty: 1 }, { type: 'call', side: +1, K: 100, T: 0.25, qty: 2 }, { type: 'call', side: -1, K: 105, T: 0.25, qty: 1 }] },
  'long-put-butterfly': { legs: [{ type: 'put', side: +1, K: 95, T: 0.25, qty: 1 }, { type: 'put', side: -1, K: 100, T: 0.25, qty: 2 }, { type: 'put', side: +1, K: 105, T: 0.25, qty: 1 }] },
  'short-put-butterfly': { legs: [{ type: 'put', side: -1, K: 95, T: 0.25, qty: 1 }, { type: 'put', side: +1, K: 100, T: 0.25, qty: 2 }, { type: 'put', side: -1, K: 105, T: 0.25, qty: 1 }] },
  'long-iron-butterfly': { legs: [{ type: 'put', side: -1, K: 95, T: 0.25, qty: 1 }, { type: 'put', side: +1, K: 100, T: 0.25, qty: 1 }, { type: 'call', side: +1, K: 100, T: 0.25, qty: 1 }, { type: 'call', side: -1, K: 105, T: 0.25, qty: 1 }] },
  'short-iron-butterfly': { legs: [{ type: 'put', side: +1, K: 95, T: 0.25, qty: 1 }, { type: 'put', side: -1, K: 100, T: 0.25, qty: 1 }, { type: 'call', side: -1, K: 100, T: 0.25, qty: 1 }, { type: 'call', side: +1, K: 105, T: 0.25, qty: 1 }] },
  'long-iron-condor': { legs: [{ type: 'put', side: -1, K: 90, T: 0.25, qty: 1 }, { type: 'put', side: +1, K: 95, T: 0.25, qty: 1 }, { type: 'call', side: +1, K: 105, T: 0.25, qty: 1 }, { type: 'call', side: -1, K: 110, T: 0.25, qty: 1 }] },
  'short-iron-condor': { legs: [{ type: 'put', side: +1, K: 90, T: 0.25, qty: 1 }, { type: 'put', side: -1, K: 95, T: 0.25, qty: 1 }, { type: 'call', side: -1, K: 105, T: 0.25, qty: 1 }, { type: 'call', side: +1, K: 110, T: 0.25, qty: 1 }] },
  'long-synthetic': { legs: [{ type: 'call', side: +1, K: 100, T: 0.25, qty: 1 }, { type: 'put', side: -1, K: 100, T: 0.25, qty: 1 }] },
  'short-synthetic': { legs: [{ type: 'call', side: -1, K: 100, T: 0.25, qty: 1 }, { type: 'put', side: +1, K: 100, T: 0.25, qty: 1 }] },
  'risk-reversal': { legs: [{ type: 'put', side: -1, K: 95, T: 0.25, qty: 1 }, { type: 'call', side: +1, K: 105, T: 0.25, qty: 1 }] },
  'seagull': { legs: [{ type: 'put', side: -1, K: 90, T: 0.25, qty: 1 }, { type: 'call', side: +1, K: 100, T: 0.25, qty: 1 }, { type: 'call', side: -1, K: 110, T: 0.25, qty: 1 }] },
  'put-spread-collar': { legs: [{ type: 'put', side: -1, K: 85, T: 0.25, qty: 1 }, { type: 'put', side: +1, K: 95, T: 0.25, qty: 1 }, { type: 'call', side: -1, K: 105, T: 0.25, qty: 1 }], stock: 1 },
  'long-call-calendar': { legs: [{ type: 'call', side: -1, K: 100, T: 0.25, qty: 1 }, { type: 'call', side: +1, K: 100, T: 0.5, qty: 1 }] },
  'short-call-calendar': { legs: [{ type: 'call', side: +1, K: 100, T: 0.25, qty: 1 }, { type: 'call', side: -1, K: 100, T: 0.5, qty: 1 }] },
  'long-put-calendar': { legs: [{ type: 'put', side: -1, K: 100, T: 0.25, qty: 1 }, { type: 'put', side: +1, K: 100, T: 0.5, qty: 1 }] },
  'short-put-calendar': { legs: [{ type: 'put', side: +1, K: 100, T: 0.25, qty: 1 }, { type: 'put', side: -1, K: 100, T: 0.5, qty: 1 }] },
  'double-calendar': { legs: [{ type: 'put', side: -1, K: 95, T: 0.25, qty: 1 }, { type: 'put', side: +1, K: 95, T: 0.5, qty: 1 }, { type: 'call', side: -1, K: 105, T: 0.25, qty: 1 }, { type: 'call', side: +1, K: 105, T: 0.5, qty: 1 }] },
  'diagonal': { legs: [{ type: 'call', side: -1, K: 105, T: 0.25, qty: 1 }, { type: 'call', side: +1, K: 100, T: 0.5, qty: 1 }] },
  'long-digital-call': { legs: [{ type: 'call', side: +1, K: 100, T: 0.25, qty: 1, style: 'digital', Q: 10 }] },
  'short-digital-call': { legs: [{ type: 'call', side: -1, K: 100, T: 0.25, qty: 1, style: 'digital', Q: 10 }] },
  'long-digital-put': { legs: [{ type: 'put', side: +1, K: 100, T: 0.25, qty: 1, style: 'digital', Q: 10 }] },
  'short-digital-put': { legs: [{ type: 'put', side: -1, K: 100, T: 0.25, qty: 1, style: 'digital', Q: 10 }] },
  'long-down-and-out-call': { legs: [{ type: 'call', side: +1, K: 100, T: 0.25, qty: 1, style: 'barrier', dir: 'down', knock: 'out', H: 90 }] },
  'short-down-and-out-call': { legs: [{ type: 'call', side: -1, K: 100, T: 0.25, qty: 1, style: 'barrier', dir: 'down', knock: 'out', H: 90 }] },
  'long-up-and-out-put': { legs: [{ type: 'put', side: +1, K: 100, T: 0.25, qty: 1, style: 'barrier', dir: 'up', knock: 'out', H: 110 }] },
  'short-up-and-out-put': { legs: [{ type: 'put', side: -1, K: 100, T: 0.25, qty: 1, style: 'barrier', dir: 'up', knock: 'out', H: 110 }] },
  'down-and-in-call': { legs: [{ type: 'call', side: +1, K: 100, T: 0.25, qty: 1, style: 'barrier', dir: 'down', knock: 'in', H: 90 }] },
  'up-and-out-call': { legs: [{ type: 'call', side: +1, K: 100, T: 0.25, qty: 1, style: 'barrier', dir: 'up', knock: 'out', H: 110 }] },
  'long-up-and-in-call': { legs: [{ type: 'call', side: +1, K: 100, T: 0.25, qty: 1, style: 'barrier', dir: 'up', knock: 'in', H: 110 }] },
  'short-up-and-in-call': { legs: [{ type: 'call', side: -1, K: 100, T: 0.25, qty: 1, style: 'barrier', dir: 'up', knock: 'in', H: 110 }] },
  'down-and-out-put': { legs: [{ type: 'put', side: +1, K: 100, T: 0.25, qty: 1, style: 'barrier', dir: 'down', knock: 'out', H: 90 }] },
  'long-down-and-in-put': { legs: [{ type: 'put', side: +1, K: 100, T: 0.25, qty: 1, style: 'barrier', dir: 'down', knock: 'in', H: 90 }] },
  'short-down-and-in-put': { legs: [{ type: 'put', side: -1, K: 100, T: 0.25, qty: 1, style: 'barrier', dir: 'down', knock: 'in', H: 90 }] },
  'up-and-in-put': { legs: [{ type: 'put', side: +1, K: 100, T: 0.25, qty: 1, style: 'barrier', dir: 'up', knock: 'in', H: 110 }] },
  'long-asian-call': { legs: [{ type: 'call', side: +1, K: 100, T: 0.25, qty: 1, style: 'asian' }] },
  'short-asian-call': { legs: [{ type: 'call', side: -1, K: 100, T: 0.25, qty: 1, style: 'asian' }] },
  'long-asian-put': { legs: [{ type: 'put', side: +1, K: 100, T: 0.25, qty: 1, style: 'asian' }] },
  'short-asian-put': { legs: [{ type: 'put', side: -1, K: 100, T: 0.25, qty: 1, style: 'asian' }] },
  'reverse-convertible': { legs: [{ type: 'bond', side: +1, face: 109, T: 1, qty: 1 }, { type: 'put', side: -1, K: 100, T: 1, qty: 1, notional: 100 }], notional: 100, coupon: 9, chips: NOTE_CHIPS },
  'barrier-reverse-convertible': { legs: [{ type: 'bond', side: +1, face: 105, T: 1, qty: 1 }, { type: 'put', side: -1, K: 100, T: 1, qty: 1, notional: 100, style: 'barrier', dir: 'down', knock: 'in', H: 70 }], notional: 100, coupon: 5, chips: NOTE_CHIPS },
  'athena-autocall': { legs: [], autocall: ATHENA, notional: 100, greeks: FIRST_ORDER, chips: [] },
  'phoenix-autocall': { legs: [], autocall: PHOENIX, notional: 100, greeks: FIRST_ORDER, chips: [] },
};

const VANILLA_GROUPS = [
  ['Single options', [
    ['Long Call', 'bullish', 'long vol'], ['Short Call', 'bearish', 'short vol'],
    ['Long Put', 'bearish', 'long vol'], ['Short Put', 'bullish', 'short vol']]],
  ['Options with stock', [
    ['Covered Call', 'bullish', 'short vol'], ['Protective Put', 'bullish', 'long vol'], ['Collar', 'bullish'],
    ['Put Spread Collar', 'bullish']]],
  ['Vertical spreads', [
    ['Long Call Spread', 'bullish'], ['Short Call Spread', 'bearish'],
    ['Long Put Spread', 'bearish'], ['Short Put Spread', 'bullish']]],
  ['Ratio spreads and backspreads', [
    ['Call Ratio Spread', 'neutral', 'short vol'], ['Call Backspread', 'bullish', 'long vol'],
    ['Put Ratio Spread', 'neutral', 'short vol'], ['Put Backspread', 'bearish', 'long vol']]],
  ['Straddles and strangles', [
    ['Long Straddle', 'neutral', 'long vol'], ['Short Straddle', 'neutral', 'short vol'],
    ['Long Strangle', 'neutral', 'long vol'], ['Short Strangle', 'neutral', 'short vol'],
    ['Long Guts', 'neutral', 'long vol'], ['Short Guts', 'neutral', 'short vol']]],
  ['Butterflies and condors', [
    ['Long Call Butterfly', 'neutral', 'short vol'], ['Short Call Butterfly', 'neutral', 'long vol'],
    ['Long Put Butterfly', 'neutral', 'short vol'], ['Short Put Butterfly', 'neutral', 'long vol'],
    ['Long Iron Butterfly', 'neutral', 'long vol'], ['Short Iron Butterfly', 'neutral', 'short vol'],
    ['Long Iron Condor', 'neutral', 'long vol'], ['Short Iron Condor', 'neutral', 'short vol']]],
  ['Calendars and diagonals', [
    ['Long Call Calendar', 'neutral', 'long vol'], ['Short Call Calendar', 'neutral', 'short vol'],
    ['Long Put Calendar', 'neutral', 'long vol'], ['Short Put Calendar', 'neutral', 'short vol'],
    ['Double Calendar', 'neutral', 'long vol'], ['Diagonal', 'neutral']]],
  ['Synthetics and skew', [
    ['Long Synthetic', 'bullish'], ['Short Synthetic', 'bearish'], ['Risk Reversal', 'bullish'],
    ['Seagull', 'bullish']]],
];

// Exotics: direction authored (calls and notes bullish, puts bearish), vol computed.
// A group is [name, entries, note?]; an entry is [name, dir, vol, options], options.rare
// marking a page that rarely trades on its own.
const EXOTIC_GROUPS = [
  ['Digitals', [
    ['Long Digital Call', 'bullish'], ['Short Digital Call', 'bearish'],
    ['Long Digital Put', 'bearish'], ['Short Digital Put', 'bullish']]],
  ['Averages', [
    ['Long Asian Call', 'bullish'], ['Short Asian Call', 'bearish'],
    ['Long Asian Put', 'bearish'], ['Short Asian Put', 'bullish']]],
  ['Barriers', [
    ['Long Up-and-In Call', 'bullish'], ['Short Up-and-In Call', 'bearish'],
    ['Long Down-and-Out Call', 'bullish'], ['Short Down-and-Out Call', 'bearish'],
    ['Long Down-and-In Put', 'bearish'], ['Short Down-and-In Put', 'bullish'],
    ['Long Up-and-Out Put', 'bearish'], ['Short Up-and-Out Put', 'bullish']],
  'The four most traded barriers, and the ones asked in interviews.'],
  ['Other barriers', [
    ['Up-and-Out Call', 'bullish'], ['Down-and-Out Put', 'bearish'],
    ['Down-and-In Call', 'bullish', null, { rare: true }], ['Up-and-In Put', 'bearish', null, { rare: true }]],
  'Traded less, in order of how often they trade. The last two rarely trade on their own.'],
  ['Structured notes', [
    ['Reverse Convertible', 'bullish'], ['Barrier Reverse Convertible', 'bullish'],
    ['Athena Autocall', 'bullish'], ['Phoenix Autocall', 'bullish']]],
];

// A barrier is regular when the payoff is zero at the barrier (call: H <= K; put: H >= K),
// reverse when it is positive there.
export const barrierRegime = (L) => ((L.type === 'call' ? L.H <= L.K : L.H >= L.K) ? 'regular' : 'reverse');

// Sign of the vega at the reference point, as a vol tag (an autocall's by Monte Carlo).
const volTag = (strategy) => {
  const v = strategy.autocall
    ? autocallGreeksAt(strategy.autocall, { S: REF_SPOT, sigma: 0.2, r: 0.04 }).vega.value
    : strategyGreeks(strategy, REF_SPOT, 0.2, 0.04).vega;
  return v > 0 ? 'long vol' : v < 0 ? 'short vol' : null;
};

const slugify = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

// Extra tags: a barrier option's regime, a note's 'capital at risk', then 'rarely traded'.
const entries = (section, groups) => groups.flatMap(([group, items]) =>
  items.map(([name, dir, vol = null, { rare = false } = {}]) => {
    const slug = slugify(name);
    const strategy = slug in LIVE ? { name, ...LIVE[slug] } : null;
    const e = { section, group, name, slug, dir, vol, extra: [], rare, live: !!strategy, strategy };
    if (section === 'exotics') {
      // Computed once, on first use (the catalogue and the page header).
      let memo;
      Object.defineProperty(e, 'vol', { enumerable: true, get: () => (memo === undefined ? (memo = strategy ? volTag(strategy) : null) : memo) });
      const b = strategy && barrierLeg(strategy);
      const note = group === 'Structured notes' || strategy?.notional != null;
      if (b && !note) e.extra.push(barrierRegime(b));
      if (note) e.extra.push('capital at risk');
    }
    if (rare) e.extra.push('rarely traded');
    return e;
  }),
);

// Group notes, by section and group (the catalogue shows each under its heading).
const GROUP_NOTES = Object.fromEntries(EXOTIC_GROUPS.filter((g) => g[2]).map(([group, , note]) => [group, note]));

export const CATALOGUE = [...entries('vanillas', VANILLA_GROUPS), ...entries('exotics', EXOTIC_GROUPS)];

// Pairs whose names are not "Long X" / "Short X". First member: green label, second: red.
const NAMED_PAIRS = [
  ['Call Ratio', ['call-ratio-spread', 'Ratio spread'], ['call-backspread', 'Backspread']],
  ['Put Ratio', ['put-ratio-spread', 'Ratio spread'], ['put-backspread', 'Backspread']],
];

// A section's catalogue as cards: one card per structure, one button per page.
// Returns [{ group, note, cards: [{ name, rare, buttons: [{ label, side, entry }] }] }], side
// in 'long' | 'short' | 'open'. Per group, in CATALOGUE order, an entry not yet placed opens:
// its NAMED_PAIRS card; else, with its mirror "Long X" / "Short X" in the group, a card X
// with Long then Short; else a card of its own with one Open button. A card sits at the
// position of its first member; it is rare when one of its pages is.
export const vanillaCards = () => sectionCards('vanillas');
export function sectionCards(section) {
  const pages = CATALOGUE.filter((e) => e.section === section);
  return [...new Set(pages.map((e) => e.group))].map((group) => {
    const entries = pages.filter((e) => e.group === group);
    const placed = new Set();
    const cards = [];
    const card = (name, buttons) => {
      for (const b of buttons) placed.add(b.entry.slug);
      cards.push({ name, rare: buttons.some((b) => b.entry.rare), buttons });
    };
    for (const e of entries) {
      if (placed.has(e.slug)) continue;
      const row = NAMED_PAIRS.find(([, ...members]) => members.some(([slug]) => slug === e.slug));
      if (row) {
        const [name, ...members] = row;
        card(name, members
          .map(([slug, label], i) => ({ label, side: i === 0 ? 'long' : 'short', entry: entries.find((x) => x.slug === slug) }))
          .filter((b) => b.entry));
        continue;
      }
      const m = e.name.match(/^(Long|Short) (.+)$/);
      const mirror = m && entries.find((x) => x.name === `${m[1] === 'Long' ? 'Short' : 'Long'} ${m[2]}`);
      if (mirror) {
        const [long, short] = m[1] === 'Long' ? [e, mirror] : [mirror, e];
        card(m[2], [{ label: 'Long', side: 'long', entry: long }, { label: 'Short', side: 'short', entry: short }]);
        continue;
      }
      card(e.name, [{ label: 'Open', side: 'open', entry: e }]);
    }
    return { group, note: GROUP_NOTES[group] || null, cards };
  });
}
