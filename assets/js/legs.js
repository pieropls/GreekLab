// A strategy is {name, legs: [{type, side, K, T, qty}], stock?}.
// side is +1 (long) or -1 (short); T is maturity in years from inception.
// t is the time elapsed since inception, so each leg has tau = max(T - t, 0).
// Greeks are additive across legs; a stock leg has delta = qty and nothing else.

import { price, greeks } from './bs.js';
import { GREEK_KEYS } from './greeks.js';

export function strategyPrice(strategy, S, sigma, r, t = 0) {
  let v = (strategy.stock || 0) * S;
  for (const L of strategy.legs) {
    v += L.side * L.qty * price(L.type, S, L.K, Math.max(L.T - t, 0), sigma, r);
  }
  return v;
}

export function strategyGreeks(strategy, S, sigma, r, t = 0) {
  const out = Object.fromEntries(GREEK_KEYS.map((k) => [k, 0]));
  out.delta = strategy.stock || 0;
  for (const L of strategy.legs) {
    const g = greeks(L.type, S, L.K, Math.max(L.T - t, 0), sigma, r);
    for (const k of GREEK_KEYS) out[k] += L.side * L.qty * g[k];
  }
  return out;
}

export function payoffAtExpiry(strategy, ST) {
  let v = (strategy.stock || 0) * ST;
  for (const L of strategy.legs) {
    const x = L.type === 'call' ? Math.max(ST - L.K, 0) : Math.max(L.K - ST, 0);
    v += L.side * L.qty * x;
  }
  return v;
}

// P&L at expiry is piecewise linear in S_T, with kinks at the strikes. Breakevens,
// max loss and max gain follow exactly from its values at 0 and at each strike and
// from its slope beyond the last strike. premium = net amount paid at inception.
function expiryShape(strategy) {
  const kinks = [...new Set(strategy.legs.map((L) => L.K))].sort((a, b) => a - b);
  // Slope for S_T above every strike: calls contribute side * qty, stock its quantity.
  const slope = (strategy.stock || 0) + strategy.legs.reduce((s, L) => s + (L.type === 'call' ? L.side * L.qty : 0), 0);
  return { points: [0, ...kinks], slope };
}

export function breakevens(strategy, premium) {
  const { points, slope } = expiryShape(strategy);
  const f = (S) => payoffAtExpiry(strategy, S) - premium;
  const out = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const fa = f(a);
    if (fa === 0 && a > 0) out.push(a);
    if (i + 1 < points.length) {
      const b = points[i + 1];
      const fb = f(b);
      if (fa * fb < 0) out.push(a + ((b - a) * fa) / (fa - fb));
    } else if (slope !== 0 && fa * slope < 0) {
      out.push(a - fa / slope); // root beyond the last strike
    }
  }
  return out;
}

// Largest possible loss (positive number), or Infinity when the loss is unbounded.
export function maxLoss(strategy, premium) {
  const { points, slope } = expiryShape(strategy);
  if (slope < 0) return Infinity;
  return -Math.min(...points.map((S) => payoffAtExpiry(strategy, S) - premium));
}

// Largest possible gain, or Infinity when the gain is unbounded.
export function maxGain(strategy, premium) {
  const { points, slope } = expiryShape(strategy);
  if (slope > 0) return Infinity;
  return Math.max(...points.map((S) => payoffAtExpiry(strategy, S) - premium));
}

// Same structure, legs re-struck and re-dated by a common scale (used by the
// parameter panel: strikes relative to K = 100, maturities relative to T).
export function withParams(strategy, K, T) {
  const K0 = strategy.legs[0].K;
  const T0 = strategy.legs[0].T;
  return {
    ...strategy,
    legs: strategy.legs.map((L) => ({ ...L, K: (L.K * K) / K0, T: (L.T * T) / T0 })),
  };
}

export const LONG_CALL = { name: 'Long Call', legs: [{ type: 'call', side: +1, K: 100, T: 0.25, qty: 1 }] };

// The Explore catalogue: [{group, name, slug, dir, vol, live, legs}]. Groups pair
// each long position with its short counterpart. dir: bullish | bearish | neutral;
// vol: 'long vol' | 'short vol' | null. Legs are defined for live pages only.
const LIVE = { 'long-call': LONG_CALL.legs };

const GROUPS = [
  ['Single options', [
    ['Long Call', 'bullish', 'long vol'], ['Short Call', 'bearish', 'short vol'],
    ['Long Put', 'bearish', 'long vol'], ['Short Put', 'bullish', 'short vol']]],
  ['Options with stock', [
    ['Covered Call', 'bullish', 'short vol'], ['Protective Put', 'bullish', 'long vol'], ['Collar', 'bullish']]],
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
    ['Seagull', 'bullish'], ['Put Spread Collar', 'bullish']]],
  ['Light exotics', [
    ['Digital Call', 'bullish'], ['Digital Put', 'bearish'], ['Barrier Call', 'bullish'],
    ['Barrier Put', 'bearish'], ['Asian Call', 'bullish']]],
];

const slugify = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

export const CATALOGUE = GROUPS.flatMap(([group, items]) =>
  items.map(([name, dir, vol = null]) => {
    const slug = slugify(name);
    return { group, name, slug, dir, vol, live: slug in LIVE, legs: LIVE[slug] || null };
  }),
);
