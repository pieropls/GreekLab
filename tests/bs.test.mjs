// Run with: node tests/bs.test.mjs
// Plain Node, no dependencies. Exits with code 1 on any failure.

import { normCdf, normPdf, d1d2, price, greeks, toDesk } from '../assets/js/bs.js';
import { LONG_CALL, CATALOGUE, strategyPrice, strategyGreeks, payoffAtExpiry, withParams } from '../assets/js/legs.js';

let passed = 0;
const failures = [];

function check(name, ok, detail = '') {
  if (ok) passed++;
  else failures.push(`${name}${detail ? '  ' + detail : ''}`);
}

function near(name, got, want, tol) {
  check(name, Math.abs(got - want) <= tol, `got ${got}, want ${want}, tol ${tol}`);
}

// Relative tolerance plus an absolute floor. For finite differences the floor is
// the rounding noise of the difference quotient, about eps * scale / h, where
// scale is the size of the terms being differenced (S + K for a price). Below it,
// a difference quotient cannot resolve anything (deep ITM/OTM, short maturities).
const EPS = Number.EPSILON;
function closeRel(name, got, want, rel = 1e-5, abs = 1e-14) {
  const err = Math.abs(got - want);
  check(name, err <= rel * Math.abs(want) + abs, `got ${got}, want ${want}, rel err ${err / Math.abs(want)}`);
}

function section(title, fn) {
  const before = failures.length;
  fn();
  console.log(`${failures.length === before ? 'ok  ' : 'FAIL'}  ${title}`);
}

const K = 100;
const r = 0.04;
const TYPES = ['call', 'put'];
const GRID_S = [70, 90, 100, 110, 130];
const GRID_TAU = [0.02, 0.25, 1];
const GRID_SIGMA = [0.1, 0.3, 0.6];

function* grid() {
  for (const S of GRID_S) for (const tau of GRID_TAU) for (const sigma of GRID_SIGMA) yield { S, tau, sigma };
}

// 0. Normal cdf: double-precision accuracy against erfc reference values.
section('normCdf accuracy (abs error < 1e-14) and symmetry', () => {
  const N_REF = [
    [-38, 2.88542835e-316], [-30, 4.9067139271487634e-198], [-12, 1.7764821120777016e-33],
    [-8, 6.22096057427182e-16], [-7.5, 3.1908916729109203e-14], [-7, 1.2798125438858348e-12],
    [-5, 2.866515718791945e-7], [-3, 0.0013498980316300957], [-2, 0.022750131948179216],
    [-1.5, 0.06680720126885809], [-1, 0.15865525393145705], [-0.5, 0.30853753872598694],
    [-0.1, 0.460172162722971], [0, 0.5], [0.1, 0.539827837277029], [0.5, 0.691462461274013],
    [1, 0.8413447460685429], [1.5, 0.9331927987311419], [2, 0.9772498680518208],
    [3, 0.9986501019683699], [5, 0.9999997133484281], [7, 0.9999999999987201],
    [8, 0.9999999999999993],
  ];
  for (const [x, want] of N_REF) near(`N(${x})`, normCdf(x), want, 1e-14);
  for (let x = -10; x <= 10; x += 0.37) near(`N(x)+N(-x) at ${x}`, normCdf(x) + normCdf(-x), 1, 1e-15);
  near('pdf(0)', normPdf(0), 1 / Math.sqrt(2 * Math.PI), 1e-16);
  // pdf is the derivative of cdf
  for (const x of [-3, -1, 0, 0.7, 2.5]) {
    const h = 1e-5;
    closeRel(`pdf = cdf' at ${x}`, (normCdf(x + h) - normCdf(x - h)) / (2 * h), normPdf(x), 1e-8);
  }
});

