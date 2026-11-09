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

// ---------------------------------------------------------------------------
// Light exotics (closed forms of the Light exotics pages). Same conventions as greeks():
// theta per year of calendar time, vega per unit of sigma, rho per unit of r.
const ZERO = { delta: 0, gamma: 0, vega: 0, theta: 0, rho: 0, vanna: 0, volga: 0, charm: 0, veta: 0, speed: 0 };

// Cash-or-nothing digital paying Q: call Q e^{-r tau} N(d2), put Q e^{-r tau} N(-d2).
export function digitalPrice(type, S, K, tau, sigma, r, Q) {
  if (!(tau > 0)) return (type === 'call' ? S > K : S < K) ? Q : 0;
  const { d2 } = d1d2(S, K, tau, sigma, r);
  return Q * Math.exp(-r * tau) * normCdf(type === 'call' ? d2 : -d2);
}

// The put is a bond paying Q minus the call: every Greek is minus the call's, except
// theta and rho, which add the bond's (r Q e^{-r tau} and -tau Q e^{-r tau}).
export function digitalGreeks(type, S, K, tau, sigma, r, Q) {
  if (!(tau > 0)) return { ...ZERO };
  const sqt = Math.sqrt(tau);
  const sst = sigma * sqt;
  const { d1, d2 } = d1d2(S, K, tau, sigma, r);
  const D = Q * Math.exp(-r * tau);
  const n2 = normPdf(d2);
  const dd2dt = -(2 * r * tau - d1 * sst) / (2 * tau * sst); // ∂d2/∂t
  const call = {
    delta: (D * n2) / (S * sst),
    gamma: -(D * n2 * d1) / (S * S * sigma * sigma * tau),
    vega: -(D * n2 * d1) / sigma,
    theta: r * D * normCdf(d2) + D * n2 * dd2dt,
    rho: -tau * D * normCdf(d2) + (D * n2 * sqt) / sigma,
    vanna: (D * n2 * (d1 * d2 - 1)) / (S * sigma * sigma * sqt),
    volga: (D * n2 * (d1 + d2 - d1 * d1 * d2)) / (sigma * sigma),
    charm: ((D * n2) / (S * sst)) * (r + 1 / (2 * tau) - d2 * dd2dt),
    veta: ((D * n2) / sigma) * ((2 * r * tau - d2 * sst) / (2 * tau * sst) - d1 * (r - d2 * dd2dt)),
    speed: ((D * n2) / (S * S * S * sigma * sigma * tau)) * (2 * d1 + (d1 * d2 - 1) / sst),
  };
  if (type === 'call') return call;
  const put = Object.fromEntries(Object.entries(call).map(([k, v]) => [k, -v]));
  put.theta += r * D;
  put.rho -= tau * D;
  return put;
}

// Knock-out barrier, by reflection: down-and-out call (H < K), up-and-out put (H > K).
// V = X(S) - (H/S)^alpha X(H^2/S), alpha = 2r/sigma^2 - 1, on the live side; 0 once knocked out.
const knockedOut = (type, S, H) => (type === 'call' ? S <= H : S >= H);

export function barrierPrice(type, S, K, H, tau, sigma, r) {
  if (knockedOut(type, S, H)) return 0;
  if (!(tau > 0)) return intrinsic(type, S, K);
  const alpha = (2 * r) / (sigma * sigma) - 1;
  return price(type, S, K, tau, sigma, r) - (H / S) ** alpha * price(type, (H * H) / S, K, tau, sigma, r);
}

