// Independent check of the barrier closed forms (batch 05, A1): a Monte Carlo with the
// Brownian-bridge survival probability, exact for continuous monitoring under geometric
// Brownian motion. Not part of the main suite: run once with `node tests/barrier-mc.mjs`.
//
// ln S is simulated exactly on 50 steps; between two steps x0, x1 on the live side the
// probability that the path did not touch h = ln H is 1 - exp(-2 (x0 - h)(x1 - h) / (sigma^2 dt)).
// A knock-out pays the payoff times the product of these probabilities (0 once a step is
// beyond H); a knock-in pays the payoff times one minus it. 300,000 paths, seeded, the same
// normals for every product and spot. Each closed form must lie within 3 standard errors.
import { price, barrierPrice } from '../assets/js/bs.js';

const N = 300000;
const STEPS = 50;
const S0S = [95, 100, 105];
const K = 100;
const tau = 0.25;
const sigma = 0.2;
const r = 0.04;
const DOWN = 90;
const UP = 110;

// mulberry32 uniform generator and Marsaglia polar normals.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function normals(seed) {
  const u = mulberry32(seed);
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

// The eight barriers of C3: [name, type, barrier level, knock].
const PRODUCTS = [
  ['down-and-out call', 'call', DOWN, 'out'],
  ['down-and-in call', 'call', DOWN, 'in'],
  ['up-and-out call', 'call', UP, 'out'],
  ['up-and-in call', 'call', UP, 'in'],
  ['down-and-out put', 'put', DOWN, 'out'],
  ['down-and-in put', 'put', DOWN, 'in'],
  ['up-and-out put', 'put', UP, 'out'],
  ['up-and-in put', 'put', UP, 'in'],
];

// Closed forms. The engine prices the down-and-out call and the up-and-out put; the other
// two knock-outs use the reference values of the spec (D.1) until the eight-barrier engine
// exists, and every knock-in is the vanilla minus its knock-out (in-out parity).
const SPEC_OUT = {
  'up-and-out call': { 95: 0.5892, 100: 0.65972, 105: 0.43166 },
  'down-and-out put': { 95: 0.60425, 100: 0.79512, 105: 0.6431 },
};
function knockOut(type, H, S) {
  if (type === 'call' && H === DOWN) return barrierPrice('call', S, K, H, tau, sigma, r);
  if (type === 'put' && H === UP) return barrierPrice('put', S, K, H, tau, sigma, r);
  return SPEC_OUT[type === 'call' ? 'up-and-out call' : 'down-and-out put'][S];
}
function closedForm([, type, H, knock], S) {
  const out = knockOut(type, H, S);
  return knock === 'out' ? out : price(type, S, K, tau, sigma, r) - out;
}

const dt = tau / STEPS;
const drift = (r - 0.5 * sigma * sigma) * dt;
const vol = sigma * Math.sqrt(dt);
const s2dt = sigma * sigma * dt;
const hD = Math.log(DOWN);
const hU = Math.log(UP);
const df = Math.exp(-r * tau);
const z = normals(7);
// Running sums of the discounted estimate and its square, per spot and product.
const sum = S0S.map(() => new Float64Array(PRODUCTS.length));
const sq = S0S.map(() => new Float64Array(PRODUCTS.length));
const incr = new Float64Array(STEPS);

for (let p = 0; p < N; p++) {
  for (let i = 0; i < STEPS; i++) incr[i] = drift + vol * z();
  S0S.forEach((S0, j) => {
    let x = Math.log(S0);
    let pD = 1; // survival probability, down barrier
    let pU = 1; // survival probability, up barrier
    for (let i = 0; i < STEPS; i++) {
      const y = x + incr[i];
      if (pD > 0) pD = y <= hD ? 0 : pD * (1 - Math.exp((-2 * (x - hD) * (y - hD)) / s2dt));
      if (pU > 0) pU = y >= hU ? 0 : pU * (1 - Math.exp((-2 * (hU - x) * (hU - y)) / s2dt));
      x = y;
    }
    const ST = Math.exp(x);
    const call = Math.max(ST - K, 0);
    const put = Math.max(K - ST, 0);
    PRODUCTS.forEach(([, type, H, knock], k) => {
      const surv = H === DOWN ? pD : pU;
      const v = df * (type === 'call' ? call : put) * (knock === 'out' ? surv : 1 - surv);
      sum[j][k] += v;
      sq[j][k] += v * v;
    });
  });
}

let fails = 0;
const rows = [];
PRODUCTS.forEach((prod, k) => {
  S0S.forEach((S0, j) => {
    const mean = sum[j][k] / N;
    const se = Math.sqrt(Math.max(sq[j][k] / N - mean * mean, 0) / (N - 1));
    const cf = closedForm(prod, S0);
    const zs = se > 0 ? (cf - mean) / se : 0;
    const ok = Math.abs(zs) <= 3;
    if (!ok) fails++;
    rows.push(`| ${prod[0]} | ${S0} | ${cf.toFixed(5)} | ${mean.toFixed(5)} | ${se.toFixed(5)} | ${zs.toFixed(2)} | ${ok ? 'ok' : 'FAIL'} |`);
  });
});
console.log(`Barrier Monte Carlo: ${N} paths, ${STEPS} steps, Brownian-bridge survival, seed 7`);
console.log(`K = ${K}, tau = ${tau}, sigma = ${sigma}, r = ${r}, down barrier ${DOWN}, up barrier ${UP}\n`);
console.log('| Product | S | Closed form | Monte Carlo | SE | z | |');
console.log('|---|---|---|---|---|---|---|');
for (const row of rows) console.log(row);
console.log(`\n${rows.length - fails} of ${rows.length} within 3 standard errors.`);
if (fails) process.exit(1);