// 1. Reference values (Section 10.8 worked example).
section('reference values, S=K=100, tau=0.25, sigma=0.2, r=0.04', () => {
  const S = 100, tau = 0.25, sigma = 0.2;
  const { d1, d2 } = d1d2(S, K, tau, sigma, r);
  near('d1', d1, 0.15, 1e-12);
  near('d2', d2, 0.05, 1e-12);
  near('C', price('call', S, K, tau, sigma, r), 4.4852, 1e-4);
  const g = greeks('call', S, K, tau, sigma, r);
  const want = {
    delta: 0.5596, gamma: 0.039448, vega: 19.724, theta: -9.9486, rho: 12.8691,
    vanna: -0.09862, volga: 0.739649, charm: -0.118344,
  };
  for (const k in want) near(k, g[k], want[k], 1e-4);
  const desk = toDesk(g);
  near('vega per vol point', desk.vega, 0.1972, 1e-4);
  near('theta per day', desk.theta, -0.0273, 1e-4);
  near('rho per 1%', desk.rho, 0.1287, 1e-4);
  near('charm per day', desk.charm, -0.0003, 1e-4);
  near('vanna, delta per vol point', desk.vanna, -0.00098620, 1e-8);
  near('volga, vega per vol point per vol point', desk.volga, 0.0000739649, 1e-10);
});

// 1b. Desk units mean what they say: the scale of each conversion matches the change
// over a one vol point move in sigma. A finite one-point move carries curvature of
// up to about 0.5% at sigma = 10%, so this checks scale (1%), not closed-form accuracy
// (covered to 1e-5 by the finite differences below).
section('desk units: scale matches a one vol point move (rel 1e-2)', () => {
  for (const { S, tau, sigma } of grid()) {
    if (S === 70 || S === 130) continue; // far wings: values below 1e-6, nothing to compare
    const up = toDesk(greeks('call', S, K, tau, sigma + 0.005, r));
    const dn = toDesk(greeks('call', S, K, tau, sigma - 0.005, r));
    const g = toDesk(greeks('call', S, K, tau, sigma, r));
    const tag = `S=${S} tau=${tau} sigma=${sigma}`;
    closeRel(`vega per vol point ${tag}`, price('call', S, K, tau, sigma + 0.005, r) - price('call', S, K, tau, sigma - 0.005, r), g.vega, 1e-2, 1e-8);
    closeRel(`vanna per vol point ${tag}`, up.delta - dn.delta, g.vanna, 1e-2, 1e-8);
    closeRel(`volga per vol point ${tag}`, up.vega - dn.vega, g.volga, 1e-2, 1e-8);
  }
});

// 2. Finite differences on the grid, calls and puts.
section('closed form vs central finite differences (rel 1e-5)', () => {
  for (const type of TYPES) {
    for (const { S, tau, sigma } of grid()) {
      const tag = `${type} S=${S} tau=${tau} sigma=${sigma}`;
      const P = (s, t, v, rr) => price(type, s, K, t, v, rr);
      const G = (s, t, v, rr) => greeks(type, s, K, t, v, rr);
      const g = G(S, tau, sigma, r);
      const hS = 1e-4 * S * sigma * Math.sqrt(tau);
      const hT = 1e-4 * tau;
      const hV = 1e-4 * sigma;
      const hR = 1e-5;

      const noise = (scale, h) => (8 * EPS * scale) / h;
      const pScale = S + K;

      closeRel(`delta ${tag}`, (P(S + hS, tau, sigma, r) - P(S - hS, tau, sigma, r)) / (2 * hS), g.delta, 1e-5, noise(pScale, hS));
      closeRel(`vega ${tag}`, (P(S, tau, sigma + hV, r) - P(S, tau, sigma - hV, r)) / (2 * hV), g.vega, 1e-5, noise(pScale, hV));
      closeRel(`theta ${tag}`, -(P(S, tau + hT, sigma, r) - P(S, tau - hT, sigma, r)) / (2 * hT), g.theta, 1e-5, noise(pScale, hT));
      closeRel(`rho ${tag}`, (P(S, tau, sigma, r + hR) - P(S, tau, sigma, r - hR)) / (2 * hR), g.rho, 1e-5, noise(pScale, hR));

      // Second order: differences of delta (scale 1) and vega (scale S sqrt(tau)).
      const dS = (k) => (G(S + hS, tau, sigma, r)[k] - G(S - hS, tau, sigma, r)[k]) / (2 * hS);
      const dV = (k) => (G(S, tau, sigma + hV, r)[k] - G(S, tau, sigma - hV, r)[k]) / (2 * hV);
      const dT = (k) => -(G(S, tau + hT, sigma, r)[k] - G(S, tau - hT, sigma, r)[k]) / (2 * hT);
      const vScale = S * Math.sqrt(tau);
      closeRel(`gamma ${tag}`, dS('delta'), g.gamma, 1e-5, noise(1, hS));
      closeRel(`vanna = dDelta/dsigma ${tag}`, dV('delta'), g.vanna, 1e-5, noise(1, hV));
      closeRel(`vanna = dVega/dS ${tag}`, dS('vega'), g.vanna, 1e-5, noise(vScale, hS));
      closeRel(`volga ${tag}`, dV('vega'), g.volga, 1e-5, noise(vScale, hV));
      closeRel(`charm ${tag}`, dT('delta'), g.charm, 1e-5, noise(1, hT));
    }
  }
});

