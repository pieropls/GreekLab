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
    // Put delta as -N(-d1), not N(d1) - 1: exact in the tail (the barrier reflection
    // multiplies it by (H/S)^alpha, which can be huge).
    delta: call ? normCdf(d1) : -normCdf(-d1),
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
// Exotics (closed forms of the exotic pages). Same conventions as greeks():
// theta per year of calendar time, vega per unit of sigma, rho per unit of r.
const ZERO = { delta: 0, gamma: 0, vega: 0, theta: 0, rho: 0, vanna: 0, volga: 0, charm: 0, veta: 0, speed: 0 };

// Cash-or-nothing digital paying Q: call Q e^{-r tau} N(d2), put Q e^{-r tau} N(-d2).
export function digitalPrice(type, S, K, tau, sigma, r, Q) {
  if (!(tau > 0)) return (type === 'call' ? S > K : S < K) ? Q : 0;
  const { d2 } = d1d2(S, K, tau, sigma, r);
  return Q * Math.exp(-r * tau) * normCdf(type === 'call' ? d2 : -d2);
}

// The put is a bond paying Q minus the call: every Greek is minus the call's, except
// theta and rho, which add the bond's (r Q e^{-r tau} and -tau Q e^{-r tau}); those two are
// written with N(-d2) directly, exact in the tail.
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
  put.theta = r * D * normCdf(-d2) - D * n2 * dd2dt;
  put.rho = -tau * D * normCdf(-d2) - (D * n2 * sqt) / sigma;
  return put;
}

// Barriers (batch 05, B3): a call or a put that is switched off (knock 'out') or on
// (knock 'in') the first time the spot touches H, below the spot (dir 'down') or above it
// (dir 'up'). Continuous monitoring, no rebate. One rule prices the 16 cases.
//
// Knock-out, on the live side (S > H down, S < H up):
//   V_out(S) = f(S) - (H/S)^alpha f(H^2/S),   alpha = 2r/sigma^2 - 1,
// f the price of the European payoff restricted to the live side at expiry, written with
// calls C, puts P and unit cash digitals D_C = e^{-r tau} N(d2), D_P = e^{-r tau} N(-d2):
//   call down:  H < K: C(K)                      H >= K: C(H) + (H - K) D_C(H)
//   call up:    H < K: 0 (worthless)             H >= K: C(K) - C(H) - (H - K) D_C(H)
//   put down:   H < K: P(K) - P(H) - (K - H) D_P(H)   H >= K: 0 (worthless)
//   put up:     H < K: P(H) + (K - H) D_P(H)          H >= K: P(K)
// On the knocked-out side V_out = 0, every Greek 0. Knock-in (in-out parity): vanilla minus
// knock-out on the live side, the vanilla once the barrier has been touched.
// Defaults (dir, knock) = down-and-out for a call, up-and-out for a put.

const defaultDir = (type) => (type === 'call' ? 'down' : 'up');
const touched = (dir, S, H) => (dir === 'down' ? S <= H : S >= H);

// f as terms [[kind, strike, weight]], kind 'call' | 'put' | 'dcall' | 'dput' (unit digitals).
export function liveSideTerms(type, dir, K, H) {
  if (type === 'call') {
    if (dir === 'down') return H < K ? [['call', K, 1]] : [['call', H, 1], ['dcall', H, H - K]];
    return H < K ? [] : [['call', K, 1], ['call', H, -1], ['dcall', H, -(H - K)]];
  }
  if (dir === 'down') return H < K ? [['put', K, 1], ['put', H, -1], ['dput', H, -(K - H)]] : [];
  return H < K ? [['put', H, 1], ['dput', H, K - H]] : [['put', K, 1]];
}
const termPrice = ([kind, k, w], S, tau, sigma, r) =>
  w * (kind === 'call' || kind === 'put' ? price(kind, S, k, tau, sigma, r) : digitalPrice(kind === 'dcall' ? 'call' : 'put', S, k, tau, sigma, r, 1));
const termGreeks = ([kind, k, w], S, tau, sigma, r) => {
  const g = kind === 'call' || kind === 'put' ? greeks(kind, S, k, tau, sigma, r) : digitalGreeks(kind === 'dcall' ? 'call' : 'put', S, k, tau, sigma, r, 1);
  return Object.fromEntries(Object.keys(ZERO).map((x) => [x, w * g[x]]));
};
// f at the reflected spot S* (beyond H), written so that nothing cancels: the call-side f of
// an up-and-out call (H >= K) and the put-side f of a down-and-out put (H < K) are rewritten
// by put-call parity (C = P + S - X e^{-r tau}, D_C = e^{-r tau} - D_P), the S and bond terms
// cancelling exactly:
//   call up, H >= K:  f = P(K) - P(H) + (H - K) D_P(H)
//   put down, H < K:  f = C(K) - C(H) + (K - H) D_C(H)
// Both sides are deep out of the money there, where (H/S)^alpha can be huge.
function reflectedTerms(type, dir, K, H) {
  if (type === 'call' && dir === 'up' && H >= K) return [['put', K, 1], ['put', H, -1], ['dput', H, H - K]];
  if (type === 'put' && dir === 'down' && H < K) return [['call', K, 1], ['call', H, -1], ['dcall', H, K - H]];
  return liveSideTerms(type, dir, K, H);
}
const fPrice = (terms, S, tau, sigma, r) => terms.reduce((v, t) => v + termPrice(t, S, tau, sigma, r), 0);
const fGreeks = (terms, S, tau, sigma, r) => {
  const out = { ...ZERO };
  for (const t of terms) {
    const g = termGreeks(t, S, tau, sigma, r);
    for (const x in out) out[x] += g[x];
  }
  return out;
};

