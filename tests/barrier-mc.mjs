// Independent check of the barrier closed forms (batch 05, A1 and B3): a Monte Carlo with the
// Brownian-bridge survival probability, exact for continuous monitoring under geometric
// Brownian motion. Not part of the main suite: run once with `node tests/barrier-mc.mjs`.
//
// ln S is simulated exactly on 50 steps; between two steps x0, x1 on the live side the
// probability that the path did not touch h = ln H is 1 - exp(-2 (x0 - h)(x1 - h) / (sigma^2 dt)).
// A knock-out pays the payoff times the product of these probabilities (0 once a step is
// beyond H); a knock-in pays the payoff times one minus it. 300,000 paths, seeded, the same
// normals for every product and spot. Each closed form must lie within 3 standard errors.
import { barrierPrice } from '../assets/js/bs.js';

const N = 300000;
const STEPS = 50;
const S0S = [95, 100, 105];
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

// The 16 cases of B3 (8 types, barrier below or above the strike): down barrier 90 with
// K = 100 (H < K) or 80 (H > K), up barrier 110 with K = 100 (H > K) or 120 (H < K). The
// eight pages of C3 are the cases with K = 100.
const PRODUCTS = [];
for (const type of ['call', 'put']) for (const [dir, H, Ks] of [['down', DOWN, [100, 80]], ['up', UP, [100, 120]]]) {
  for (const knock of ['out', 'in']) for (const k of Ks) PRODUCTS.push([`${dir}-and-${knock} ${type}, K = ${k}`, type, H, knock, k]);
}
const closedForm = ([, type, H, knock, k], S) => barrierPrice(type, S, k, H, tau, sigma, r, H === DOWN ? 'down' : 'up', knock);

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
    PRODUCTS.forEach(([, type, H, knock, K], k) => {
      const surv = H === DOWN ? pD : pU;
      const v = df * (type === 'call' ? Math.max(ST - K, 0) : Math.max(K - ST, 0)) * (knock === 'out' ? surv : 1 - surv);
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
    // Degenerate cases: the Monte Carlo is exactly 0 (or the vanilla's paths), SE 0 for 0.
    const zs = se > 0 ? (cf - mean) / se : Math.abs(cf - mean) < 1e-12 ? 0 : Infinity;
    const ok = Math.abs(zs) <= 3;
    if (!ok) fails++;
    rows.push(`| ${prod[0]} | ${S0} | ${cf.toFixed(5)} | ${mean.toFixed(5)} | ${se.toFixed(5)} | ${zs.toFixed(2)} | ${ok ? 'ok' : 'FAIL'} |`);
  });
});
console.log(`Barrier Monte Carlo: ${N} paths, ${STEPS} steps, Brownian-bridge survival, seed 7`);
console.log(`tau = ${tau}, sigma = ${sigma}, r = ${r}, down barrier ${DOWN}, up barrier ${UP}\n`);
console.log('| Product | S | Closed form | Monte Carlo | SE | z | |');
console.log('|---|---|---|---|---|---|---|');
for (const row of rows) console.log(row);
console.log(`\n${rows.length - fails} of ${rows.length} within 3 standard errors.`);
if (fails) process.exit(1);
