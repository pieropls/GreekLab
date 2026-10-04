// Black-Scholes math for a European option on a non-dividend-paying stock.
// Pure functions, no DOM. Raw units throughout: per unit of spot, per unit of
// sigma, per year, per unit of r. Use toDesk() for quoting units.

import { GREEKS } from './greeks.js';

const SQRT_2PI = Math.sqrt(2 * Math.PI);

export function normPdf(x) {
  return Math.exp(-0.5 * x * x) / SQRT_2PI;
}

// Hart's algorithm, as given in G. West, "Better approximations to cumulative
// normal functions" (2005). Absolute error below 1e-15 on the real line.
export function normCdf(x) {
  const a = Math.abs(x);
  let c;
  if (a > 37) {
    c = 0;
  } else {
    const e = Math.exp(-0.5 * a * a);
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

export function d1d2(S, K, tau, sigma, r) {
  const sst = sigma * Math.sqrt(tau);
  const d1 = (Math.log(S / K) + (r + 0.5 * sigma * sigma) * tau) / sst;
  return { d1, d2: d1 - sst };
}

function intrinsic(type, S, K) {
  return type === 'call' ? Math.max(S - K, 0) : Math.max(K - S, 0);
}

export function price(type, S, K, tau, sigma, r) {
  if (!(tau > 0)) return intrinsic(type, S, K);
  const { d1, d2 } = d1d2(S, K, tau, sigma, r);
  const df = Math.exp(-r * tau);
  return type === 'call'
    ? S * normCdf(d1) - K * df * normCdf(d2)
    : K * df * normCdf(-d2) - S * normCdf(-d1);
}

export function greeks(type, S, K, tau, sigma, r) {
  if (!(tau > 0)) {
    // Limits at expiry: delta is a step (1/2 exactly at the strike), the rest vanish.
    const callDelta = S > K ? 1 : S < K ? 0 : 0.5;
    return {
      delta: type === 'call' ? callDelta : callDelta - 1,
      gamma: 0, vega: 0, theta: 0, rho: 0, vanna: 0, volga: 0, charm: 0, veta: 0, speed: 0,
    };
  }
  const sqt = Math.sqrt(tau);
  const { d1, d2 } = d1d2(S, K, tau, sigma, r);
  const pdf1 = normPdf(d1);
  const Kdf = K * Math.exp(-r * tau);
  const call = type === 'call';

  const gamma = pdf1 / (S * sigma * sqt);
  const vega = S * sqt * pdf1;
  const decay = -(S * sigma * pdf1) / (2 * sqt);
  const vanna = -(pdf1 * d2) / sigma;
  const volga = (vega * d1 * d2) / sigma;
  // Put delta = call delta - 1, so charm is the same for both.
  const charm = -pdf1 * (2 * r * tau - d2 * sigma * sqt) / (2 * tau * sigma * sqt);
  // Vega and gamma are the same for calls and puts, so are veta and speed.
  const veta = S * pdf1 * ((r * d1) / sigma - (1 + d1 * d2) / (2 * sqt));
  const speed = -(gamma / S) * (1 + d1 / (sigma * sqt));

  return {
    delta: call ? normCdf(d1) : normCdf(d1) - 1,
    gamma,
    vega,
    theta: call ? decay - r * Kdf * normCdf(d2) : decay + r * Kdf * normCdf(-d2),
    rho: call ? K * tau * Math.exp(-r * tau) * normCdf(d2) : -K * tau * Math.exp(-r * tau) * normCdf(-d2),
    vanna,
    volga,
    charm,
    veta,
    speed,
  };
}

// Desk units, scales from GREEKS: vega per vol point, theta per calendar day,
// rho per 1% rate, vanna as change in delta per vol point, volga as change in vega
// (per vol point) per vol point, charm as change in delta per day, veta as change
// in vega (per vol point) per day, speed per 1 of spot.
export function toDesk(g) {
  const out = { ...g };
  for (const { key, deskScale } of GREEKS) if (key in g) out[key] = g[key] * deskScale;
  return out;
}