// 3. Put-call parity.
section('put-call parity C - P = S - K exp(-r tau) (1e-10)', () => {
  for (const { S, tau, sigma } of grid()) {
    const lhs = price('call', S, K, tau, sigma, r) - price('put', S, K, tau, sigma, r);
    near(`parity S=${S} tau=${tau} sigma=${sigma}`, lhs, S - K * Math.exp(-r * tau), 1e-10);
  }
});

// 3b. Put price formula used in Basics: P = K exp(-r tau) N(-d2) - S N(-d1).
section('put price = K exp(-r tau) N(-d2) - S N(-d1) (1e-12)', () => {
  for (const { S, tau, sigma } of grid()) {
    const { d1, d2 } = d1d2(S, K, tau, sigma, r);
    const want = K * Math.exp(-r * tau) * normCdf(-d2) - S * normCdf(-d1);
    near(`put S=${S} tau=${tau} sigma=${sigma}`, price('put', S, K, tau, sigma, r), want, 1e-12);
  }
});

// 4. The identity S N'(d1) = K exp(-r tau) N'(d2).
section("identity S N'(d1) = K exp(-r tau) N'(d2) (1e-10)", () => {
  for (const { S, tau, sigma } of grid()) {
    const { d1, d2 } = d1d2(S, K, tau, sigma, r);
    near(`identity S=${S} tau=${tau} sigma=${sigma}`, S * normPdf(d1), K * Math.exp(-r * tau) * normPdf(d2), 1e-10);
  }
});

// 5. Black-Scholes PDE.
section('PDE theta + 1/2 sigma^2 S^2 gamma + r S delta - r C = 0 (1e-8)', () => {
  for (const type of TYPES) {
    for (const { S, tau, sigma } of grid()) {
      const g = greeks(type, S, K, tau, sigma, r);
      const C = price(type, S, K, tau, sigma, r);
      const res = g.theta + 0.5 * sigma * sigma * S * S * g.gamma + r * S * g.delta - r * C;
      near(`PDE ${type} S=${S} tau=${tau} sigma=${sigma}`, res, 0, 1e-8);
    }
  }
});

// 6. No-arbitrage bounds.
section('no-arbitrage bounds (S - K exp(-r tau))+ <= C <= S', () => {
  for (const { S, tau, sigma } of grid()) {
    const C = price('call', S, K, tau, sigma, r);
    const lower = Math.max(S - K * Math.exp(-r * tau), 0);
    check(`bounds S=${S} tau=${tau} sigma=${sigma}`, lower <= C && C <= S, `C=${C}, lower=${lower}`);
  }
});