function knockOutPrice(type, dir, S, K, H, tau, sigma, r) {
  if (touched(dir, S, H)) return 0;
  if (!(tau > 0)) return intrinsic(type, S, K);
  const terms = liveSideTerms(type, dir, K, H);
  if (!terms.length) return 0;
  const alpha = (2 * r) / (sigma * sigma) - 1;
  return fPrice(terms, S, tau, sigma, r) - (H / S) ** alpha * fPrice(reflectedTerms(type, dir, K, H), (H * H) / S, tau, sigma, r);
}

export function barrierPrice(type, S, K, H, tau, sigma, r, dir = defaultDir(type), knock = 'out') {
  const out = knockOutPrice(type, dir, S, K, H, tau, sigma, r);
  if (knock === 'out') return out;
  if (touched(dir, S, H)) return tau > 0 ? price(type, S, K, tau, sigma, r) : intrinsic(type, S, K);
  return tau > 0 ? price(type, S, K, tau, sigma, r) - out : 0;
}

// X_out = X_f(S) - X_R, X_R the reflection term R = lambda f(S*), S* = H^2/S,
// lambda = (H/S)^alpha, with f* and X* the price and Greeks of f at S*.
function knockOutGreeks(type, dir, S, K, H, tau, sigma, r) {
  if (touched(dir, S, H)) return { ...ZERO };
  if (!(tau > 0)) return greeks(type, S, K, tau, sigma, r);
  const terms = liveSideTerms(type, dir, K, H);
  if (!terms.length) return { ...ZERO };
  const a = (2 * r) / (sigma * sigma) - 1;
  const a1 = (-4 * r) / sigma ** 3; // ∂alpha/∂sigma
  const a2 = (12 * r) / sigma ** 4; // ∂²alpha/∂sigma²
  const Ss = (H * H) / S; // S*
  const lam = (H / S) ** a;
  const L = Math.log(H / S);
  const star = reflectedTerms(type, dir, K, H);
  const C = fPrice(star, Ss, tau, sigma, r); // f*
  const g = fGreeks(star, Ss, tau, sigma, r); // X*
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
  const v = fGreeks(terms, S, tau, sigma, r);
  return Object.fromEntries(Object.keys(R).map((k) => [k, v[k] - R[k]]));
}

export function barrierGreeks(type, S, K, H, tau, sigma, r, dir = defaultDir(type), knock = 'out') {
  const out = knockOutGreeks(type, dir, S, K, H, tau, sigma, r);
  if (knock === 'out') return out;
  if (!(tau > 0)) return touched(dir, S, H) ? greeks(type, S, K, tau, sigma, r) : { ...ZERO };
  const v = greeks(type, S, K, tau, sigma, r);
  return Object.fromEntries(Object.keys(v).map((k) => [k, v[k] - out[k]]));
}

// Geometric-average Asian call and put, continuous monitoring over the remaining life tau:
// the Black-Scholes option on a modified underlying, volatility sigma/sqrt(3) and dividend
// yield q = (r + sigma^2/6)/2, so the forward is F = S e^{(r - q) tau} = S e^{(r - sigma^2/6) tau / 2}:
// call V = e^{-r tau}[F N(d1) - K N(d2)], put V = e^{-r tau}[K N(-d2) - F N(-d1)],
// s = sigma sqrt(tau/3). type: 'call' (default) or 'put'.
function asianTerms(S, K, tau, sigma, r) {
  const F = S * Math.exp(0.5 * (r - (sigma * sigma) / 6) * tau);
  const s = sigma * Math.sqrt(tau / 3);
  const d1 = (Math.log(F / K) + 0.5 * s * s) / s;
  return { F, s, d1, d2: d1 - s, df: Math.exp(-r * tau) };
}

export function asianPrice(S, K, tau, sigma, r, type = 'call') {
  if (!(tau > 0)) return type === 'put' ? Math.max(K - S, 0) : Math.max(S - K, 0);
  const { F, d1, d2, df } = asianTerms(S, K, tau, sigma, r);
  return type === 'put' ? df * (K * normCdf(-d2) - F * normCdf(-d1)) : df * (F * normCdf(d1) - K * normCdf(d2));
}

// The put's Greeks follow from the call's by parity: C - P = S e^{-q tau} - K e^{-r tau},
// whose Greeks are taken with respect to the original sigma and r, through q.
export function asianGreeks(S, K, tau, sigma, r, type = 'call') {
  const call = asianCallGreeks(S, K, tau, sigma, r);
  if (type !== 'put') return call;
  if (!(tau > 0)) return { ...call, delta: call.delta - 1 };
  const q = 0.5 * (r + (sigma * sigma) / 6);
  const eq = Math.exp(-q * tau);
  const Kdf = K * Math.exp(-r * tau);
  const fwd = {
    delta: eq,
    gamma: 0,
    vega: -S * eq * tau * (sigma / 6),
    theta: q * S * eq - r * Kdf,
    rho: -0.5 * tau * S * eq + tau * Kdf,
    vanna: -eq * tau * (sigma / 6),
    volga: S * eq * ((tau * sigma / 6) ** 2 - tau / 6),
    charm: q * eq,
    veta: S * (sigma / 6) * eq * (1 - q * tau),
    speed: 0,
  };
  return Object.fromEntries(Object.keys(call).map((k) => [k, call[k] - fwd[k]]));
}

function asianCallGreeks(S, K, tau, sigma, r) {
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