export function barrierGreeks(type, S, K, H, tau, sigma, r) {
  if (knockedOut(type, S, H) || !(tau > 0)) return knockedOut(type, S, H) ? { ...ZERO } : greeks(type, S, K, tau, sigma, r);
  const a = (2 * r) / (sigma * sigma) - 1;
  const a1 = (-4 * r) / sigma ** 3; // ∂alpha/∂sigma
  const a2 = (12 * r) / sigma ** 4; // ∂²alpha/∂sigma²
  const Ss = (H * H) / S; // S*
  const lam = (H / S) ** a;
  const L = Math.log(H / S);
  const C = price(type, Ss, K, tau, sigma, r); // X* = Greek X of the vanilla at S*
  const g = greeks(type, Ss, K, tau, sigma, r);
  const R = {
    delta: -(lam / S) * (a * C + Ss * g.delta),
    gamma: (lam / (S * S)) * (a * (a + 1) * C + 2 * (a + 1) * Ss * g.delta + Ss * Ss * g.gamma),
    vega: lam * (a1 * L * C + g.vega),
    theta: lam * g.theta,
    rho: lam * ((2 / (sigma * sigma)) * L * C + g.rho),
    vanna: -(lam / S) * (a1 * L * (a * C + Ss * g.delta) + a1 * C + a * g.vega + Ss * g.vanna),
    volga: lam * (a1 * a1 * L * L * C + 2 * a1 * L * g.vega + a2 * L * C + g.volga),
    charm: -(lam / S) * (a * g.theta + Ss * g.charm),
    veta: lam * (a1 * L * g.theta + g.veta),
    speed: -(lam / S ** 3) * (a * (a + 1) * (a + 2) * C + 3 * (a + 1) * (a + 2) * Ss * g.delta + 3 * (a + 2) * Ss * Ss * g.gamma + Ss ** 3 * g.speed),
  };
  const v = greeks(type, S, K, tau, sigma, r);
  return Object.fromEntries(Object.keys(R).map((k) => [k, v[k] - R[k]]));
}

// Geometric-average Asian call, continuous monitoring over the remaining life tau:
// V = e^{-r tau}[F N(d1) - K N(d2)], F = S e^{(r - sigma^2/6) tau / 2}, s = sigma sqrt(tau/3).
function asianTerms(S, K, tau, sigma, r) {
  const F = S * Math.exp(0.5 * (r - (sigma * sigma) / 6) * tau);
  const s = sigma * Math.sqrt(tau / 3);
  const d1 = (Math.log(F / K) + 0.5 * s * s) / s;
  return { F, s, d1, d2: d1 - s, df: Math.exp(-r * tau) };
}

export function asianPrice(S, K, tau, sigma, r) {
  if (!(tau > 0)) return Math.max(S - K, 0);
  const { F, d1, d2, df } = asianTerms(S, K, tau, sigma, r);
  return df * (F * normCdf(d1) - K * normCdf(d2));
}

export function asianGreeks(S, K, tau, sigma, r) {
  if (!(tau > 0)) return { ...ZERO, delta: S > K ? 1 : S < K ? 0 : 0.5 };
  const { F, s, d1, d2, df } = asianTerms(S, K, tau, sigma, r);
  const G = F / S;
  const m = 0.5 * (d1 + d2);
  const kappa = (r / 2 + (sigma * sigma) / 12) / s - d1 / (2 * tau); // ∂d1/∂tau
  const N1 = normCdf(d1);
  const n1 = normPdf(d1);
  const st6 = (sigma * tau) / 6;
  const q = Math.sqrt(tau / 3);
  const V = df * (F * N1 - K * normCdf(d2));
  const vega = df * F * (n1 * q - st6 * N1);
  return {
    delta: df * G * N1,
    gamma: (df * G * n1) / (S * s),
    vega,
    theta: r * V - df * F * (0.5 * (r - (sigma * sigma) / 6) * N1 + (n1 * s) / (2 * tau)),
    rho: tau * df * (K * normCdf(d2) - 0.5 * F * N1),
    vanna: -df * G * (st6 * N1 + (m * n1) / sigma),
    volga: df * F * (st6 * st6 * N1 - st6 * q * n1 + q * ((d1 * m) / sigma) * n1 - (tau / 6) * N1 + (tau / 6) * m * n1),
    charm: df * G * (0.5 * (r + (sigma * sigma) / 6) * N1 - n1 * kappa),
    veta: 0.5 * (r + (sigma * sigma) / 6) * vega - df * F * (n1 / (2 * Math.sqrt(3 * tau)) - (sigma / 6) * N1 - (d1 * q + st6) * n1 * kappa),
    speed: -((df * G * n1) / (S * S * s)) * (1 + d1 / s),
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