// 7. Expiry limits: no NaN, intrinsic value, step delta.
section('tau = 0: intrinsic value and limiting Greeks, no NaN', () => {
  for (const type of TYPES) {
    for (const S of [90, 100, 110]) {
      const p = price(type, S, K, 0, 0.2, r);
      near(`${type} intrinsic S=${S}`, p, type === 'call' ? Math.max(S - K, 0) : Math.max(K - S, 0), 0);
      const g = greeks(type, S, K, 0, 0.2, r);
      check(`${type} no NaN S=${S}`, Object.values(g).every(Number.isFinite));
      const cd = S > K ? 1 : S < K ? 0 : 0.5;
      near(`${type} delta S=${S}`, g.delta, type === 'call' ? cd : cd - 1, 0);
    }
  }
  // Approaching expiry, the closed form tends to the limits.
  near('call price tau=1e-10 ITM', price('call', 110, K, 1e-10, 0.2, r), 10, 1e-6);
  near('call delta tau=1e-10 ATM', greeks('call', 100, K, 1e-10, 0.2, r).delta, 0.5, 1e-4);
});

// 8. Strategy aggregation.
section('legs: Long Call aggregates to the single-option values', () => {
  const S = 103, sigma = 0.25, t = 0.1;
  const tau = LONG_CALL.legs[0].T - t;
  near('strategyPrice', strategyPrice(LONG_CALL, S, sigma, r, t), price('call', S, K, tau, sigma, r), 1e-14);
  const sg = strategyGreeks(LONG_CALL, S, sigma, r, t);
  const g = greeks('call', S, K, tau, sigma, r);
  for (const k in g) near(`strategyGreeks ${k}`, sg[k], g[k], 1e-14);
  near('payoff ITM', payoffAtExpiry(LONG_CALL, 120), 20, 0);
  near('payoff OTM', payoffAtExpiry(LONG_CALL, 80), 0, 0);
  const lc = withParams(LONG_CALL, 110, 0.5);
  check('withParams', lc.legs[0].K === 110 && lc.legs[0].T === 0.5 && LONG_CALL.legs[0].K === 100);
  // Synthetic forward: long call + short put = S - K exp(-r tau), delta 1.
  const fwd = { name: 'fwd', legs: [
    { type: 'call', side: +1, K: 100, T: 0.5, qty: 1 }, { type: 'put', side: -1, K: 100, T: 0.5, qty: 1 }] };
  near('synthetic forward value', strategyPrice(fwd, S, sigma, r), S - 100 * Math.exp(-r * 0.5), 1e-10);
  near('synthetic forward delta', strategyGreeks(fwd, S, sigma, r).delta, 1, 1e-12);
  const covered = { name: 'cc', stock: 1, legs: [{ type: 'call', side: -1, K: 100, T: 0.5, qty: 1 }] };
  near('stock leg delta', strategyGreeks(covered, S, sigma, r).delta, 1 - greeks('call', S, 100, 0.5, sigma, r).delta, 1e-14);
  near('stock leg payoff', payoffAtExpiry(covered, 120), 100, 0);
});

// 9. Catalogue data.
section('catalogue: 9 groups, unique slugs, valid tags, Long Call live with legs', () => {
  const groups = [...new Set(CATALOGUE.map((e) => e.group))];
  check('9 groups', groups.length === 9, groups.join(', '));
  check('unique slugs', new Set(CATALOGUE.map((e) => e.slug)).size === CATALOGUE.length);
  check('valid dir', CATALOGUE.every((e) => ['bullish', 'bearish', 'neutral'].includes(e.dir)));
  check('valid vol', CATALOGUE.every((e) => [null, 'long vol', 'short vol'].includes(e.vol)));
  const lc = CATALOGUE.find((e) => e.slug === 'long-call');
  check('Long Call live', lc && lc.live && lc.legs === LONG_CALL.legs && lc.dir === 'bullish' && lc.vol === 'long vol');
  check('only live entries have legs', CATALOGUE.every((e) => !!e.legs === e.live));
});

console.log(`\n${passed} checks passed, ${failures.length} failed.`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures.slice(0, 40)) console.log('  ' + f);
  process.exit(1);
}
