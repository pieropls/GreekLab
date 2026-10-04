// A strategy is {name, legs: [{type, side, K, T, qty}], stock?}.
// side is +1 (long) or -1 (short); T is maturity in years from inception.
// t is the time elapsed since inception, so each leg has tau = max(T - t, 0).
// Greeks are additive across legs; a stock leg has delta = qty and nothing else.

import { price, greeks } from './bs.js';

const GREEKS = ['delta', 'gamma', 'vega', 'theta', 'rho', 'vanna', 'volga', 'charm'];

export function strategyPrice(strategy, S, sigma, r, t = 0) {
  let v = (strategy.stock || 0) * S;
  for (const L of strategy.legs) {
    v += L.side * L.qty * price(L.type, S, L.K, Math.max(L.T - t, 0), sigma, r);
  }
  return v;
}

export function strategyGreeks(strategy, S, sigma, r, t = 0) {
  const out = Object.fromEntries(GREEKS.map((k) => [k, 0]));
  out.delta = strategy.stock || 0;
  for (const L of strategy.legs) {
    const g = greeks(L.type, S, L.K, Math.max(L.T - t, 0), sigma, r);
    for (const k of GREEKS) out[k] += L.side * L.qty * g[k];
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

// Catalogue entries with legs defined (sparklines). Phase 1: Long Call only.
export const STRATEGIES = { 'Long Call': LONG_CALL };
