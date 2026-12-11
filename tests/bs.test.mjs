// Run with: node tests/bs.test.mjs
// Plain Node, no dependencies. Exits with code 1 on any failure.

import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';

import { normCdf, normPdf, d1d2, price, greeks, toDesk, digitalPrice, digitalGreeks, barrierPrice, barrierGreeks, asianPrice, asianGreeks } from '../assets/js/bs.js';
import { evaluate, instruments, replicaValue, priceWithYield, replicaSetup, productPayoff } from '../assets/js/replica.js';
import { autocallStats, autocallGreeksAt, autocallCurves, samplePaths, maturityValue, normals } from '../assets/js/mc.js';
import { LONG_CALL, CATALOGUE, REF_SPOT, strategyPrice, strategyGreeks, payoffAtExpiry, withParams, strikesOf, centreOf, breakevens, maxLoss, maxGain, exposureTags, exposureSign, isZeroGreek, valueAtFirstExpiry, severalExpiries, vanillaCards, sectionCards, directPayoff } from '../assets/js/legs.js';
import { GREEKS } from '../assets/js/greeks.js';
import { TEMPLATES } from '../assets/js/trade-strategies.js';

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
  // veta raw: per unit of sigma per year; speed: per 1 of spot.
  near('veta', g.veta, -38.560355, 1e-6);
  near('speed', g.speed, -0.0009862, 1e-8);
  for (const k in want) near(k, g[k], want[k], 1e-4);
  const desk = toDesk(g);
  near('vega per vol point', desk.vega, 0.1972, 1e-4);
  near('theta per day', desk.theta, -0.0273, 1e-4);
  near('rho per 1%', desk.rho, 0.1287, 1e-4);
  near('charm per day', desk.charm, -0.0003, 1e-4);
  near('vanna, delta per vol point', desk.vanna, -0.00098620, 1e-8);
  near('volga, vega per vol point per vol point', desk.volga, 0.0000739649, 1e-10);
  near('veta, vega per vol point per day', desk.veta, -38.560355 / 36500, 1e-10);
  near('speed per 1 of spot', desk.speed, -0.0009862, 1e-8);
  check('toDesk covers every Greek in GREEKS', GREEKS.every((x) => Number.isFinite(desk[x.key])));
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
    // veta per day: change in vega (per vol point) over one calendar day.
    const day = 1 / 365;
    if (tau > 2 * day) {
      const vUp = toDesk(greeks('call', S, K, tau - day / 2, sigma, r)).vega;
      const vDn = toDesk(greeks('call', S, K, tau + day / 2, sigma, r)).vega;
      closeRel(`veta per day ${tag}`, vUp - vDn, g.veta, 1e-2, 1e-8);
    }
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
      // veta = d(vega)/dt = -d(vega)/dtau; speed = d(gamma)/dS.
      closeRel(`veta ${tag}`, dT('vega'), g.veta, 1e-5, noise(vScale, hT));
      closeRel(`speed ${tag}`, dS('gamma'), g.speed, 1e-5, noise(1 / (S * sigma * Math.sqrt(tau)), hS));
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
  const lc = withParams(LONG_CALL, [110], 0.5);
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

// 8b. Breakevens, max loss and max gain from the piecewise-linear expiry P&L.
section('expiry markers: breakevens, max loss, max gain', () => {
  const C0 = strategyPrice(LONG_CALL, 100, 0.2, 0.04, 0);
  const be = breakevens(LONG_CALL, C0);
  check('long call: one breakeven', be.length === 1, JSON.stringify(be));
  near('long call breakeven K + C0', be[0], 100 + C0, 1e-12);
  near('long call max loss C0', maxLoss(LONG_CALL, C0), C0, 1e-12);
  check('long call max gain unlimited', maxGain(LONG_CALL, C0) === Infinity);
  const shortCall = { legs: [{ type: 'call', side: -1, K: 100, T: 0.25, qty: 1 }] };
  check('short call max loss unlimited', maxLoss(shortCall, -C0) === Infinity);
  near('short call max gain C0', maxGain(shortCall, -C0), C0, 1e-12);
  const put = { legs: [{ type: 'put', side: +1, K: 100, T: 0.25, qty: 1 }] };
  const P0 = strategyPrice(put, 100, 0.2, 0.04, 0);
  near('long put breakeven K - P0', breakevens(put, P0)[0], 100 - P0, 1e-12);
  near('long put max gain K - P0', maxGain(put, P0), 100 - P0, 1e-12);
  const spread = { legs: [{ type: 'call', side: +1, K: 95, T: 0.25, qty: 1 }, { type: 'call', side: -1, K: 105, T: 0.25, qty: 1 }] };
  const D = strategyPrice(spread, 100, 0.2, 0.04, 0);
  near('call spread breakeven 95 + D', breakevens(spread, D)[0], 95 + D, 1e-12);
  near('call spread max loss D', maxLoss(spread, D), D, 1e-12);
  near('call spread max gain 10 - D', maxGain(spread, D), 10 - D, 1e-12);
  const straddle = { legs: [{ type: 'call', side: +1, K: 100, T: 0.25, qty: 1 }, { type: 'put', side: +1, K: 100, T: 0.25, qty: 1 }] };
  const X = strategyPrice(straddle, 100, 0.2, 0.04, 0);
  const sb = breakevens(straddle, X);
  check('straddle: two breakevens', sb.length === 2 && Math.abs(sb[0] - (100 - X)) < 1e-12 && Math.abs(sb[1] - (100 + X)) < 1e-12, JSON.stringify(sb));
});

// 9. Catalogue data.
section('catalogue: two sections, 8 + 4 groups, unique slugs, valid tags, Long Call live with its strategy', () => {
  const groups = (sec) => [...new Set(CATALOGUE.filter((e) => e.section === sec).map((e) => e.group))];
  check('every entry in vanillas or exotics', CATALOGUE.every((e) => e.section === 'vanillas' || e.section === 'exotics'));
  check('8 vanilla groups', groups('vanillas').length === 8, groups('vanillas').join(', '));
  check('5 exotic groups', groups('exotics').join() === 'Digitals,Averages,Barriers,Other barriers,Structured notes', groups('exotics').join(', '));
  const vanillas = CATALOGUE.filter((e) => e.section === 'vanillas');
  check('40 vanilla pages, all live', vanillas.length === 40 && vanillas.every((e) => e.live), String(vanillas.length));
  check('24 exotic entries', CATALOGUE.filter((e) => e.section === 'exotics').length === 24);
  // Live barrier options carry their regime, structured notes 'capital at risk', the two
  // rarely traded pages 'rarely traded' last; other entries no extra tag.
  const isBarrier = (e) => e.group === 'Barriers' || e.group === 'Other barriers';
  for (const e of CATALOGUE) {
    const want = (isBarrier(e) && e.live ? 1 : 0) + (e.group === 'Structured notes' ? 1 : 0) + (e.rare ? 1 : 0);
    check(`${e.slug}: extra tags`, e.extra.length === want && e.extra.every((t) => ['regular', 'reverse', 'capital at risk', 'rarely traded'].includes(t)) &&
      (!e.rare || e.extra.at(-1) === 'rarely traded'), e.extra.join());
  }
  check('rare: exactly the down-and-in call and the up-and-in put', CATALOGUE.filter((e) => e.rare).map((e) => e.slug).join() === 'down-and-in-call,up-and-in-put');
  check('unique slugs', new Set(CATALOGUE.map((e) => e.slug)).size === CATALOGUE.length);
  check('valid dir', CATALOGUE.every((e) => ['bullish', 'bearish', 'neutral'].includes(e.dir)));
  check('valid vol', CATALOGUE.every((e) => [null, 'long vol', 'short vol'].includes(e.vol)));
  const lc = CATALOGUE.find((e) => e.slug === 'long-call');
  check('Long Call live', lc && lc.live && lc.strategy.legs === LONG_CALL.legs && lc.dir === 'bullish' && lc.vol === 'long vol');
  check('only live entries have a strategy', CATALOGUE.every((e) => !!e.strategy === e.live));

  // Batch 06: the vanilla catalogue as cards, one per structure, one button per page.
  const groupsCards = vanillaCards();
  const want = {
    'Single options': ['Call', 'Put'],
    'Options with stock': ['Covered Call', 'Protective Put', 'Collar', 'Put Spread Collar'],
    'Vertical spreads': ['Call Spread', 'Put Spread'],
    'Ratio spreads and backspreads': ['Call Ratio', 'Put Ratio'],
    'Straddles and strangles': ['Straddle', 'Strangle', 'Guts'],
    'Butterflies and condors': ['Call Butterfly', 'Put Butterfly', 'Iron Butterfly', 'Iron Condor'],
    'Calendars and diagonals': ['Call Calendar', 'Put Calendar', 'Double Calendar', 'Diagonal'],
    'Synthetics and skew': ['Synthetic', 'Risk Reversal', 'Seagull'],
  };
  check('cards: the 8 vanilla groups in order', groupsCards.map((g) => g.group).join('|') === Object.keys(want).join('|'), groupsCards.map((g) => g.group).join('|'));
  for (const g of groupsCards) check(`cards of ${g.group}`, g.cards.map((c) => c.name).join('|') === (want[g.group] || []).join('|'), g.cards.map((c) => c.name).join('|'));
  const cards = groupsCards.flatMap((g) => g.cards);
  const buttons = cards.flatMap((c) => c.buttons);
  check('24 cards, 40 buttons', cards.length === 24 && buttons.length === 40, `${cards.length} cards, ${buttons.length} buttons`);
  const vslugs = CATALOGUE.filter((e) => e.section === 'vanillas').map((e) => e.slug);
  check('every vanilla slug exactly once', buttons.length === vslugs.length && vslugs.every((slug) => buttons.filter((b) => b.entry.slug === slug).length === 1));
  const kind = (c) => c.buttons.map((b) => `${b.label}/${b.side}`).join(' ');
  const pairs = cards.filter((c) => kind(c) === 'Long/long Short/short');
  const named = cards.filter((c) => kind(c) === 'Ratio spread/long Backspread/short');
  const singles = cards.filter((c) => kind(c) === 'Open/open');
  check('14 mirror pairs labelled Long / Short', pairs.length === 14, String(pairs.length));
  check('2 named pairs labelled Ratio spread / Backspread', named.map((c) => c.name).join() === 'Call Ratio,Put Ratio', named.map((c) => c.name).join());
  check('8 single cards with one Open button', singles.map((c) => c.name).join() === 'Covered Call,Protective Put,Collar,Put Spread Collar,Double Calendar,Diagonal,Risk Reversal,Seagull', singles.map((c) => c.name).join());
  check('every card is a mirror pair, a named pair or a single', pairs.length + named.length + singles.length === cards.length);
  for (const c of pairs) {
    const [a, b] = c.buttons;
    check(`${c.name}: Long button first, on Long ${c.name}, Short on Short ${c.name}`, a.entry.name === `Long ${c.name}` && b.entry.name === `Short ${c.name}`, `${a.entry.name}, ${b.entry.name}`);
  }
  for (const c of named) check(`${c.name}: ratio spread first, backspread second`, /Ratio Spread$/.test(c.buttons[0].entry.name) && /Backspread$/.test(c.buttons[1].entry.name));
  check('Put Spread Collar in Options with stock', CATALOGUE.find((e) => e.slug === 'put-spread-collar').group === 'Options with stock');

  // Batch 12: the vanilla pages' Backtest links (strategy.js BACKTEST) open a Trade guide template.
  const src = readFileSync(new URL('../assets/js/strategy.js', import.meta.url), 'utf8');
  const map = [...(src.match(/const BACKTEST = \{([\s\S]*?)\};/) || ['', ''])[1].matchAll(/'([a-z-]+)': '([^']+)'/g)].map((m) => [m[1], new URLSearchParams(m[2])]);
  check('backtest links: 11 vanilla pages', map.length === 11, String(map.length));
  // Batch 14: the guide moved to trade/guide.html (trade/index.html is the Trade landing).
  check('backtest links open trade/guide.html', src.includes('href="../trade/guide.html?${query}"') && existsSync(new URL('../trade/guide.html', import.meta.url)));
  for (const [slug, q] of map) {
    check(`backtest link ${slug}: a vanilla page of the catalogue`, CATALOGUE.some((e) => e.slug === slug && e.section === 'vanillas'));
    check(`backtest link ${slug}: t=${q.get('t')} is a guide template`, TEMPLATES.some((T) => T.id === q.get('t')));
  }
});

// 9a2. Batch 06: the Definition format of the 36 multi-option and stock pages, and the
// parity identities of their "Same as" lines, by the engine.
section('batch 06: definition format, Same as identities', () => {
  const root = new URL('../', import.meta.url);
  const read = (f) => readFileSync(new URL(`vanillas/${f}`, root), 'utf8');
  const SINGLE = ['long-call', 'short-call', 'long-put', 'short-put'];
  const SAME = ['covered-call', 'protective-put', 'collar', 'put-spread-collar', 'seagull', 'long-synthetic', 'short-synthetic'];
  const slot = (html) => (html.match(/<section data-slot="definition">\n([\s\S]*?)\n<\/section>/) || [])[1] || '';
  const vanillas = CATALOGUE.filter((e) => e.section === 'vanillas').map((e) => e.slug);
  const multi = vanillas.filter((slug) => !SINGLE.includes(slug));
  check('36 multi-option and stock pages', multi.length === 36, String(multi.length));
  for (const slug of multi) {
    const d = slot(read(`${slug}.html`));
    const leads = [...d.matchAll(/<p class="def-lead">([\s\S]*?)<\/p>/g)];
    check(`${slug}: one p.def-lead ending with a colon`, leads.length === 1 && leads[0][1].trim().endsWith(':'), leads.map((m) => m[1]).join(' | '));
    const lists = [...d.matchAll(/<ul class="def-legs">([\s\S]*?)<\/ul>/g)];
    const items = lists.length === 1 ? (lists[0][1].match(/<li>/g) || []).length : 0;
    check(`${slug}: one ul.def-legs with 2 to 4 items`, lists.length === 1 && items >= 2 && items <= 4, `${lists.length} lists, ${items} items`);
    check(`${slug}: at least one plain p`, (d.match(/<p>/g) || []).length >= 1);
    check(`${slug}: p.def-same ${SAME.includes(slug) ? 'present' : 'absent'}`, d.includes('<p class="def-same">') === SAME.includes(slug));
    for (const m of d.matchAll(/href="([^"]*)"/g)) {
      check(`${slug}: definition link ${m[1]} to an existing vanilla page`, /^[a-z0-9-]+\.html$/.test(m[1]) && vanillas.includes(m[1].replace(/\.html$/, '')), m[1]);
    }
  }
  for (const slug of SINGLE) check(`${slug}: no def-lead (single option)`, !slot(read(`${slug}.html`)).includes('def-lead'));
  for (const slug of vanillas) check(`${slug}: no N_0`, !read(`${slug}.html`).includes('N_0'));

  // Same as lines: the stock version equals the option version plus a bond paying K.
  const T = 0.25;
  const sigma = 0.2;
  const rr = 0.04;
  const leg = (type, side, K) => ({ type, side, K, T, qty: 1 });
  const twins = [
    ['covered call 105 = short put 105 + bond 105', { legs: [leg('call', -1, 105)], stock: 1 }, { legs: [leg('put', -1, 105)] }, 105],
    ['protective put 95 = long call 95 + bond 95', { legs: [leg('put', +1, 95)], stock: 1 }, { legs: [leg('call', +1, 95)] }, 95],
    ['collar 95/105 = long call spread 95/105 + bond 95', { legs: [leg('put', +1, 95), leg('call', -1, 105)], stock: 1 }, { legs: [leg('call', +1, 95), leg('call', -1, 105)] }, 95],
    ['put spread collar 85/95/105 = seagull 85/95/105 + bond 95', { legs: [leg('put', -1, 85), leg('put', +1, 95), leg('call', -1, 105)], stock: 1 },
      { legs: [leg('put', -1, 85), leg('call', +1, 95), leg('call', -1, 105)] }, 95],
  ];
  const SAMEKEYS = ['delta', 'gamma', 'vega', 'vanna', 'volga', 'charm', 'veta', 'speed'];
  const relOk = (got, want, tol) => Math.abs(got - want) <= tol * Math.max(1, Math.abs(want));
  for (const [name, stock, option, K] of twins) {
    for (const S of [80, 100, 120]) {
      const a = strategyGreeks(stock, S, sigma, rr);
      const b = strategyGreeks(option, S, sigma, rr);
      for (const k of SAMEKEYS) check(`${name}: ${k} equal at S=${S}`, Math.abs(a[k] - b[k]) <= 1e-10, `${a[k]} vs ${b[k]}`);
      check(`${name}: theta differs by r K e^{-r tau} at S=${S}`, relOk(a.theta - b.theta, rr * K * Math.exp(-rr * T), 1e-9), String(a.theta - b.theta));
      check(`${name}: rho differs by -tau K e^{-r tau} at S=${S}`, relOk(a.rho - b.rho, -T * K * Math.exp(-rr * T), 1e-9), String(a.rho - b.rho));
    }
    let worst = 0;
    for (let i = 0; i < 41; i++) {
      const S = 50 + 2.5 * i;
      worst = Math.max(worst, Math.abs(payoffAtExpiry(stock, S) - payoffAtExpiry(option, S) - K));
    }
    check(`${name}: payoffs at expiry differ by K on a 41-point grid`, worst === 0, String(worst));
  }
  // Long synthetic K = 100: the share bought with a loan of K e^{-r tau}; short: the negatives.
  for (const [name, sgn] of [['long synthetic', 1], ['short synthetic', -1]]) {
    const st = { legs: [leg('call', sgn, 100), leg('put', -sgn, 100)] };
    for (const S of [80, 100, 120]) {
      const g = strategyGreeks(st, S, sigma, rr);
      check(`${name}: delta ${sgn} at S=${S}`, Math.abs(g.delta - sgn) <= 1e-12, String(g.delta));
      for (const k of ['gamma', 'vega', 'vanna', 'volga', 'charm', 'veta', 'speed']) check(`${name}: ${k} zero at S=${S}`, Math.abs(g[k]) <= 1e-12, String(g[k]));
      check(`${name}: theta ${sgn > 0 ? '-' : ''}r K e^{-r tau} at S=${S}`, relOk(g.theta, -sgn * rr * 100 * Math.exp(-rr * T), 1e-9), String(g.theta));
      check(`${name}: rho ${sgn > 0 ? '' : '-'}tau K e^{-r tau} at S=${S}`, relOk(g.rho, sgn * T * 100 * Math.exp(-rr * T), 1e-9), String(g.rho));
    }
  }
});

// 9b. Exposure tags: classification from the legs (rule in docs/strategy-template.md).
section('exposure tags: Long Call table, short positions mirror long ones', () => {
  const want = {
    delta: 'long',
    gamma: 'long',
    vega: 'long',
    theta: 'short',
    rho: 'long',
    vanna: 'long OTM, short ITM',
    volga: 'long',
    charm: 'short OTM, long ITM',
    veta: 'short',
    speed: 'long OTM, short ITM',
  };
  const text = (strategy, k) => exposureTags(strategy, k).map((t) => t.text).join(', ');
  for (const g of GREEKS) check(`Long Call ${g.key}: ${want[g.key]}`, text(LONG_CALL, g.key) === want[g.key], text(LONG_CALL, g.key));
  // Reversing every leg swaps long and short, zone by zone, for any strategy.
  const flip = (st) => ({ ...st, legs: st.legs.map((L) => ({ ...L, side: -L.side })) });
  const swap = (t) => t.replace(/^long|^short/, (w) => (w === 'long' ? 'short' : 'long'));
  const strategies = {
    'long call': LONG_CALL,
    'long put': { legs: [{ type: 'put', side: +1, K: 100, T: 0.25, qty: 1 }] },
    'bull call spread': { legs: [{ type: 'call', side: +1, K: 95, T: 0.25, qty: 1 }, { type: 'call', side: -1, K: 105, T: 0.25, qty: 1 }] },
  };
  for (const [name, st] of Object.entries(strategies)) {
    for (const g of GREEKS) {
      const a = exposureTags(st, g.key).map((t) => swap(t.text)).join(', ');
      const b = text(flip(st), g.key);
      check(`mirror ${name} ${g.key}`, a === b, `${a} vs ${b}`);
    }
  }
  // Short put: long delta, short gamma, short vega.
  const shortPut = { legs: [{ type: 'put', side: -1, K: 100, T: 0.25, qty: 1 }] };
  check('short put delta', text(shortPut, 'delta') === 'long', text(shortPut, 'delta'));
  check('short put gamma', text(shortPut, 'gamma') === 'short', text(shortPut, 'gamma'));
  check('short put vega', text(shortPut, 'vega') === 'short', text(shortPut, 'vega'));
  // Put moneyness is the reverse of the call's: S < K is ITM.
  check('short put vanna zones', text(shortPut, 'vanna') === 'short ITM, long OTM', text(shortPut, 'vanna'));
  // Several strikes: zones named relative to the strikes.
  const spread = strategies['bull call spread'];
  check('spread gamma zones', text(spread, 'gamma') === 'long below K₁, short above K₂', text(spread, 'gamma'));
  // Sign column of the exposure table, from the same classifier.
  const signText = (st, k) => { const e = exposureSign(st, k); return e.parts.map((x) => (x.zone ? `${x.sign} ${x.zone}` : x.sign)).join(e.sep); };
  check('sign column: delta +', signText(LONG_CALL, 'delta') === '+');
  check('sign column: theta −', signText(LONG_CALL, 'theta') === '−');
  check('sign column: vanna + OTM / − ITM', signText(LONG_CALL, 'vanna') === '+ OTM / − ITM', signText(LONG_CALL, 'vanna'));
});

// 9c. Readout headers: the Greek's name and its short unit code.
section('readout headers: name + readoutUnit', () => {
  const want = {
    delta: 'delta · S = …', gamma: 'gamma · S = …', vega: 'vega /vol pt · S = …', theta: 'theta /day · S = …',
    rho: 'rho /1% · S = …', vanna: 'vanna Δ/vol pt · S = …', volga: 'volga vega/vol pt² · S = …',
    charm: 'charm Δ/day · S = …', veta: 'veta vega/vol pt/day · S = …', speed: 'speed · S = …',
  };
  for (const g of GREEKS) {
    const head = [g.name.toLowerCase(), g.readoutUnit].filter(Boolean).join(' ');
    check(`readout header ${g.key}`, `${head} · S = …` === want[g.key], head);
  }
});

// 9d. Batch 01: Short Call, Long Put, Short Put (../greeklab-specs/history/batch-01-single-options.md, C.1).
section('batch 01: put reference values, short positions, markers, exposure tags', () => {
  // Put reference values at S = K = 100, tau = 0.25, sigma = 0.2, r = 0.04 (rel 1e-4).
  const relNear = (name, got, want) => check(name, Math.abs(got - want) <= 1e-4 * Math.abs(want), `got ${got}, want ${want}`);
  const gp = greeks('put', 100, 100, 0.25, 0.2, 0.04);
  const gc = greeks('call', 100, 100, 0.25, 0.2, 0.04);
  relNear('put price', price('put', 100, 100, 0.25, 0.2, 0.04), 3.4902);
  relNear('put delta', gp.delta, -0.440382);
  relNear('put theta (per year)', gp.theta, -5.988449);
  relNear('put rho', gp.rho, -11.882113);
  for (const k of ['gamma', 'vega', 'vanna', 'volga', 'charm', 'veta', 'speed']) near(`put ${k} equals the call's`, gp[k], gc[k], 1e-12);

  // Short positions: every Greek is minus the long one's, on the grid.
  const one = (type, side) => ({ legs: [{ type, side, K: 100, T: 1, qty: 1 }] });
  for (const { S, tau, sigma } of grid()) {
    for (const type of TYPES) {
      const short = strategyGreeks(withParams(one(type, -1), [100], tau), S, sigma, r);
      const g = greeks(type, S, 100, tau, sigma, r);
      for (const x of GREEKS) near(`short ${type} ${x.key} = -${type} S=${S} tau=${tau} sigma=${sigma}`, short[x.key], -g[x.key], 1e-12 * (1 + Math.abs(g[x.key])));
    }
  }

  // Plot markers from the legs, at the reference legs (sigma 20%, r 4%).
  const ref = (type, side) => ({ legs: [{ type, side, K: 100, T: 0.25, qty: 1 }] });
  const marks = (st) => {
    const prem = strategyPrice(st, 100, 0.2, 0.04, 0);
    return { be: breakevens(st, prem), loss: maxLoss(st, prem), gain: maxGain(st, prem) };
  };
  const sc = marks(ref('call', -1)), lp = marks(ref('put', +1)), sp = marks(ref('put', -1));
  check('short call: one breakeven', sc.be.length === 1); near('short call breakeven K + C0', sc.be[0], 104.4852, 1e-4);
  check('short call: unlimited loss', sc.loss === Infinity); near('short call max gain C0', sc.gain, 4.4852, 1e-4);
  check('long put: one breakeven', lp.be.length === 1); near('long put breakeven K - P0', lp.be[0], 96.5098, 1e-4);
  near('long put max loss P0', lp.loss, 3.4902, 1e-4); near('long put max gain K - P0', lp.gain, 96.5098, 1e-4);
  check('short put: one breakeven', sp.be.length === 1); near('short put breakeven K - P0', sp.be[0], 96.5098, 1e-4);
  near('short put max loss K - P0', sp.loss, 96.5098, 1e-4); near('short put max gain P0', sp.gain, 3.4902, 1e-4);

  // Exposure tags, from the live legs.
  const want = {
    delta: ['short', 'short', 'long'],
    gamma: ['short', 'long', 'short'],
    vega: ['short', 'long', 'short'],
    theta: ['long', 'short, long deep ITM', 'long, short deep ITM'],
    rho: ['short', 'short', 'long'],
    vanna: ['short OTM, long ITM', 'long ITM, short OTM', 'short ITM, long OTM'],
    volga: ['short', 'long', 'short'],
    charm: ['long OTM, short ITM', 'short ITM, long OTM', 'long ITM, short OTM'],
    veta: ['long', 'short', 'long'],
    speed: ['short OTM, long ITM', 'long ITM, short OTM', 'short ITM, long OTM'],
  };
  const live = ['short-call', 'long-put', 'short-put'].map((slug) => CATALOGUE.find((e) => e.slug === slug));
  check('batch 01 strategies are live', live.every((e) => e && e.live && e.strategy));
  for (const [k, w] of Object.entries(want)) {
    live.forEach((e, i) => {
      const got = exposureTags(e.strategy, k).map((t) => t.text).join(', ');
      check(`${e.slug} ${k}: ${w[i]}`, got === w[i], got);
    });
  }
  // Mixed zones split at the 3M zero crossing (fix 08): Sign cells of the put thetas.
  const signCell = (e, k) => { const r = exposureSign(e.strategy, k); return r.parts.map((x) => (x.zone ? `${x.sign} ${x.zone}` : x.sign)).join(r.sep); };
  check('long put theta Sign: − · + deep ITM', signCell(live[1], 'theta') === '− · + deep ITM', signCell(live[1], 'theta'));
  check('short put theta Sign: + · − deep ITM', signCell(live[2], 'theta') === '+ · − deep ITM', signCell(live[2], 'theta'));
});

// 9e. Batch 02 engine (B.6): stock legs, one strike value per distinct strike, plot
// centre, expiry markers with a stock leg.
section('batch 02 engine: stock legs, withParams per strike, centre, markers with stock', () => {
  // A stock leg adds its quantity to delta and nothing to the other nine Greeks.
  for (const { S, tau, sigma } of grid()) {
    for (const type of TYPES) {
      for (const qty of [1, 3]) {
        const opt = { legs: [{ type, side: -1, K: 100, T: tau, qty: 1 }] };
        const a = strategyGreeks({ ...opt, stock: qty }, S, sigma, r);
        const b = strategyGreeks(opt, S, sigma, r);
        for (const g of GREEKS) near(`stock ${qty} ${type} ${g.key} S=${S} tau=${tau} sigma=${sigma}`, a[g.key] - b[g.key], g.key === 'delta' ? qty : 0, 1e-12 * (1 + Math.abs(b[g.key])));
      }
    }
  }
  // withParams: each leg takes the strike at the index of its reference strike.
  const leg = (type, side, K, T = 0.25) => ({ type, side, K, T, qty: 1 });
  const spread = { legs: [leg('call', +1, 95), leg('call', -1, 105)] };
  const w = withParams(spread, [90, 110], 0.5);
  check('withParams spread [90, 110]', w.legs.map((L) => L.K).join() === '90,110' && w.legs.every((L) => L.T === 0.5) && spread.legs[0].K === 95, JSON.stringify(w.legs));
  const single = { legs: [leg('put', +1, 100)] };
  check('withParams single [120]', withParams(single, [120], 0.25).legs[0].K === 120);
  const collar = { stock: 1, legs: [leg('put', +1, 95), leg('call', -1, 105)] };
  const wc = withParams(collar, [80, 120], 0.25);
  check('withParams keeps stock and leg order', wc.stock === 1 && wc.legs[0].type === 'put' && wc.legs[0].K === 80 && wc.legs[1].K === 120);
  const straddle = { legs: [leg('call', +1, 100), leg('put', +1, 100)] };
  check('withParams: legs on one strike move together', withParams(straddle, [110], 0.25).legs.every((L) => L.K === 110));
  check('strikesOf', strikesOf({ legs: [leg('call', -1, 105), leg('call', +1, 95)] }).join() === '95,105');
  check('centreOf: midpoint, or the strike', centreOf(spread) === 100 && centreOf({ legs: [leg('call', -1, 105)] }) === 105);
  check('REF_SPOT', REF_SPOT === 100);
  // Breakevens, max loss and max gain with a stock leg (D.1, rel 1e-4 at 4 decimals).
  const marks = (st) => {
    const prem = strategyPrice(st, 100, 0.2, 0.04, 0);
    return { prem, be: breakevens(st, prem), loss: maxLoss(st, prem), gain: maxGain(st, prem) };
  };
  const cc = marks({ stock: 1, legs: [leg('call', -1, 105)] });
  near('covered call value', cc.prem, 97.609123, 1e-6);
  check('covered call: one breakeven', cc.be.length === 1, JSON.stringify(cc.be));
  near('covered call breakeven', cc.be[0], 97.6091, 1e-4);
  near('covered call max loss', cc.loss, 97.6091, 1e-4);
  near('covered call max gain', cc.gain, 7.3909, 1e-4);
  const pp = marks({ stock: 1, legs: [leg('put', +1, 95)] });
  near('protective put value', pp.prem, 101.600605, 1e-6);
  check('protective put: one breakeven', pp.be.length === 1, JSON.stringify(pp.be));
  near('protective put breakeven', pp.be[0], 101.6006, 1e-4);
  near('protective put max loss', pp.loss, 6.6006, 1e-4);
  check('protective put max gain unlimited', pp.gain === Infinity);
});

// 9f. Batch 02 strategies (../greeklab-specs/history/batch-02-options-with-stock-and-verticals.md, Part D), at
// S = S0 = 100, tau = 0.25, sigma = 0.2, r = 0.04 and the legs of C.0: value at inception,
// breakevens, max loss and max gain (D.1), Greeks in raw units (D.2, GREEKS order), parity
// twins (D.3) and exposure tags (D.4).
const B2 = {
  'covered-call': {
    legs: [['call', -1, 105]], stock: 1,
    value: 97.609123, be: [97.6091], loss: 97.6091, gain: 7.3909,
    greeks: [0.632281, -0.037681, -18.840253, 8.911341, -8.595247, -0.825018, -13.938743, 0.480729, 45.802465, -0.000896],
    twin: { legs: [['put', -1, 105]], bond: 105 },
    tags: {
      delta: 'long', gamma: 'short', vega: 'short', theta: 'long', rho: 'short', vanna: 'short OTM, long ITM',
      volga: 'short', charm: 'long OTM, short ITM', veta: 'long', speed: 'short OTM, long ITM',
    },
  },
  'protective-put': {
    legs: [['put', +1, 95]], stock: 1,
    value: 101.600605, be: [101.6006], loss: 6.6006, gain: Infinity,
    greeks: [0.746313, 0.032024, 16.012096, -5.326067, -6.742320, -0.901374, 29.877514, 0.232453, -39.729219, -0.002443],
    twin: { legs: [['call', +1, 95]], bond: 95 },
    tags: {
      delta: 'long', gamma: 'long', vega: 'long', theta: 'short, long deep ITM', rho: 'short', vanna: 'long ITM, short OTM',
      volga: 'long', charm: 'short ITM, long OTM', veta: 'short', speed: 'long ITM, short OTM',
    },
  },
  collar: {
    legs: [['put', +1, 95], ['call', -1, 105]], stock: 1,
    value: 99.209728, be: [99.2097], loss: 4.2097, gain: 5.7903,
    greeks: [0.378595, -0.005656, -2.828157, 3.585274, -15.337567, -1.726391, 15.938770, 0.713182, 6.073246, -0.003340],
    twin: { legs: [['call', +1, 95], ['call', -1, 105]], bond: 95 },
    tags: {
      delta: 'long', gamma: 'long below K₁, short above K₂', vega: 'long below K₁, short above K₂',
      theta: 'long far below K₁, short below K₁, long above K₁', rho: 'short',
      vanna: 'long below K₁, short K₁ to K₂, long above K₂', volga: 'long below K₁, short above K₂',
      charm: 'short below K₁, long K₁ to K₂, short above K₂', veta: 'short below K₁, long above K₂',
      speed: 'long below K₁, short K₁ to K₂, long above K₂',
    },
    // D.4 note: the Sign column shows the same zones.
    sign: { theta: '+ far below K₁ / − below K₁ / + above K₁', gamma: '+ below K₁ / − above K₂' },
  },
  'long-call-spread': {
    legs: [['call', +1, 95], ['call', -1, 105]],
    value: 5.154994, be: [100.1550], loss: 5.1550, gain: 4.8450,
    greeks: [0.378595, -0.005656, -2.828157, -0.176916, 8.176116, -1.726391, 15.938770, 0.713182, 6.073246, -0.003340],
    tags: {
      delta: 'long', gamma: 'long below K₁, short above K₂', vega: 'long below K₁, short above K₂',
      theta: 'short below K₁, long above K₂', rho: 'long, short far above K₂',
      vanna: 'long below K₁, short K₁ to K₂, long above K₂', volga: 'long below K₁, short above K₂',
      charm: 'short below K₁, long K₁ to K₂, short above K₂', veta: 'short below K₁, long above K₂',
      speed: 'long below K₁, short K₁ to K₂, long above K₂',
    },
    sign: { rho: '+ · − far above K₂', gamma: '+ below K₁ / − above K₂' },
  },
  'short-call-spread': {
    legs: [['call', -1, 95], ['call', +1, 105]],
    value: -5.154994, be: [100.1550], loss: 4.8450, gain: 5.1550,
    greeks: [-0.378595, 0.005656, 2.828157, 0.176916, -8.176116, 1.726391, -15.938770, -0.713182, -6.073246, 0.003340],
    tags: {
      delta: 'short', gamma: 'short below K₁, long above K₂', vega: 'short below K₁, long above K₂',
      theta: 'long below K₁, short above K₂', rho: 'short, long far above K₂',
      vanna: 'short below K₁, long K₁ to K₂, short above K₂', volga: 'short below K₁, long above K₂',
      charm: 'long below K₁, short K₁ to K₂, long above K₂', veta: 'long below K₁, short above K₂',
      speed: 'short below K₁, long K₁ to K₂, short above K₂',
    },
    sign: { rho: '− · + far above K₂' },
  },
  'long-put-spread': {
    legs: [['put', -1, 95], ['put', +1, 105]],
    value: 4.745504, be: [100.2545], loss: 4.7455, gain: 5.2545,
    greeks: [-0.378595, 0.005656, 2.828157, 0.572936, -10.651241, 1.726391, -15.938770, -0.713182, -6.073246, 0.003340],
    twin: { legs: [['call', -1, 95], ['call', +1, 105]], bond: 10 },
    tags: {
      delta: 'short', gamma: 'short below K₁, long above K₂', vega: 'short below K₁, long above K₂',
      theta: 'long below K₁, short above K₂', rho: 'short',
      vanna: 'short below K₁, long K₁ to K₂, short above K₂', volga: 'short below K₁, long above K₂',
      charm: 'long below K₁, short K₁ to K₂, long above K₂', veta: 'long below K₁, short above K₂',
      speed: 'short below K₁, long K₁ to K₂, short above K₂',
    },
  },
  'short-put-spread': {
    legs: [['put', +1, 95], ['put', -1, 105]],
    value: -4.745504, be: [100.2545], loss: 5.2545, gain: 4.7455,
    greeks: [0.378595, -0.005656, -2.828157, -0.572936, 10.651241, -1.726391, 15.938770, 0.713182, 6.073246, -0.003340],
    twin: { legs: [['call', +1, 95], ['call', -1, 105]], bond: -10 },
    tags: {
      delta: 'long', gamma: 'long below K₁, short above K₂', vega: 'long below K₁, short above K₂',
      theta: 'short below K₁, long above K₂', rho: 'long',
      vanna: 'long below K₁, short K₁ to K₂, long above K₂', volga: 'long below K₁, short above K₂',
      charm: 'short below K₁, long K₁ to K₂, short above K₂', veta: 'short below K₁, long above K₂',
      speed: 'long below K₁, short K₁ to K₂, long above K₂',
    },
  },
};

// One live strategy against its Part D entry: legs (C.0), value at inception, breakevens,
// max loss and max gain (D.1), Greeks at S = 100 (D.2), parity twin plus bond and mirror on
// the test grid (D.3), exposure tags and Sign cells (D.4). Legs rows: [type, side, K, qty = 1].
const relNear = (name, got, want) => check(name, Math.abs(got - want) <= 1e-4 * Math.abs(want) + 1e-6, `got ${got}, want ${want}`);
const legsOf = (rows) => rows.map(([type, side, K, qty = 1, T = 0.25, extra = {}]) => ({ type, side, K, T, qty, ...extra }));
function checkStrategy(slug, w) {
  const rel = relNear;
  const e = CATALOGUE.find((x) => x.slug === slug);
  check(`${slug} is live`, e && e.live && e.strategy);
  if (!e?.strategy) return;
  const st = e.strategy;
  check(`${slug} legs (C.0)`, JSON.stringify(st.legs) === JSON.stringify(legsOf(w.legs)) && (st.stock || 0) === (w.stock || 0), JSON.stringify(st));
  // D.1
  const v = strategyPrice(st, 100, 0.2, 0.04, 0);
  rel(`${slug} value at inception`, v, w.value);
  const be = breakevens(st, v);
  check(`${slug} breakevens: ${w.be.length}`, be.length === w.be.length, JSON.stringify(be));
  be.forEach((b, i) => rel(`${slug} breakeven ${i + 1}`, b, w.be[i]));
  const loss = maxLoss(st, v);
  const gain = maxGain(st, v);
  if (w.loss === Infinity) check(`${slug} max loss unlimited`, loss === Infinity); else rel(`${slug} max loss`, loss, w.loss);
  if (w.gain === Infinity) check(`${slug} max gain unlimited`, gain === Infinity); else rel(`${slug} max gain`, gain, w.gain);
  // D.2
  const g = strategyGreeks(st, 100, 0.2, 0.04);
  GREEKS.forEach((x, i) => rel(`${slug} ${x.key} at S = 100`, g[x.key], w.greeks[i]));
  // D.3: position = twin + bond paying B, on the grid: value differs by B e^{-r tau}, theta
  // by r B e^{-r tau}, rho by -tau B e^{-r tau}; every other Greek is equal.
  if (w.twin) {
    const twin = { legs: legsOf(w.twin.legs), stock: w.twin.stock };
    // Bonds paying B at the near expiry plus dt: [[B, dt], ...] (one bond: w.twin.bond).
    const bonds = w.twin.bonds || [[w.twin.bond, 0]];
    for (const { S, tau, sigma } of grid()) {
      const a = withParams(st, strikesOf(st), tau);
      const b = withParams(twin, strikesOf(twin), tau);
      const pv = bonds.map(([B, dt]) => [B * Math.exp(-r * (tau + dt)), tau + dt]);
      const df = pv.reduce((s, [x]) => s + x, 0);
      const at = `S=${S} tau=${tau} sigma=${sigma}`;
      near(`${slug} twin value ${at}`, strategyPrice(a, S, sigma, r) - strategyPrice(b, S, sigma, r), df, 1e-12);
      const ga = strategyGreeks(a, S, sigma, r);
      const gb = strategyGreeks(b, S, sigma, r);
      const bond = { theta: r * df, rho: pv.reduce((s, [x, T]) => s - T * x, 0) };
      for (const x of GREEKS) near(`${slug} twin ${x.key} ${at}`, ga[x.key] - gb[x.key], bond[x.key] || 0, 1e-12);
    }
  }
  // D.4
  for (const x of GREEKS) {
    const got = exposureTags(st, x.key).map((t) => t.text).join(', ');
    check(`${slug} ${x.key}: ${w.tags[x.key]}`, got === w.tags[x.key], got);
  }
  for (const [k, want] of Object.entries(w.sign || {})) {
    const es = exposureSign(st, k);
    const got = es.parts.map((z) => (z.zone ? `${z.sign} ${z.zone}` : z.sign)).join(es.sep);
    check(`${slug} ${k} Sign: ${want}`, got === want, got);
  }
  // D.3: a mirror is minus another live strategy, value and every Greek.
  if (w.mirror) {
    const other = CATALOGUE.find((x) => x.slug === w.mirror).strategy;
    for (const { S, tau, sigma } of grid()) {
      const a = withParams(st, strikesOf(st), tau);
      const b = withParams(other, strikesOf(other), tau);
      const at = `S=${S} tau=${tau} sigma=${sigma}`;
      near(`${slug} = −${w.mirror} value ${at}`, strategyPrice(a, S, sigma, r) + strategyPrice(b, S, sigma, r), 0, 1e-12);
      const ga = strategyGreeks(a, S, sigma, r);
      const gb = strategyGreeks(b, S, sigma, r);
      for (const x of GREEKS) near(`${slug} = −${w.mirror} ${x.key} ${at}`, ga[x.key] + gb[x.key], 0, 1e-12);
    }
  }
}

section('batch 02 strategies: legs, value, markers, Greeks, parity twins, exposure tags', () => {
  const rel = relNear;
  const premium = (slug) => strategyPrice(CATALOGUE.find((x) => x.slug === slug).strategy, 100, 0.2, 0.04, 0);
  near('long call spread + long put spread debits = 10 e^{-0.01}', premium('long-call-spread') + premium('long-put-spread'), 10 * Math.exp(-0.01), 1e-12);
  rel('10 e^{-0.01}', 10 * Math.exp(-0.01), 9.900498);
  for (const [slug, w] of Object.entries(B2)) checkStrategy(slug, w);
});

// 9g. Batch 03 strategies (../greeklab-specs/history/batch-03-ratios-straddles-strangles.md, Part D), same checks.
// Backspreads and short positions: D.2 is minus their counterpart's row, D.4 their tags with
// long and short swapped (zones unchanged), and D.3 checks them as mirrors.
const swapTags = (tags) => Object.fromEntries(Object.entries(tags).map(([k, t]) =>
  [k, t.replace(/\b(long|short)\b/g, (x) => (x === 'long' ? 'short' : 'long'))]));
const B3 = {};
const mirrorOf = (slug, w, extra) => ({
  ...extra, value: -w.value, be: w.be, loss: w.gain, gain: w.loss,
  greeks: w.greeks.map((x) => -x), tags: swapTags(w.tags), mirror: slug,
});

B3['call-ratio-spread'] = {
  legs: [['call', +1, 95], ['call', -1, 105, 2]],
  value: 2.764117, be: [97.7641, 112.2359], loss: Infinity, gain: 7.2359,
  greeks: [0.010876, -0.043337, -21.668411, 8.734425, -0.419131, -2.551409, 2.000027, 1.193911, 51.875711, -0.004236],
  tags: {
    delta: 'long below K₂, short above K₂', gamma: 'long below K₁, short above K₁', vega: 'long below K₁, short above K₁',
    theta: 'short below K₁, long above K₁', rho: 'long below K₂, short above K₂',
    vanna: 'long below K₁, short K₁ to K₂, long above K₂', volga: 'long below K₁, short above K₂',
    charm: 'short below K₁, long K₁ to K₂, short above K₂', veta: 'short below K₁, long above K₁',
    speed: 'long below K₁, short K₁ to K₂, long above K₂',
  },
};

B3['call-backspread'] = mirrorOf('call-ratio-spread', B3['call-ratio-spread'], { legs: [['call', -1, 95], ['call', +1, 105, 2]] });

B3['put-ratio-spread'] = {
  legs: [['put', -1, 95, 2], ['put', +1, 105]],
  value: 3.144899, be: [88.1449, 101.8551], loss: 88.1449, gain: 6.8551,
  greeks: [-0.124908, -0.026368, -13.183938, 5.899003, -3.908921, 2.627765, -45.816284, -0.945635, 33.655973, 0.005783],
  tags: {
    delta: 'long below K₁, short above K₁', gamma: 'short below K₂, long above K₂', vega: 'short below K₂, long above K₂',
    theta: 'short far below K₁, long below K₂, short above K₂', rho: 'long below K₁, short above K₁',
    vanna: 'short below K₁, long K₁ to K₂, short above K₂', volga: 'short below K₁, long above K₂',
    charm: 'long below K₁, short K₁ to K₂, long above K₂', veta: 'long below K₂, short above K₂',
    speed: 'short below K₁, long K₁ to K₂, short above K₂',
  },
};

B3['put-backspread'] = mirrorOf('put-ratio-spread', B3['put-ratio-spread'], { legs: [['put', +1, 95, 2], ['put', -1, 105]] });

B3['long-straddle'] = {
  legs: [['call', +1, 100], ['put', +1, 100]],
  value: 7.975456, be: [92.0245, 107.9755], loss: 7.9755, gain: Infinity,
  greeks: [0.119235, 0.078896, 39.447933, -15.937097, 0.987021, -0.197240, 1.479297, -0.236688, -77.120709, -0.001972],
  // D.3: two long calls at K, minus one share, plus a bond paying K.
  twin: { legs: [['call', +1, 100, 2]], stock: -1, bond: 100 },
  tags: {
    delta: 'short below K, long above K', gamma: 'long', vega: 'long', theta: 'short, long far below K',
    rho: 'short below K, long above K', vanna: 'long below K, short above K', volga: 'long',
    charm: 'short below K, long above K', veta: 'short', speed: 'long below K, short above K',
  },
  sign: { theta: '− · + far below K', delta: '− below K / + above K' },
};

B3['short-straddle'] = mirrorOf('long-straddle', B3['long-straddle'], { legs: [['call', -1, 100], ['put', -1, 100]], twin: null, sign: null });

B3['long-strangle'] = {
  legs: [['put', +1, 95], ['call', +1, 105]],
  value: 3.991482, be: [91.0085, 108.9915], loss: 3.9915, gain: Infinity,
  greeks: [0.114032, 0.069705, 34.852349, -14.237408, 1.852927, -0.076356, 43.816257, -0.248276, -85.531684, -0.001547],
  tags: {
    delta: 'short below K₁, long above K₂', gamma: 'long', vega: 'long', theta: 'short, long far below K₁',
    rho: 'short below K₁, long above K₂', vanna: 'long below K₁, short above K₂', volga: 'long',
    charm: 'short below K₁, long above K₂', veta: 'short', speed: 'long below K₁, short above K₂',
  },
};

B3['short-strangle'] = mirrorOf('long-strangle', B3['long-strangle'], { legs: [['put', -1, 95], ['call', -1, 105]] });

B3['long-guts'] = {
  legs: [['call', +1, 95], ['put', +1, 105]],
  value: 13.891980, be: [91.1080, 108.8920], loss: 3.8920, gain: Infinity,
  greeks: [0.114032, 0.069705, 34.852349, -13.841388, -0.622197, -0.076356, 43.816257, -0.248276, -85.531684, -0.001547],
  twin: { legs: [['put', +1, 95], ['call', +1, 105]], bond: 10 },
  tags: {
    delta: 'short below K₁, long above K₂', gamma: 'long', vega: 'long', theta: 'short, long far below K₁',
    rho: 'short below K₁, long above K₂', vanna: 'long below K₁, short above K₂', volga: 'long',
    charm: 'short below K₁, long above K₂', veta: 'short', speed: 'long below K₁, short above K₂',
  },
};

B3['short-guts'] = mirrorOf('long-guts', B3['long-guts'], { legs: [['call', -1, 95], ['put', -1, 105]], twin: null });

section('batch 03 strategies: legs, value, markers, Greeks, mirrors, parity twins, exposure tags', () => {
  for (const [slug, w] of Object.entries(B3)) checkStrategy(slug, w);
  const premium = (slug) => strategyPrice(CATALOGUE.find((x) => x.slug === slug).strategy, 100, 0.2, 0.04, 0);
  near('long guts − long strangle = 10 e^{-0.01}', premium('long-guts') - premium('long-strangle'), 10 * Math.exp(-0.01), 1e-12);
});

// 9k. Batch 04 strategies (../greeklab-specs/batch-04-explore-complete.md, Part D), same
// checks as batches 02 and 03.
const B4 = {};

// 9h. Batch 04 engine, B1 (../greeklab-specs/batch-04-explore-complete.md): up to four
// strikes, and Greeks identically zero.
section('batch 04 engine: three and four strikes, zero Greeks', () => {
  const leg = (type, side, K, qty = 1, T = 0.25) => ({ type, side, K, T, qty });
  const fly = { legs: [leg('call', +1, 95), leg('call', -1, 100, 2), leg('call', +1, 105)] };
  const w3 = withParams(fly, [90, 100, 115], 0.25);
  check('withParams three strikes', w3.legs.map((L) => L.K).join() === '90,100,115' && w3.legs[1].qty === 2, JSON.stringify(w3.legs));
  const condor = { legs: [leg('put', -1, 90), leg('put', +1, 95), leg('call', +1, 105), leg('call', -1, 110)] };
  const w4 = withParams(condor, [80, 92, 108, 120], 0.25);
  check('withParams four strikes', w4.legs.map((L) => L.K).join() === '80,92,108,120' && w4.legs.map((L) => L.type).join() === 'put,put,call,call', JSON.stringify(w4.legs));
  check('centre of four strikes', centreOf(condor) === 100);
  const text = (st, k) => exposureTags(st, k).map((t) => t.text).join(', ');
  check('four-strike zones are named K₁ to K₄', /K₄/.test(text(condor, 'gamma')), text(condor, 'gamma'));
  // A synthetic forward: delta 1, theta and rho of the bond, every other Greek zero.
  const synthetic = { legs: [leg('call', +1, 100), leg('put', -1, 100)] };
  const want = { delta: 'long', gamma: 'zero', vega: 'zero', theta: 'short', rho: 'long', vanna: 'zero', volga: 'zero', charm: 'zero', veta: 'zero', speed: 'zero' };
  for (const g of GREEKS) check(`synthetic ${g.key}: ${want[g.key]}`, text(synthetic, g.key) === want[g.key], text(synthetic, g.key));
  const zs = exposureSign(synthetic, 'gamma');
  check('synthetic gamma Sign: 0', zs.parts.length === 1 && zs.parts[0].sign === '0' && zs.parts[0].zone === null);
  // No live page of batches 01 to 03 has a zero Greek (the autocalls have no legs).
  for (const e of CATALOGUE.filter((x) => x.live && !x.strategy.autocall)) {
    if (e.slug === 'long-synthetic' || e.slug === 'short-synthetic') continue;
    check(`${e.slug}: no zero Greek`, GREEKS.every((g) => !isZeroGreek(e.strategy, g.key)));
  }
});

// 9i. Batch 04 engine, B2: legs that expire on different dates.
section('batch 04 engine: several expiries (T shift, value at the near expiry, markers)', () => {
  const leg = (type, side, K, T) => ({ type, side, K, T, qty: 1 });
  const cal = { legs: [leg('call', -1, 100, 0.25), leg('call', +1, 100, 0.5)] };
  check('calendar has several expiries', severalExpiries(cal) && !severalExpiries(LONG_CALL));
  const w = withParams(cal, [100], 0.1);
  check('withParams shifts every maturity by T − T0', Math.abs(w.legs[0].T - 0.1) < 1e-15 && Math.abs(w.legs[1].T - 0.35) < 1e-15, JSON.stringify(w.legs));
  // Value at the near expiry: the near call pays its payoff, the far call has 0.25 left.
  for (const S of [80, 100, 120]) {
    near(`calendar value at T1, S=${S}`, valueAtFirstExpiry(cal, S, 0.2, 0.04), price('call', S, 100, 0.25, 0.2, 0.04) - Math.max(S - 100, 0), 1e-12);
  }
  // One expiry: the payoff, unchanged.
  for (const S of [80, 100, 120]) near(`one expiry: payoff, S=${S}`, valueAtFirstExpiry(LONG_CALL, S, 0.2, 0.04), Math.max(S - 100, 0), 0);
  // Markers at the near expiry (D.1, breakevens to 1e-3).
  const D0 = strategyPrice(cal, 100, 0.2, 0.04);
  near('calendar debit', D0, 2.141842, 1e-6);
  const be = breakevens(cal, D0, 0.2, 0.04);
  check('calendar: two breakevens', be.length === 2 && Math.abs(be[0] - 94.8629) < 1e-3 && Math.abs(be[1] - 107.7255) < 1e-3, JSON.stringify(be));
  near('calendar max loss = debit', maxLoss(cal, D0, 0.2, 0.04), D0, 1e-9);
  near('calendar max gain C(K, K, 0.25) − D0', maxGain(cal, D0, 0.2, 0.04), price('call', 100, 100, 0.25, 0.2, 0.04) - D0, 1e-9);
});

// 9j. Batch 04 engine, B3: digital, barrier and Asian legs. Every Greek against central
// finite differences of the price function, Richardson-extrapolated (second- and
// third-order Greeks too), on S 80 to 125, tau 0.05 to 1, sigma 15% and 30%, r 2% and 6%.
section('batch 04 engine: digital, barrier and Asian Greeks against finite differences', () => {
  const rich = (D, h) => (4 * D(h / 2) - D(h)) / 3;
  const d1 = (f, x, h) => rich((h) => (f(x + h) - f(x - h)) / (2 * h), h);
  const d2 = (f, x, h) => rich((h) => (f(x + h) - 2 * f(x) + f(x - h)) / (h * h), h);
  const d3 = (f, x, h) => rich((h) => (f(x + 2 * h) - 2 * f(x + h) + 2 * f(x - h) - f(x - 2 * h)) / (2 * h ** 3), h);
  const dxy = (f, x, y, h, k) => rich((s) => (f(x + s * h, y + s * k) - f(x + s * h, y - s * k) - f(x - s * h, y + s * k) + f(x - s * h, y - s * k)) / (4 * s * s * h * k), 1);
  // Barriers (batch 05, B3): the 16 cases, levels away from the tested spots (80 to 125) so
  // every point is alive: down barrier 70 with K = 100 (H < K) or 60 (H > K), up barrier 140
  // with K = 100 (H > K) or 150 (H < K).
  const products = {
    'digital call': [(S, t, v, q) => digitalPrice('call', S, 100, t, v, q, 10), (S, t, v, q) => digitalGreeks('call', S, 100, t, v, q, 10)],
    'digital put': [(S, t, v, q) => digitalPrice('put', S, 100, t, v, q, 10), (S, t, v, q) => digitalGreeks('put', S, 100, t, v, q, 10)],
    'asian call': [(S, t, v, q) => asianPrice(S, 100, t, v, q), (S, t, v, q) => asianGreeks(S, 100, t, v, q)],
    // Batch 07: the geometric Asian put, same tolerances as the call.
    'asian put': [(S, t, v, q) => asianPrice(S, 100, t, v, q, 'put'), (S, t, v, q) => asianGreeks(S, 100, t, v, q, 'put')],
  };
  for (const type of ['call', 'put']) for (const knock of ['out', 'in']) for (const [dir, H, Ks] of [['down', 70, [100, 60]], ['up', 140, [100, 150]]]) {
    for (const K of Ks) {
      products[`${dir}-and-${knock} ${type} K=${K} H=${H}`] = [
        (S, t, v, q) => barrierPrice(type, S, K, H, t, v, q, dir, knock), (S, t, v, q) => barrierGreeks(type, S, K, H, t, v, q, dir, knock)];
    }
  }
  for (const [name, [V, G]] of Object.entries(products)) {
    for (const S of [80, 92, 100, 110, 125]) for (const tau of [0.05, 0.25, 1]) for (const sigma of [0.15, 0.3]) for (const rr of [0.02, 0.06]) {
      const g = G(S, tau, sigma, rr);
      const hS = 2e-3 * S;
      const hv = 2e-3;
      const ht = Math.min(1e-3, tau / 20);
      const hr = 1e-3;
      // dV/dt = -dV/dtau.
      const fd = {
        delta: d1((x) => V(x, tau, sigma, rr), S, hS),
        gamma: d2((x) => V(x, tau, sigma, rr), S, hS),
        speed: d3((x) => V(x, tau, sigma, rr), S, hS),
        vega: d1((x) => V(S, tau, x, rr), sigma, hv),
        volga: d2((x) => V(S, tau, x, rr), sigma, hv),
        theta: -d1((x) => V(S, x, sigma, rr), tau, ht),
        rho: d1((x) => V(S, tau, sigma, x), rr, hr),
        vanna: dxy((x, y) => V(x, tau, y, rr), S, sigma, hS, hv),
        charm: -dxy((x, y) => V(x, y, sigma, rr), S, tau, hS, ht),
        veta: -dxy((x, y) => V(S, y, x, rr), sigma, tau, hv, ht),
      };
      const scale = 1e-6 * (1 + Math.abs(V(S, tau, sigma, rr)));
      for (const k of Object.keys(fd)) {
        const tol = 1e-4 * Math.abs(fd[k]) + scale;
        check(`${name} ${k} S=${S} tau=${tau} sigma=${sigma} r=${rr}`, Math.abs(g[k] - fd[k]) <= tol, `closed ${g[k]}, fd ${fd[k]}`);
      }
    }
  }
  // Reference values at S = K = 100, tau = 0.25, sigma = 0.2, r = 0.04 (D.1, D.2).
  const rel = (name, got, want) => check(name, Math.abs(got - want) <= 1e-4 * Math.abs(want) + 1e-6, `got ${got}, want ${want}`);
  const ref = {
    'digital call': [digitalPrice('call', 100, 100, 0.25, 0.2, 0.04, 10), digitalGreeks('call', 100, 100, 0.25, 0.2, 0.04, 10), 5.147653,
      [0.394479, -0.005917, -2.958595, -0.188573, 8.575070, -1.957604, 19.613019, 0.806710, 5.784053, -0.003797]],
    'asian call': [asianPrice(100, 100, 0.25, 0.2, 0.04), asianGreeks(100, 100, 0.25, 0.2, 0.04), 2.497456,
      [0.537097, 0.068347, 10.943616, -5.351742, 6.089348, -0.146866, -1.795138, -0.067206, -20.437700, -0.001880]],
  };
  // Batch 05, D.1 and D.2: the eight barrier pages (K = 100, H = 90 down, 110 up).
  const D2 = {
    'call down out': [4.418182, 0.578631, 0.034417, 17.440825, -9.021222, 12.780578, 0.390075, -49.584762, -0.321002, -13.397765, 0.000228],
    'call down in': [0.067055, -0.019013, 0.005031, 2.283142, -0.927426, 0.088556, -0.488694, 50.324411, 0.202658, -25.162590, -0.001215],
    'call up out': [0.659722, -0.014823, -0.012835, -6.859938, 2.652685, 0.570565, -0.309993, 80.075210, 0.152103, -16.281669, -0.000247],
    'call up in': [3.825515, 0.574441, 0.052283, 26.583904, -12.601333, 12.298568, 0.211373, -79.335562, -0.270447, -22.278685, -0.000739],
    'put down out': [0.795124, -0.003709, -0.014248, -6.692241, 2.896262, -1.371035, 0.783914, 45.671327, -0.283380, -8.774558, 0.001987],
    'put down in': [2.695096, -0.436673, 0.053696, 26.416208, -8.884711, -10.511078, -0.882534, -44.931679, 0.165037, -29.785797, -0.002973],
    'put up out': [3.389780, -0.465840, 0.034074, 16.709411, -4.815909, -11.674093, -0.665281, -54.753148, 0.095147, -11.228873, -0.001839],
    'put up in': [0.100440, 0.025458, 0.005374, 3.014556, -1.172539, -0.208020, 0.566662, 55.492797, -0.213491, -27.331481, 0.000853],
  };
  for (const [name, [wv, ...wg]] of Object.entries(D2)) {
    const [type, dir, knock] = name.split(' ');
    const H = dir === 'down' ? 90 : 110;
    ref[`${dir}-and-${knock} ${type}`] = [barrierPrice(type, 100, 100, H, 0.25, 0.2, 0.04, dir, knock), barrierGreeks(type, 100, 100, H, 0.25, 0.2, 0.04, dir, knock), wv, wg];
  }
  for (const [name, [v, g, wv, wg]] of Object.entries(ref)) {
    rel(`${name} price`, v, wv);
    GREEKS.forEach((x, i) => rel(`${name} ${x.key}`, g[x.key], wg[i]));
  }
  // Digital put + digital call = Q e^{-r tau}; a barrier leg is worth 0 at the barrier and
  // beyond it, with every Greek 0; as H -> 0 the barrier call tends to the call.
  for (const { S, tau, sigma } of grid()) {
    near(`digital put + call = Q e^{-r tau} S=${S} tau=${tau}`, digitalPrice('put', S, 100, tau, sigma, r, 10) + digitalPrice('call', S, 100, tau, sigma, r, 10), 10 * Math.exp(-r * tau), 1e-12);
  }
  // Batch 07: geometric Asian put-call parity, C - P = S e^{-q tau} - K e^{-r tau} with
  // q = (r + sigma^2/6)/2, and the put's value at expiry, (K - S)^+.
  for (const S of [60, 90, 100, 110, 150]) for (const K of [80, 100, 120]) for (const tau of [0.02, 0.25, 1, 3]) for (const sigma of [0.05, 0.2, 0.6]) for (const rr of [0, 0.04, 0.1]) {
    const q = 0.5 * (rr + (sigma * sigma) / 6);
    near(`Asian parity S=${S} K=${K} tau=${tau} sigma=${sigma} r=${rr}`, asianPrice(S, K, tau, sigma, rr) - asianPrice(S, K, tau, sigma, rr, 'put'), S * Math.exp(-q * tau) - K * Math.exp(-rr * tau), 1e-10);
  }
  for (const S of [80, 95, 100, 105, 120]) {
    check(`Asian put at expiry S=${S}: (K - S)^+`, asianPrice(S, 100, 0, 0.2, 0.04, 'put') === Math.max(100 - S, 0));
    // Off the strike the value tends to (K - S)^+; at the strike it vanishes like sqrt(tau).
    if (S !== 100) near(`Asian put as tau -> 0, S=${S}`, asianPrice(S, 100, 1e-9, 0.2, 0.04, 'put'), Math.max(100 - S, 0), 1e-6);
    else check('Asian put at the strike as tau -> 0: of order sqrt(tau)', asianPrice(S, 100, 1e-9, 0.2, 0.04, 'put') < S * 0.2 * Math.sqrt(1e-9));
  }
  check('Asian put at expiry: delta -1 below K, 0 above', asianGreeks(90, 100, 0, 0.2, 0.04, 'put').delta === -1 && asianGreeks(110, 100, 0, 0.2, 0.04, 'put').delta === 0);

  near('barrier call at S = H', barrierPrice('call', 90, 100, 90, 0.25, 0.2, 0.04), 0, 1e-12);
  near('barrier put at S = H', barrierPrice('put', 110, 100, 110, 0.25, 0.2, 0.04), 0, 1e-12);
  check('barrier call knocked out: every Greek 0', Object.values(barrierGreeks('call', 85, 100, 90, 0.25, 0.2, 0.04)).every((x) => x === 0));
  check('barrier put knocked out: every Greek 0', Object.values(barrierGreeks('put', 115, 100, 110, 0.25, 0.2, 0.04)).every((x) => x === 0));
  near('barrier call with H = 1 is the call', barrierPrice('call', 100, 100, 1, 0.25, 0.2, 0.04), price('call', 100, 100, 0.25, 0.2, 0.04), 1e-10);
  // Reflection: V = C(S) - (H/S)^alpha C(H^2/S), alpha = 2r/sigma^2 - 1.
  const alpha = (2 * 0.04) / 0.04 - 1;
  near('barrier call reflection', barrierPrice('call', 105, 100, 90, 0.25, 0.2, 0.04), price('call', 105, 100, 0.25, 0.2, 0.04) - (90 / 105) ** alpha * price('call', 90 * 90 / 105, 100, 0.25, 0.2, 0.04), 1e-12);

  // Batch 05, B3. Every case, H on either side of K, on a grid of live spots: in-out parity
  // to 1e-12 (price and Greeks); knocked out: the knock-out 0 with every Greek 0, the
  // knock-in the vanilla; the four degenerate cases exactly 0 or exactly the vanilla.
  const cases = [];
  for (const type of ['call', 'put']) for (const [dir, H, Ks] of [['down', 90, [100, 80]], ['up', 110, [100, 120]]]) for (const K of Ks) cases.push({ type, dir, H, K });
  for (const { type, dir, H, K } of cases) {
    const id = `${type} ${dir} K=${K} H=${H}`;
    const liveSpots = dir === 'down' ? [91, 95, 100, 105, 130] : [70, 95, 100, 105, 109];
    for (const S of liveSpots) for (const tau of [0.02, 0.25, 1]) for (const sigma of [0.15, 0.3]) {
      const out = barrierPrice(type, S, K, H, tau, sigma, r, dir, 'out');
      const inn = barrierPrice(type, S, K, H, tau, sigma, r, dir, 'in');
      near(`parity ${id} S=${S} tau=${tau} sigma=${sigma}`, out + inn, price(type, S, K, tau, sigma, r), 1e-12);
      const go = barrierGreeks(type, S, K, H, tau, sigma, r, dir, 'out');
      const gi = barrierGreeks(type, S, K, H, tau, sigma, r, dir, 'in');
      const gv = greeks(type, S, K, tau, sigma, r);
      for (const x of GREEKS) near(`parity ${id} ${x.key} S=${S} tau=${tau} sigma=${sigma}`, go[x.key] + gi[x.key], gv[x.key], 1e-12 * (1 + Math.abs(gv[x.key])));
    }
    for (const S of dir === 'down' ? [60, 89, 90] : [110, 111, 150]) {
      check(`knocked out ${id} S=${S}: 0, every Greek 0`, barrierPrice(type, S, K, H, 0.25, 0.2, r, dir, 'out') === 0 && Object.values(barrierGreeks(type, S, K, H, 0.25, 0.2, r, dir, 'out')).every((x) => x === 0));
      check(`knocked in ${id} S=${S}: the vanilla`, barrierPrice(type, S, K, H, 0.25, 0.2, r, dir, 'in') === price(type, S, K, 0.25, 0.2, r));
    }
    const degenerate = (type === 'call' && dir === 'up' && H < K) || (type === 'put' && dir === 'down' && H > K);
    if (degenerate) for (const S of liveSpots) {
      check(`degenerate ${id} S=${S}: knock-out exactly 0`, barrierPrice(type, S, K, H, 0.25, 0.2, r, dir, 'out') === 0 && Object.values(barrierGreeks(type, S, K, H, 0.25, 0.2, r, dir, 'out')).every((x) => x === 0));
      check(`degenerate ${id} S=${S}: knock-in exactly the vanilla`, barrierPrice(type, S, K, H, 0.25, 0.2, r, dir, 'in') === price(type, S, K, 0.25, 0.2, r));
    }
  }
  // The live-side payoff f equals the restricted payoff at expiry (tau -> 0), so a knock-out
  // close to expiry tends to it: checked at tau = 1e-6 away from H and K (to 1e-5: the
  // strike is still discounted, r K tau = 4e-6).
  for (const { type, dir, H, K } of cases) for (const S of dir === 'down' ? [95, 120] : [70, 105]) {
    const want = (type === 'call' ? Math.max(S - K, 0) : Math.max(K - S, 0));
    near(`${type} ${dir} K=${K} H=${H} at expiry S=${S}`, barrierPrice(type, S, K, H, 1e-6, 0.2, r, dir, 'out'), want, 1e-5);
  }
  // Large reflection exponents (sigma 5%, r 10%: alpha = 79, (H/S)^alpha up to 1e31) on the
  // slider ranges: every case stays between 0 and the vanilla, and delta agrees with finite
  // differences of the price (the reflected f is evaluated where nothing cancels).
  for (const type of ['call', 'put']) for (const knock of ['out', 'in']) for (const [dir, Hs] of [['down', [50, 99]], ['up', [101, 150]]]) for (const H of Hs) {
    for (const tau of [1 / 365, 0.25]) for (let S = 40; S <= 200; S *= 1.25) {
      const live = dir === 'down' ? S > H : S < H;
      if (!live) continue;
      const v = barrierPrice(type, S, 100, H, tau, 0.05, 0.1, dir, knock);
      const van = price(type, S, 100, tau, 0.05, 0.1);
      const id = `${dir}-and-${knock} ${type} H=${H} S=${S.toFixed(1)} tau=${tau.toFixed(3)} sigma 5% r 10%`;
      check(`${id}: between 0 and the vanilla`, v >= -1e-9 && v <= van + 1e-9, String(v));
      const h = 1e-3 * S;
      const fd = (barrierPrice(type, S + h, 100, H, tau, 0.05, 0.1, dir, knock) - barrierPrice(type, S - h, 100, H, tau, 0.05, 0.1, dir, knock)) / (2 * h);
      const g = barrierGreeks(type, S, 100, H, tau, 0.05, 0.1, dir, knock).delta;
      check(`${id}: delta finite, matches finite differences`, Number.isFinite(g) && Math.abs(g - fd) <= 1e-3 * (1 + Math.abs(fd)), `closed ${g}, fd ${fd}`);
    }
  }
  // D.1 markers of the eight pages (breakevens if touched for knock-ins).
  const D1 = {
    'call down out': [[104.4182], 4.4182, Infinity], 'call down in': [[100.0671], 0.0671, Infinity],
    'call up out': [[100.6597], 0.6597, 9.3403], 'call up in': [[103.8255], 3.8255, Infinity],
    'put down out': [[99.2049], 0.7951, 9.2049], 'put down in': [[97.3049], 2.6951, 97.3049],
    'put up out': [[96.6102], 3.3898, 96.6102], 'put up in': [[99.8996], 0.1004, 99.8996],
  };
  for (const [name, [be, loss, gain]] of Object.entries(D1)) {
    const [type, dir, knock] = name.split(' ');
    const st = { legs: [{ type, side: 1, K: 100, T: 0.25, qty: 1, style: 'barrier', dir, knock, H: dir === 'down' ? 90 : 110 }] };
    const v = strategyPrice(st, 100, 0.2, 0.04);
    const b = breakevens(st, v);
    check(`${name} breakevens`, b.length === be.length && b.every((x, i) => Math.abs(x - be[i]) < 1e-4), JSON.stringify(b));
    near(`${name} max loss`, maxLoss(st, v), loss, 1e-4);
    if (gain === Infinity) check(`${name} max gain unlimited`, maxGain(st, v) === Infinity); else near(`${name} max gain`, maxGain(st, v), gain, 1e-4);
  }
});

B4['long-call-butterfly'] = {
  legs: [['call', +1, 95], ['call', -1, 100, 2], ['call', +1, 105]],
  value: 0.966275, be: [95.9663, 104.0337], loss: 0.9663, gain: 4.0337,
  greeks: [-0.005203, -0.009191, -4.595584, 1.897699, -0.371656, 0.120884, 42.336959, -0.011589, -8.410974, 0.000426],
  tags: {
    delta: 'long below K₂, short above K₂', gamma: 'long below K₁, short K₁ to K₃, long above K₃',
    vega: 'long below K₁, short K₁ to K₃, long above K₃', theta: 'short below K₁, long K₁ to K₃, short above K₃',
    rho: 'long below K₂, short above K₂', vanna: 'long far below K₁, short below K₂, long above K₂, short far above K₃',
    volga: 'long far below K₁, long K₁ to K₃, short above K₃, long far above K₃',
    charm: 'short far below K₁, long below K₂, short above K₂, long far above K₃',
    veta: 'short far below K₁, long below K₁, long above K₃, short far above K₃',
    speed: 'long far below K₁, short below K₂, long above K₂, short far above K₃',
  },
};

B4['short-call-butterfly'] = mirrorOf('long-call-butterfly', B4['long-call-butterfly'], { legs: [['call', -1, 95], ['call', +1, 100, 2], ['call', -1, 105]] });

// D.3: the put butterfly is the call butterfly (bond 0).
B4['long-put-butterfly'] = { ...B4['long-call-butterfly'], legs: [['put', +1, 95], ['put', -1, 100, 2], ['put', +1, 105]], twin: { legs: [['call', +1, 95], ['call', -1, 100, 2], ['call', +1, 105]], bond: 0 } };

B4['short-put-butterfly'] = mirrorOf('long-put-butterfly', B4['long-put-butterfly'], { legs: [['put', -1, 95], ['put', +1, 100, 2], ['put', -1, 105]], twin: null });

// D.3: the short call butterfly plus a bond paying K2 - K1 = 5.
B4['long-iron-butterfly'] = {
  legs: [['put', -1, 95], ['put', +1, 100], ['call', +1, 100], ['call', -1, 105]],
  value: 3.983974, be: [96.0160, 103.9840], loss: 3.9840, gain: 1.0160,
  greeks: [0.005203, 0.009191, 4.595584, -1.699689, -0.865907, -0.120884, -42.336959, 0.011589, 8.410974, -0.000426],
  twin: { legs: [['call', -1, 95], ['call', +1, 100, 2], ['call', -1, 105]], bond: 5 },
  tags: {
    delta: 'short below K₂, long above K₂', gamma: 'short below K₁, long K₁ to K₃, short above K₃',
    vega: 'short below K₁, long K₁ to K₃, short above K₃', theta: 'long below K₁, short K₁ to K₃, long above K₃',
    rho: 'short below K₂, long above K₃, short far above K₃', vanna: 'short far below K₁, long below K₂, short above K₂, long far above K₃',
    volga: 'short far below K₁, short K₁ to K₃, long above K₃, short far above K₃',
    charm: 'long far below K₁, short below K₂, long above K₂, short far above K₃',
    veta: 'long far below K₁, short below K₁, short above K₃, long far above K₃',
    speed: 'short far below K₁, long below K₂, short above K₂, long far above K₃',
  },
};

B4['short-iron-butterfly'] = mirrorOf('long-iron-butterfly', B4['long-iron-butterfly'], { legs: [['put', +1, 95], ['put', -1, 100], ['call', -1, 100], ['call', +1, 105]], twin: null });

// D.3: a short call condor plus a bond paying K2 - K1 = 5.
B4['long-iron-condor'] = {
  legs: [['put', -1, 90], ['put', +1, 95], ['call', +1, 105], ['call', -1, 110]],
  value: 2.269585, be: [92.7304, 107.2696], loss: 2.2696, gain: 2.7304,
  greeks: [0.017445, 0.021473, 10.736413, -4.273562, -0.131270, -0.314321, -72.786159, 0.039837, 9.328380, -0.001058],
  twin: { legs: [['call', -1, 90], ['call', +1, 95], ['call', +1, 105], ['call', -1, 110]], bond: 5 },
  tags: {
    delta: 'short below K₂, long above K₃', gamma: 'short below K₁, long K₁ to K₄, short above K₄',
    vega: 'short below K₁, long K₁ to K₄, short above K₄', theta: 'long below K₁, short K₁ to K₄, long above K₄',
    rho: 'short below K₂, long above K₃, short far above K₄', vanna: 'short far below K₁, long below K₂, short above K₃, long far above K₄',
    volga: 'short far below K₁, long below K₁, short K₂ to K₃, long above K₄, short far above K₄',
    charm: 'long far below K₁, short below K₂, long above K₃, short far above K₄',
    veta: 'long below K₁, short K₁ to K₄, long above K₄',
    speed: 'short far below K₁, long below K₂, short above K₃, long far above K₄',
  },
};

B4['short-iron-condor'] = mirrorOf('long-iron-condor', B4['long-iron-condor'], { legs: [['put', +1, 90], ['put', -1, 95], ['call', -1, 105], ['call', +1, 110]], twin: null });

// D.3: one share plus a bond paying -K = -100.
B4['long-synthetic'] = {
  legs: [['call', +1, 100], ['put', -1, 100]],
  value: 0.995017, be: [100.9950], loss: 100.9950, gain: Infinity,
  greeks: [1, 0, 0, -3.960199, 24.751246, 0, 0, 0, 0, 0],
  twin: { legs: [], stock: 1, bond: -100 },
  tags: { delta: 'long', gamma: 'zero', vega: 'zero', theta: 'short', rho: 'long', vanna: 'zero', volga: 'zero', charm: 'zero', veta: 'zero', speed: 'zero' },
  sign: { gamma: '0', delta: '+' },
};

B4['short-synthetic'] = mirrorOf('long-synthetic', B4['long-synthetic'], { legs: [['call', -1, 100], ['put', +1, 100]], twin: null, sign: null });

// D.3: calls (-1 at 95, +1 at 105) plus one share plus a bond paying -95.
B4['risk-reversal'] = {
  legs: [['put', -1, 95], ['call', +1, 105]],
  value: 0.790272, be: [105.7903], loss: 95.7903, gain: Infinity,
  greeks: [0.621405, 0.005656, 2.828157, -3.585274, 15.337567, 1.726391, -15.938770, -0.713182, -6.073246, 0.003340],
  twin: { legs: [['call', -1, 95], ['call', +1, 105]], stock: 1, bond: -95 },
  tags: {
    delta: 'long', gamma: 'short below K₁, long above K₂', vega: 'short below K₁, long above K₂',
    theta: 'short far below K₁, long below K₁, short above K₁', rho: 'long',
    vanna: 'short below K₁, long K₁ to K₂, short above K₂', volga: 'short below K₁, long above K₂',
    charm: 'long below K₁, short K₁ to K₂, long above K₂', veta: 'long below K₁, short above K₂',
    speed: 'short below K₁, long K₁ to K₂, short above K₂',
  },
};

// D.3: calls (-1 at 90, +1 at 100, -1 at 110) plus one share plus a bond paying -90.
B4['seagull'] = {
  legs: [['put', -1, 90], ['call', +1, 100], ['call', -1, 110]],
  value: 2.763339, be: [102.7633], loss: 92.7633, gain: 7.2367,
  greeks: [0.463031, -0.008784, -4.391970, 0.015198, 10.884937, -0.336585, -115.862767, 0.169770, 56.299709, -0.000497],
  twin: { legs: [['call', -1, 90], ['call', +1, 100], ['call', -1, 110]], stock: 1, bond: -90 },
  tags: {
    delta: 'long', gamma: 'short', vega: 'short', theta: 'short far below K₁, long below K₁, long above K₂',
    rho: 'long, short far above K₃', vanna: 'short below K₁, long K₁ to K₂, short K₂ to K₃, long above K₃',
    volga: 'short below K₂, short above K₃', charm: 'long below K₁, short K₁ to K₂, long K₂ to K₃, short above K₃',
    veta: 'long', speed: 'short below K₁, long K₁ to K₂, short K₂ to K₃, long above K₃',
  },
};

// D.3: calls (-1 at 85, +1 at 95, -1 at 105) plus one share plus a bond paying +10.
B4['put-spread-collar'] = {
  legs: [['put', -1, 85], ['put', +1, 95], ['call', -1, 105]], stock: 1,
  value: 99.052141, be: [99.0521], loss: 89.0521, gain: 5.9479,
  greeks: [0.416528, -0.013909, -6.954684, 5.077847, -14.349837, -1.035120, -45.418097, 0.469686, 35.938899, -0.001792],
  twin: { legs: [['call', -1, 85], ['call', +1, 95], ['call', -1, 105]], stock: 1, bond: 10 },
  tags: {
    delta: 'long', gamma: 'short', vega: 'short', theta: 'long', rho: 'short',
    vanna: 'short below K₁, long K₁ to K₂, short K₂ to K₃, long above K₃', volga: 'short below K₂, short above K₃',
    charm: 'long below K₁, short K₁ to K₂, long K₂ to K₃, short above K₃', veta: 'long',
    speed: 'short below K₁, long K₁ to K₂, short K₂ to K₃, long above K₃',
  },
};

B4['long-call-calendar'] = {
  legs: [['call', -1, 100, 1, 0.25], ['call', +1, 100, 1, 0.5]],
  value: 2.141842, be: [94.8629, 107.7255], loss: 2.1418, gain: 2.3434,
  greeks: [0.024380, -0.011866, 7.857887, 2.361368, 13.017227, -0.039289, 1.328990, 0.035598, 12.219685, 0.000297],
  tags: {
    delta: 'long below K, short above K', gamma: 'short, long far below K, long far above K', vega: 'long',
    theta: 'long, short far below K, short far above K', rho: 'long',
    vanna: 'long far below K, short below K, short far above K', volga: 'long far below K, short below K, long above K',
    charm: 'short far below K, long below K, short above K, long far above K', veta: 'long, short far below K, short far above K',
    speed: 'long far below K, short below K, long above K, short far above K',
  },
};

B4['short-call-calendar'] = mirrorOf('long-call-calendar', B4['long-call-calendar'], { legs: [['call', +1, 100, 1, 0.25], ['call', -1, 100, 1, 0.5]] });

// D.3: the long call calendar plus a bond pair worth K(e^{-r tau2} - e^{-r tau1}).
B4['long-put-calendar'] = {
  legs: [['put', -1, 100, 1, 0.25], ['put', +1, 100, 1, 0.5]],
  value: 1.156726, be: [94.8909, 107.6723], loss: 2.1517, gain: 2.3335,
  greeks: [0.024380, -0.011866, 7.857887, 2.321964, -11.241461, -0.039289, 1.328990, 0.035598, 12.219685, 0.000297],
  twin: { legs: [['call', -1, 100, 1, 0.25], ['call', +1, 100, 1, 0.5]], bonds: [[100, 0.25], [-100, 0]] },
  tags: { ...{
    delta: 'long below K, short above K', gamma: 'short, long far below K, long far above K', vega: 'long',
    theta: 'long, short far below K, short far above K', rho: 'long',
    vanna: 'long far below K, short below K, short far above K', volga: 'long far below K, short below K, long above K',
    charm: 'short far below K, long below K, short above K, long far above K', veta: 'long, short far below K, short far above K',
    speed: 'long far below K, short below K, long above K, short far above K',
  }, rho: 'short' },
};

B4['short-put-calendar'] = mirrorOf('long-put-calendar', B4['long-put-calendar'], { legs: [['put', +1, 100, 1, 0.25], ['put', -1, 100, 1, 0.5]], twin: null });

// D.3: call calendars at 95 and 105 plus the bond pair at 95.
B4['double-calendar'] = {
  legs: [['put', -1, 95, 1, 0.25], ['put', +1, 95, 1, 0.5], ['call', -1, 105, 1, 0.25], ['call', +1, 105, 1, 0.5]],
  value: 3.064096, be: [93.2033, 110.4568], loss: 4.0094, gain: 2.3256,
  greeks: [0.050415, -0.017830, 17.022726, 3.486830, 2.841607, -0.114196, -8.932494, 0.078886, 29.517065, 0.000319],
  twin: { legs: [['call', -1, 95, 1, 0.25], ['call', +1, 95, 1, 0.5], ['call', -1, 105, 1, 0.25], ['call', +1, 105, 1, 0.5]], bonds: [[95, 0.25], [-95, 0]] },
  tags: {
    delta: 'long below K₁, short above K₂', gamma: 'short, long far below K₁, long far above K₂', vega: 'long',
    theta: 'long, short far below K₁, short far above K₂', rho: 'short below K₁, long above K₂',
    vanna: 'long below K₁, short above K₂', volga: 'long',
    charm: 'short far below K₁, long below K₁, short above K₂, long far above K₂', veta: 'long, short far below K₁, short far above K₂',
    speed: 'long far below K₁, short below K₁, long above K₂, short far above K₂',
  },
};

B4['diagonal'] = {
  legs: [['call', -1, 105, 1, 0.25], ['call', +1, 100, 1, 0.5]],
  value: 4.236201, be: [99.5478], loss: 4.2362, gain: 3.5115,
  greeks: [0.216279, -0.010099, 8.741600, 1.324061, 17.291113, -0.962927, -11.870104, 0.397984, 19.461795, -0.001586],
  tags: {
    delta: 'long, short far above K₂', gamma: 'long below K₁, short above K₁, long far above K₂', vega: 'long',
    theta: 'short below K₁, long above K₁', rho: 'long',
    vanna: 'long far below K₁, short below K₂, short far above K₂', volga: 'long far below K₁, short below K₁, long above K₂',
    charm: 'short far below K₁, long below K₂', veta: 'long, short far below K₁, short far above K₂',
    speed: 'long far below K₁, short below K₂, long above K₂',
  },
};

B4['long-digital-call'] = {
  legs: [['call', +1, 100, 1, 0.25, { style: 'digital', Q: 10 }]],
  value: 5.147653, be: [100], loss: 5.1477, gain: 4.8523,
  greeks: [0.394479, -0.005917, -2.958595, -0.188573, 8.575070, -1.957604, 19.613019, 0.806710, 5.784053, -0.003797],
  tags: {
    delta: 'long', gamma: 'long OTM, short ITM', vega: 'long OTM, short ITM', theta: 'short OTM, long ITM',
    rho: 'long, short deep ITM', vanna: 'short, long deep OTM, long deep ITM', volga: 'long deep OTM, long ITM, short deep ITM',
    charm: 'long, short deep OTM, short deep ITM', veta: 'short deep OTM, long OTM, long deep ITM', speed: 'short, long deep OTM, long deep ITM',
  },
};

// D.3: a bond paying Q minus the digital call.
B4['long-digital-put'] = {
  legs: [['put', +1, 100, 1, 0.25, { style: 'digital', Q: 10 }]],
  value: 4.752845, be: [100], loss: 4.7528, gain: 5.2472,
  greeks: [-0.394479, 0.005917, 2.958595, 0.584593, -11.050195, 1.957604, -19.613019, -0.806710, -5.784053, 0.003797],
  twin: { legs: [['call', -1, 100, 1, 0.25, { style: 'digital', Q: 10 }]], bond: 10 },
  tags: {
    delta: 'short', gamma: 'short ITM, long OTM', vega: 'short ITM, long OTM', theta: 'long ITM, short OTM',
    rho: 'short', vanna: 'long, short deep ITM, short deep OTM', volga: 'short deep ITM, short OTM, long deep OTM',
    charm: 'short, long deep ITM, long deep OTM', veta: 'long deep ITM, short ITM, short deep OTM', speed: 'long, short deep ITM, short deep OTM',
  },
};

B4['long-down-and-out-call'] = {
  legs: [['call', +1, 100, 1, 0.25, { style: 'barrier', dir: 'down', knock: 'out', H: 90 }]],
  value: 4.418182, be: [104.4182], loss: 4.4182, gain: Infinity,
  greeks: [0.578631, 0.034417, 17.440825, -9.021222, 12.780578, 0.390075, -49.584762, -0.321002, -13.397765, 0.000228],
  tags: {
    delta: 'long', gamma: 'long', vega: 'long', theta: 'short', rho: 'long', vanna: 'long OTM, short ITM',
    volga: 'long ITM', charm: 'short OTM, long ITM', veta: 'short', speed: 'long OTM, short ITM',
  },
};

B4['long-up-and-out-put'] = {
  legs: [['put', +1, 100, 1, 0.25, { style: 'barrier', dir: 'up', knock: 'out', H: 110 }]],
  value: 3.389780, be: [96.6102], loss: 3.3898, gain: 96.6102,
  greeks: [-0.465840, 0.034074, 16.709411, -4.815909, -11.674093, -0.665281, -54.753148, 0.095147, -11.228873, -0.001839],
  tags: {
    delta: 'short', gamma: 'long', vega: 'long', theta: 'short, long deep ITM', rho: 'short', vanna: 'long ITM, short OTM',
    volga: 'long ITM', charm: 'short ITM, long OTM', veta: 'short', speed: 'long ITM, short OTM',
  },
};

B4['long-asian-call'] = {
  legs: [['call', +1, 100, 1, 0.25, { style: 'asian' }]],
  value: 2.497456, be: [102.4975], loss: 2.4975, gain: Infinity,
  greeks: [0.537097, 0.068347, 10.943616, -5.351742, 6.089348, -0.146866, -1.795138, -0.067206, -20.437700, -0.001880],
  tags: {
    delta: 'long', gamma: 'long', vega: 'long, short deep ITM', theta: 'short', rho: 'long', vanna: 'long OTM, short ITM',
    volga: 'long, short deep ITM', charm: 'short OTM, long ITM', veta: 'short, long deep ITM', speed: 'long OTM, short ITM',
  },
};

section('batch 04 strategies: legs, value, markers, Greeks, mirrors, parity twins, exposure tags', () => {
  for (const [slug, w] of Object.entries(B4)) checkStrategy(slug, w);
});

// 9n. Batch 05 barrier pages (C3), Part D: legs, D.1 value and markers (breakevens if touched
// for the knock-ins), D.2 Greeks at S = 100, D.4 tags. The two moved pages are in B4.
const B5 = {};

B5['down-and-in-call'] = {
  legs: [['call', +1, 100, 1, 0.25, { style: 'barrier', dir: 'down', knock: 'in', H: 90 }]],
  value: 0.067055, be: [100.0671], loss: 0.067055, gain: Infinity,
  greeks: [-0.019013, 0.005031, 2.283142, -0.927426, 0.088556, -0.488694, 50.324411, 0.202658, -25.162590, -0.001215],
  tags: { delta: 'short, long deep OTM', gamma: 'long', vega: 'long', theta: 'short', rho: 'long', vanna: 'short, long deep OTM', volga: 'long', charm: 'long, short deep OTM', veta: 'short', speed: 'short, long deep OTM' },
};

B5['up-and-out-call'] = {
  legs: [['call', +1, 100, 1, 0.25, { style: 'barrier', dir: 'up', knock: 'out', H: 110 }]],
  value: 0.659722, be: [100.6597], loss: 0.659722, gain: 9.340278,
  greeks: [-0.014823, -0.012835, -6.859938, 2.652685, 0.570565, -0.309993, 80.075210, 0.152103, -16.281669, -0.000247],
  tags: { delta: 'long OTM, short ITM', gamma: 'long OTM, short ITM', vega: 'long OTM, short ITM', theta: 'short OTM, long ITM', rho: 'long, short deep ITM', vanna: 'short, long deep OTM, long deep ITM', volga: 'long deep OTM, long ITM', charm: 'short OTM, long ITM, short deep ITM', veta: 'short', speed: 'long deep OTM, short OTM, long ITM' },
};

B5['long-up-and-in-call'] = {
  legs: [['call', +1, 100, 1, 0.25, { style: 'barrier', dir: 'up', knock: 'in', H: 110 }]],
  value: 3.825515, be: [103.8255], loss: 3.825515, gain: Infinity,
  greeks: [0.574441, 0.052283, 26.583904, -12.601333, 12.298568, 0.211373, -79.335562, -0.270447, -22.278685, -0.000739],
  tags: { delta: 'long', gamma: 'long', vega: 'long', theta: 'short', rho: 'long', vanna: 'long OTM, short ITM', volga: 'long OTM, short ITM', charm: 'short, long deep ITM', veta: 'short', speed: 'long OTM, short ITM' },
};

B5['down-and-out-put'] = {
  legs: [['put', +1, 100, 1, 0.25, { style: 'barrier', dir: 'down', knock: 'out', H: 90 }]],
  value: 0.795124, be: [99.2049], loss: 0.795124, gain: 9.204876,
  greeks: [-0.003709, -0.014248, -6.692241, 2.896262, -1.371035, 0.783914, 45.671327, -0.283380, -8.774558, 0.001987],
  tags: { delta: 'long ITM, short OTM', gamma: 'short ITM, long OTM', vega: 'short ITM, long OTM', theta: 'long ITM, short OTM', rho: 'short, long deep ITM', vanna: 'short deep ITM, long ITM, short OTM', volga: 'long ITM, long deep OTM', charm: 'long deep ITM, short ITM, long OTM', veta: 'short', speed: 'short deep ITM, long ITM, short OTM' },
};

B5['long-down-and-in-put'] = {
  legs: [['put', +1, 100, 1, 0.25, { style: 'barrier', dir: 'down', knock: 'in', H: 90 }]],
  value: 2.695096, be: [97.3049], loss: 2.695096, gain: 97.304904,
  greeks: [-0.436673, 0.053696, 26.416208, -8.884711, -10.511078, -0.882534, -44.931679, 0.165037, -29.785797, -0.002973],
  tags: { delta: 'short', gamma: 'long', vega: 'long', theta: 'short, long deep ITM', rho: 'short', vanna: 'short, long deep ITM', volga: 'short ITM, long deep OTM', charm: 'short ITM, long OTM', veta: 'short', speed: 'short, long deep ITM' },
};

B5['up-and-in-put'] = {
  legs: [['put', +1, 100, 1, 0.25, { style: 'barrier', dir: 'up', knock: 'in', H: 110 }]],
  value: 0.10044, be: [99.8996], loss: 0.10044, gain: 99.89956,
  greeks: [0.025458, 0.005374, 3.014556, -1.172539, -0.208020, 0.566662, 55.492797, -0.213491, -27.331481, 0.000853],
  tags: { delta: 'long, short deep OTM', gamma: 'long', vega: 'long', theta: 'short', rho: 'short', vanna: 'long, short deep OTM', volga: 'long', charm: 'short, long deep OTM', veta: 'short', speed: 'long, short deep OTM' },
};

section('batch 05 barrier pages: legs, value, markers, Greeks, exposure tags', () => {
  for (const [slug, w] of Object.entries(B5)) checkStrategy(slug, w);
});

// 9l. Batch 05, B2: the replica expressions and instruments of the exotic pages.
section('batch 05 replica: expressions, instruments, the yield formula', () => {
  const sc = { K: 100, H: 90, Q: 10, h: 2, sigma: 0.2, r: 0.04, c: 9 };
  const cases = [['2 + 3 * 4', 14], ['-Q / h', -5], ['K - h', 98], ['2^3^2', 512], ['(r + sigma^2/6)/2', (0.04 + 0.04 / 6) / 2],
    ['sigma / sqrt(3)', 0.2 / Math.sqrt(3)], ['100 + c', 109], ['-(K - H) * 2', -20], ['H^2/K', 81], [-1.5, -1.5], ['1e-2 * K', 1]];
  for (const [e, want] of cases) near(`evaluate ${e}`, evaluate(e, sc), want, 1e-14);
  for (const bad of ['K +', 'x * 2', '(K', 'K K']) {
    let threw = false;
    try { evaluate(bad, sc); } catch { threw = true; }
    check(`evaluate rejects "${bad}"`, threw);
  }
  // Each instrument against the engine.
  const [call, put, bond, share, dig] = instruments([
    { type: 'call', K: 'K - h', qty: 'Q / h' }, { type: 'put', K: 'H^2/K', qty: '-K/H' }, { type: 'bond', face: '100 + c' },
    { type: 'share', qty: 2 }, { type: 'digital', option: 'call', K: 'H', Q: 'Q' }], sc);
  check('instrument descriptions', [call, put, bond, share, dig].map((x) => x.desc).join(' | ') === 'call, K = 98 | put, K = 81 | zero-coupon bond, face 109 | share | digital call, K = 90, pays 10',
    [call, put, bond, share, dig].map((x) => x.desc).join(' | '));
  near('call instrument', call.value(103, 0.25, 0.2, 0.04), price('call', 103, 98, 0.25, 0.2, 0.04), 1e-12);
  near('call quantity', call.qty, 5, 1e-15);
  near('put instrument', put.value(103, 0.25, 0.2, 0.04), price('put', 103, 81, 0.25, 0.2, 0.04), 1e-12);
  near('bond instrument', bond.value(103, 0.5, 0.2, 0.04), 109 * Math.exp(-0.02), 1e-12);
  near('share instrument', replicaValue([share], 103, 0.25, 0.2, 0.04), 206, 1e-12);
  near('digital instrument', dig.value(103, 0.25, 0.2, 0.04), digitalPrice('call', 103, 90, 0.25, 0.2, 0.04, 10), 1e-12);
  // The call spread of the digital pages converges to the digital as h -> 0.
  for (const h of [1, 0.1, 0.01]) {
    const sp = instruments([{ type: 'call', K: 'K - h', qty: 'Q / h' }, { type: 'call', K: 'K', qty: '-Q / h' }], { ...sc, h });
    const gap = replicaValue(sp, 100, 0.25, 0.2, 0.04) - digitalPrice('call', 100, 100, 0.25, 0.2, 0.04, 10);
    check(`call spread h=${h} overhedges the digital`, gap > 0 && gap < 0.3 * h, String(gap));
  }
  // Black-Scholes with a yield: parity C - P = S e^{-q tau} - K e^{-r tau}; the geometric
  // Asian call is a European call with sigma/sqrt(3) and q = (r + sigma^2/6)/2.
  for (const { S, tau, sigma } of grid()) {
    const q = 0.03;
    near(`parity with a yield S=${S} tau=${tau}`, priceWithYield('call', S, 100, tau, sigma, r, q) - priceWithYield('put', S, 100, tau, sigma, r, q), S * Math.exp(-q * tau) - 100 * Math.exp(-r * tau), 1e-10);
    near(`Asian call as a European call S=${S} tau=${tau} sigma=${sigma}`, asianPrice(S, 100, tau, sigma, r), priceWithYield('call', S, 100, tau, sigma / Math.sqrt(3), r, (r + (sigma * sigma) / 6) / 2), 1e-10);
  }
});

// 9m. Batch 05, B4: bond legs, structured notes (D.1, D.2, D.4) and the autocall Monte Carlo
// (D.1, D.2, D.3).
section('batch 05 engine: bonds, reverse convertibles, autocall Monte Carlo', () => {
  // The bond leg: face e^{-r tau}, theta r face e^{-r tau}, rho -tau face e^{-r tau}, else 0.
  const bond = { legs: [{ type: 'bond', side: 1, face: 109, T: 1, qty: 1 }] };
  for (const { S, tau, sigma } of grid()) {
    const b = withParams(bond, [], tau);
    const v = 109 * Math.exp(-r * tau);
    near(`bond value tau=${tau}`, strategyPrice(b, S, sigma, r), v, 1e-12);
    const g = strategyGreeks(b, S, sigma, r);
    near(`bond theta tau=${tau}`, g.theta, r * v, 1e-12);
    near(`bond rho tau=${tau}`, g.rho, -tau * v, 1e-12);
    check(`bond: other Greeks 0 tau=${tau}`, ['delta', 'gamma', 'vega', 'vanna', 'volga', 'charm', 'veta', 'speed'].every((k) => g[k] === 0));
    // Theta and rho against finite differences of the value.
    near(`bond theta FD tau=${tau}`, g.theta, -(109 * Math.exp(-r * (tau + 1e-6)) - 109 * Math.exp(-r * (tau - 1e-6))) / 2e-6, 1e-6);
    near(`bond rho FD tau=${tau}`, g.rho, (109 * Math.exp(-(r + 1e-6) * tau) - 109 * Math.exp(-(r - 1e-6) * tau)) / 2e-6, 1e-6);
  }
  check('bond pays its face at expiry', payoffAtExpiry(bond, 70) === 109 && payoffAtExpiry(bond, 130) === 109);
  // Notional: an option leg with notional N has quantity N / K, also when re-struck.
  const rc = { legs: [{ type: 'bond', side: 1, face: 109, T: 1, qty: 1 }, { type: 'put', side: -1, K: 100, T: 1, qty: 1, notional: 100 }], notional: 100, coupon: 9, chips: ['1Y', '6M', '3M', '1M'] };
  const w = withParams(rc, [80], 1);
  check('notional: qty 100/K after re-striking', w.legs[1].K === 80 && Math.abs(w.legs[1].qty - 1.25) < 1e-15 && w.legs[0].K === undefined, JSON.stringify(w.legs));
  check('strikes ignore the bond', strikesOf(rc).join() === '100');
  // D.1 and D.2 of the two reverse convertibles; markers with the price paid, 100.
  const brc = { legs: [{ type: 'bond', side: 1, face: 105, T: 1, qty: 1 }, { type: 'put', side: -1, K: 100, T: 1, qty: 1, notional: 100, style: 'barrier', dir: 'down', knock: 'in', H: 70 }], notional: 100, coupon: 5, chips: ['1Y', '6M', '3M', '1M'] };
  const notes = {
    'reverse convertible': [rc, 98.722051, 91, 9, 91, 10.3301, [0.382089, -0.019069, -38.138782, 6.234406, -60.513193, 0.190694, -5.720817, 0.057208, 17.353146, 0.000477],
      { delta: 'long', gamma: 'short', vega: 'short', theta: 'long', rho: 'short', vanna: 'short ITM, long OTM', volga: 'short', charm: 'long, short deep OTM', veta: 'long', speed: 'long, short deep ITM' }],
    'barrier reverse convertible': [brc, 99.139619, 95, 5, 95, 5.8955, [0.197690, -0.020548, -40.141032, 7.284476, -81.759320, 2.747529, -368.799620, -0.204264, 45.857748, 0.001843],
      { delta: 'long', gamma: 'short', vega: 'short', theta: 'long', rho: 'short', vanna: 'long, short deep ITM', volga: 'short deep ITM, short OTM', charm: 'short, long deep ITM', veta: 'long deep ITM, long OTM', speed: 'long, short deep ITM' }],
  };
  for (const [name, [st, value, be, gain, loss, fair, gs, tags]] of Object.entries(notes)) {
    const v = strategyPrice(st, 100, 0.2, 0.04);
    near(`${name} value`, v, value, 1e-6);
    const b = breakevens(st, 100);
    check(`${name} breakeven`, b.length === 1 && Math.abs(b[0] - be) < 1e-9, JSON.stringify(b));
    near(`${name} max gain`, maxGain(st, 100), gain, 1e-9);
    near(`${name} max loss`, maxLoss(st, 100), loss, 1e-9);
    const options = v - st.legs[0].face * Math.exp(-0.04);
    near(`${name} fair coupon`, (100 - options) * Math.exp(0.04) - 100, fair, 1e-4);
    const g = strategyGreeks(st, 100, 0.2, 0.04);
    GREEKS.forEach((x, i) => relNear(`${name} ${x.key}`, g[x.key], gs[i]));
    // D.4: the bond is not an option leg, so the put's moneyness names the zones (1Y, 3M).
    for (const x of GREEKS) {
      const got = exposureTags(st, x.key).map((t) => t.text).join(', ');
      check(`${name} ${x.key}: ${tags[x.key]}`, got === tags[x.key], got);
    }
  }
  // The live pages hold these objects.
  for (const [slug, st] of [['reverse-convertible', rc], ['barrier-reverse-convertible', brc]]) {
    const e = CATALOGUE.find((x) => x.slug === slug);
    if (e?.live) check(`${slug}: live legs, notional, coupon, chips`, JSON.stringify(e.strategy.legs) === JSON.stringify(st.legs) && e.strategy.notional === 100 && e.strategy.coupon === st.coupon && e.strategy.chips.join() === st.chips.join(), JSON.stringify(e.strategy));
  }
  // Autocalls: D.1 values within 3 standard errors (combined with the reference's), D.3
  // statistics within 3 binomial standard errors, at N = 200,000, seed 7.
  const athena = { dates: [1, 2, 3], S0: 100, trigger: 100, capital: 60, coupon: { kind: 'athena', rate: 8 } };
  const phoenix = { dates: Array.from({ length: 12 }, (_, i) => 0.25 * (i + 1)), S0: 100, trigger: 100, capital: 60, coupon: { kind: 'phoenix', amount: 1.25, barrier: 70, memory: true } };
  const N = 200000;
  const within = (name, got, se, want, wantSe = 0) => check(name, Math.abs(got - want) <= 3 * Math.hypot(se, wantSe), `got ${got} ± ${se}, want ${want} ± ${wantSe}`);
  const D3 = {
    athena: [athena, 98.7503, 0.0134, [0.5402, 0.1317, 0.0659], 0.2174, 0.0448, 1.7879, null],
    phoenix: [phoenix, 99.2262, 0.0083, [0.5194, 0.1289, 0.0644, 0.0399, 0.0280, 0.0210, 0.0165, 0.0133, 0.0112, 0.0095, 0.0083, 0.0071], 0.1026, 0.0298, 0.8949, 4.1116],
  };
  for (const [name, [c, value, vse, called, returned, lossP, life, coupons]] of Object.entries(D3)) {
    const st = autocallStats(c, { sigma: 0.2, r: 0.04, N });
    within(`${name} value (D.1)`, st.value, st.se, value, vse);
    const bin = (p) => Math.sqrt((p * (1 - p)) / N);
    called.forEach((p, i) => within(`${name} called at date ${i + 1}`, st.called[i], bin(p), p));
    within(`${name} capital returned`, st.returned, bin(returned), returned);
    within(`${name} loss`, st.loss, bin(lossP), lossP);
    near(`${name} probabilities add up to 1`, st.called.reduce((a, b) => a + b, 0) + st.returned + st.loss, 1, 1e-12);
    // Expected life and coupons: within 3 standard errors of their sample means (bounded by
    // the spread of the dates and of the coupons paid).
    within(`${name} expected life`, st.life, c.dates.at(-1) / Math.sqrt(N), life);
    if (coupons != null) within(`${name} expected coupons`, st.coupons, 15 / Math.sqrt(N), coupons);
    near(`${name} pieces add up to the value`, Object.values(st.pieces).reduce((a, b) => a + b, 0), st.value, 1e-9);
  }
  // D.2: Greeks at S = 100. At N = 200,000 within 3 standard errors (combined with the
  // reference's at 10^6); at N = 10^6 within the spec's 5% (15% for gamma).
  const D2A = {
    athena: [athena, { delta: [0.30169, 0.00213], gamma: [-0.01629, 0.00427], vega: [-50.72, 0.27234], theta: [5.924, 0.13915], rho: [-95.64, 3.1532] }],
    phoenix: [phoenix, { delta: [0.12557, 0.00176], gamma: [-0.01688, 0.00346], vega: [-29.36, 0.20723], theta: [5.551, 0.13713], rho: [-59.87, 1.81011] }],
  };
  for (const [name, [c, want]] of Object.entries(D2A)) {
    const g = autocallGreeksAt(c, { sigma: 0.2, r: 0.04, N });
    for (const [k, [v, se]] of Object.entries(want)) within(`${name} ${k} (N = 200,000)`, g[k].value, g[k].se, v, se);
    const big = autocallGreeksAt(c, { sigma: 0.2, r: 0.04, N: 1000000 });
    for (const [k, [v]] of Object.entries(want)) {
      check(`${name} ${k} (N = 10^6) within ${k === 'gamma' ? 15 : 5}%`, Math.abs(big[k].value - v) <= (k === 'gamma' ? 0.15 : 0.05) * Math.abs(v), `got ${big[k].value}, want ${v}`);
    }
  }
  // The curves agree with the single-spot estimators, on the same normals (a difference of
  // means against a mean of differences: rounding, amplified by the small bumps, 1e-6).
  const cu = autocallCurves(athena, { sigma: 0.2, r: 0.04, N: 20000, spots: [90, 100] });
  const g100 = autocallGreeksAt(athena, { S: 100, sigma: 0.2, r: 0.04, N: 20000 });
  for (const k of ['delta', 'gamma', 'vega', 'theta', 'rho']) near(`curves ${k} at S = 100`, cu[k][1], g100[k].value, 1e-6 * (1 + Math.abs(g100[k].value)));
  near('curves value at S = 100', cu.value[1], g100.value.value, 1e-9);
  // The redemption at maturity, if not called before.
  near('Athena at maturity, S_T = 120', maturityValue(athena, 120), 124, 0);
  near('Athena at maturity, S_T = 80', maturityValue(athena, 80), 100, 0);
  near('Athena at maturity, S_T = 50', maturityValue(athena, 50), 50, 1e-12);
  near('Phoenix at maturity, S_T = 75', maturityValue(phoenix, 75), 101.25, 0);
  near('Phoenix at maturity, S_T = 65', maturityValue(phoenix, 65), 100, 0);
  // Sample paths are the first priced paths: same values on the observation dates.
  const paths = samplePaths(phoenix, { sigma: 0.2, r: 0.04, N, count: 40 });
  const { Z } = normals(N, 12);
  let ok = true;
  for (let p = 0; p < 40; p++) {
    let x = 0;
    const q = paths[p];
    for (let i = 0; i < 12 && ok; i++) {
      x += (0.04 - 0.02) * 0.25 + 0.2 * Math.sqrt(0.25) * Z[p * 12 + i];
      const j = q.t.findIndex((t) => Math.abs(t - 0.25 * (i + 1)) < 1e-12);
      if (j < 0) break; // called before this date
      ok = Math.abs(q.s[j] - 100 * Math.exp(x)) < 1e-9;
    }
  }
  check('sample paths pass through the priced values on the dates', ok);
  check('sample paths: 40, each with an outcome', paths.length === 40 && paths.every((q) => ['called', 'returned', 'loss'].includes(q.outcome)));
});

// 10. Content contract: one source for each Greek's definition and content.
section('content contract: GREEKS definitions, Basics rows, one article per Greek', () => {
  const root = new URL('../', import.meta.url);
  const read = (path) => readFileSync(new URL(path, root), 'utf8');
  check('every Greek has a definition', GREEKS.every((g) => /^\\frac\{\\partial/.test(g.definition || '')));
  // Basics: the row for each Greek opens with the same derivative as GREEKS.definition.
  const basics = read('basics/index.html');
  for (const g of GREEKS) {
    const row = basics.match(new RegExp(`<tr id="greek-${g.key}">(.*?)</tr>`, 's'));
    const cell = row && [...row[1].matchAll(/<td[^>]*>(.*?)<\/td>/gs)][1];
    const tex = cell ? cell[1].replace(/^\$|\$$/g, '').replaceAll('\\dfrac', '\\frac') : '';
    check(`Basics row for ${g.key} matches GREEKS.definition`, tex.startsWith(g.definition), tex);
  }
  // Every live strategy file, and the template, has exactly one article per Greek.
  const files = [...CATALOGUE.filter((e) => e.live).map((e) => `${e.section}/${e.slug}.html`), 'vanillas/_template.html', 'exotics/_template.html'];
  // The autocalls have the five Greeks of their strategy (greeks), the others all ten.
  const greeksOf = (f) => CATALOGUE.find((e) => f === `${e.section}/${e.slug}.html`)?.strategy.greeks || GREEKS.map((g) => g.key);
  for (const f of files) {
    const keys = [...read(f).matchAll(/<article data-greek="([a-z]+)">/g)].map((m) => m[1]);
    check(`${f}: one article per Greek, in GREEKS order`, keys.join() === greeksOf(f).join(), keys.join());
  }
});

// 10b. Exotic pages: the term sheet rows, and each replication chart (batch 07, section 6)
// against its product (the page's strategy, or its long twin's on a short page), at the
// chart's market and default state, today at S0 = 100: in-out parity and the notes are exact
// (1e-8) at both rates; the put-call symmetry hedges are exact at r = 0 only; the digitals'
// default spread (the overhedge) costs more than the digital; the autocalls' capital
// redemption equals its replica at expiry.
const EXACT = ['long-up-and-in-call', 'short-up-and-in-call', 'long-down-and-in-put', 'short-down-and-in-put', 'up-and-out-call', 'down-and-out-put', 'reverse-convertible', 'barrier-reverse-convertible'];
const EXACT_AT_ZERO = ['long-down-and-out-call', 'short-down-and-out-call', 'long-up-and-out-put', 'short-up-and-out-put', 'down-and-in-call', 'up-and-in-put'];
section('exotic pages: term sheets, replicas against their products', () => {
  const root = new URL('../', import.meta.url);
  for (const e of CATALOGUE.filter((x) => x.live && x.section === 'exotics')) {
    const html = readFileSync(new URL(`exotics/${e.slug}.html`, root), 'utf8');
    const slot = (name) => {
      const m = html.match(new RegExp(`<script type="application/json" data-slot="${name}">([\\s\\S]*?)</script>`));
      return m ? JSON.parse(m[1]) : null;
    };
    const ts = slot('termsheet');
    if (ts) check(`${e.slug}: term sheet rows`, Array.isArray(ts) && ts.length >= 4 && ts.every((r) => r.length === 2 && r.every((x) => typeof x === 'string' && x.length)));
    const replica = slot('replica');
    if (!replica) continue;
    const product = replica.of ? CATALOGUE.find((x) => x.slug === replica.of).strategy : e.strategy;
    const st = replicaSetup(replica, product);
    const insts = () => instruments(replica.replica.instruments, st.scope());
    if (replica.views.includes('value')) {
      for (const rr of [0.04, 0]) {
        st.mkt.r = rr;
        const got = replicaValue(insts(), 100, st.T, 0.2, rr);
        const want = strategyPrice(product, 100, 0.2, rr);
        if (EXACT.includes(e.slug) || (rr === 0 && EXACT_AT_ZERO.includes(e.slug))) near(`${e.slug} replica r=${rr}: exact`, got, want, 1e-8);
        else check(`${e.slug} replica r=${rr}: evaluates`, Number.isFinite(got));
      }
      st.mkt.r = 0.04;
    }
    // The digitals' spreads overhedge: they cost more than the digital.
    if (e.group === 'Digitals') check(`${e.slug}: the spread costs more than the digital`, replicaValue(insts(), 100, st.T, 0.2, 0.04) > strategyPrice(product, 100, 0.2, 0.04));
    // The autocalls: capital repaid = 100 - put(60) - 40 digital puts(60), at expiry.
    if (product.autocall) {
      for (let S = 1; S <= 200; S += 0.5) near(`${e.slug} capital repaid at S_T = ${S}`, replicaValue(insts(), S, 0, 0.2, 0.04), productPayoff(replica, product, st.scope(), S), 1e-12);
    }
  }
});

// 10c. Batch 07 (section 9): one layout, the exotic catalogue, the mirror pages, the
// replication identities on the charts' fixed market, the barrier payoff plot.
section('batch 07: layout, catalogue, mirrors, replication identities, barrier plot', () => {
  const root = new URL('../', import.meta.url);
  const read = (path) => readFileSync(new URL(path, root), 'utf8');
  // 1. Layout: one path in strategy.js; the slots every page needs; term sheets on the four
  // notes only; no `who` slot anywhere.
  check('strategy.js has no EXOTIC_SECTIONS', !read('assets/js/strategy.js').includes('EXOTIC_SECTIONS'));
  const NOTES = ['reverse-convertible', 'barrier-reverse-convertible', 'athena-autocall', 'phoenix-autocall'];
  for (const e of CATALOGUE.filter((x) => x.live)) {
    const html = read(`${e.section}/${e.slug}.html`);
    const has = (name) => html.includes(`data-slot="${name}"`);
    check(`${e.slug}: definition, payoff, price, when, exposure and notes slots`, ['definition', 'payoff', 'price', 'when', 'exposure', 'notes'].every(has));
    check(`${e.slug}: replication slot and replica JSON together`, has('replication') === has('replica'));
    check(`${e.slug}: term sheet only on a note`, has('termsheet') === NOTES.includes(e.slug));
  }
  for (const dir of ['vanillas', 'exotics']) {
    for (const f of readdirSync(new URL(`${dir}/`, root)).filter((x) => x.endsWith('.html'))) check(`${dir}/${f}: no who slot`, !read(`${dir}/${f}`).includes('data-slot="who"'));
  }

  // 2. Catalogue: the cards of section 3.2 (16 cards: the list of 3.2), 24 buttons, every
  // exotic slug once, Long before Short, rare on exactly two cards; the vanillas unchanged.
  const groups = sectionCards('exotics');
  const cards = groups.flatMap((g) => g.cards);
  const names = 'Digital Call,Digital Put,Asian Call,Asian Put,Up-and-In Call,Down-and-Out Call,Down-and-In Put,Up-and-Out Put,Up-and-Out Call,Down-and-Out Put,Down-and-In Call,Up-and-In Put,Reverse Convertible,Barrier Reverse Convertible,Athena Autocall,Phoenix Autocall';
  check('exotic cards of 3.2, in order', cards.map((c) => c.name).join() === names, cards.map((c) => c.name).join());
  check('5 exotic groups in sectionCards', groups.map((g) => g.group).join() === 'Digitals,Averages,Barriers,Other barriers,Structured notes');
  const buttons = cards.flatMap((c) => c.buttons);
  const exoticSlugs = CATALOGUE.filter((e) => e.section === 'exotics').map((e) => e.slug);
  check('24 exotic buttons, every exotic slug once', buttons.length === 24 && exoticSlugs.length === 24 && new Set(buttons.map((b) => b.entry.slug)).size === 24 && exoticSlugs.every((x) => buttons.some((b) => b.entry.slug === x)));
  check('Long button first in each pair', cards.filter((c) => c.buttons.length === 2).every((c) => c.buttons[0].label === 'Long' && c.buttons[1].label === 'Short'));
  check('rare on exactly down-and-in call and up-and-in put', cards.filter((c) => c.rare).map((c) => c.name).join() === 'Down-and-In Call,Up-and-In Put');
  check('every exotic page live', CATALOGUE.filter((e) => e.section === 'exotics').every((e) => e.live));
  check('vanilla cards unchanged (24)', sectionCards('vanillas').flatMap((g) => g.cards).length === 24);

  // 3. Mirrors: price and the ten Greeks of each short page are exactly minus its long
  // twin's, at S in {80, 100, 120} and 3M, 1M, 1W to expiry; exposure tags mirrored.
  const TWINS = { 'short-digital-call': 'long-digital-call', 'short-digital-put': 'long-digital-put', 'short-asian-call': 'long-asian-call', 'short-asian-put': 'long-asian-put', 'short-up-and-in-call': 'long-up-and-in-call', 'short-down-and-out-call': 'long-down-and-out-call', 'short-down-and-in-put': 'long-down-and-in-put', 'short-up-and-out-put': 'long-up-and-out-put' };
  TWINS['long-asian-put'] = null; // not a mirror: the ninth new page, checked in section 4 (B1)
  const swap = (t) => t.replace(/^long|^short/, (w) => (w === 'long' ? 'short' : 'long'));
  const st = (slug) => CATALOGUE.find((e) => e.slug === slug).strategy;
  for (const [short, long] of Object.entries(TWINS)) {
    if (!long) continue;
    for (const S of [80, 100, 120]) for (const t of [0, 0.25 - 1 / 12, 0.25 - 1 / 52]) {
      const a = strategyGreeks(st(short), S, 0.2, 0.04, t);
      const b = strategyGreeks(st(long), S, 0.2, 0.04, t);
      check(`${short} = -${long} at S=${S} t=${t.toFixed(4)}: price and ten Greeks`, strategyPrice(st(short), S, 0.2, 0.04, t) === -strategyPrice(st(long), S, 0.2, 0.04, t) && GREEKS.every((g) => a[g.key] === -b[g.key]));
    }
    for (const g of GREEKS) check(`${short} ${g.key} tags mirror ${long}'s`, exposureTags(st(short), g.key).map((x) => x.text).join() === exposureTags(st(long), g.key).map((x) => swap(x.text)).join());
  }
  // The ninth page, the long Asian put, is the Asian call's leg as a put (section 4 tests its Greeks).
  check('long-asian-put: the Asian leg as a put', st('long-asian-put').legs.length === 1 && st('long-asian-put').legs[0].type === 'put' && st('long-asian-put').legs[0].style === 'asian');

  // 5. Replication identities, on the charts' fixed market (S0 100, sigma 20%, r 4%).
  const json = (slug) => JSON.parse(read(`exotics/${slug}.html`).match(/<script type="application\/json" data-slot="replica">([\s\S]*?)<\/script>/)[1]);
  const fine = Array.from({ length: 8001 }, (_, i) => 60 + i * 0.01);
  for (const slug of ['long-digital-call', 'long-digital-put']) {
    const rep = json(slug);
    const prod = st(slug);
    const T = 0.25;
    // A preset at width h (the slider positions keep h), and its error today at S = 100.
    const at = (label, h) => {
      const s = replicaSetup(rep, prod);
      s.own.K1 = 100 - h;
      s.own.K2 = 100;
      s.apply(rep.presets.find((p) => p.label === label));
      return instruments(rep.replica.instruments, s.scope());
    };
    const err = (label, h) => replicaValue(at(label, h), 100, T, 0.2, 0.04) - strategyPrice(prod, 100, 0.2, 0.04);
    const over = at('Overhedge', 2);
    const under = at('Underhedge', 2);
    check(`${slug}: overhedge pays at least the digital on a fine grid`, fine.every((S) => replicaValue(over, S, 0, 0.2, 0.04) >= payoffAtExpiry(prod, S) - 1e-12));
    check(`${slug}: underhedge pays at most the digital on a fine grid`, fine.every((S) => replicaValue(under, S, 0, 0.2, 0.04) <= payoffAtExpiry(prod, S) + 1e-12));
    const [eo, eu, ec] = ['Overhedge', 'Underhedge', 'Centred'].map((l) => err(l, 2));
    check(`${slug}: centred error below both one-sided errors at S = 100`, Math.abs(ec) < Math.abs(eo) && Math.abs(ec) < Math.abs(eu), `${ec} ${eo} ${eu}`);
    for (const l of ['Overhedge', 'Underhedge']) {
      const q = err(l, 2) / err(l, 1);
      check(`${slug}: ${l} error halves with h (ratio ${q.toFixed(3)})`, q >= 1.8 && q <= 2.2);
    }
    const qc = err('Centred', 2) / err('Centred', 1);
    check(`${slug}: centred error quarters with h (ratio ${qc.toFixed(3)})`, qc >= 3.5 && qc <= 4.5);
  }
  // Static hedges by put-call symmetry: exact at r = 0 on the live side, at three
  // maturities; at r = 4% they differ (the difference at S = 100 is in the report).
  for (const slug of ['long-down-and-out-call', 'long-up-and-out-put', 'down-and-in-call', 'up-and-in-put']) {
    const rep = json(slug);
    const prod = st(slug);
    const L = prod.legs[0];
    const live = Array.from({ length: 121 }, (_, i) => (L.dir === 'down' ? L.H + 0.5 * i : L.H - 0.5 * i));
    for (const rr of [0, 0.04]) {
      const s = replicaSetup(rep, prod);
      s.mkt.r = rr;
      const insts = instruments(rep.replica.instruments, s.scope());
      if (rr === 0) {
        for (const tau of [0.25, 1 / 12, 1 / 52]) {
          let worst = 0;
          for (const S of live) worst = Math.max(worst, Math.abs(replicaValue(insts, S, tau, 0.2, 0) - strategyPrice(prod, S, 0.2, 0, 0.25 - tau)));
          check(`${slug}: static replica exact at r = 0, tau = ${tau.toFixed(4)} (worst ${worst.toExponential(1)})`, worst <= 1e-9);
        }
      } else {
        const d = replicaValue(insts, 100, 0.25, 0.2, rr) - strategyPrice(prod, 100, 0.2, rr);
        check(`${slug}: static replica off at r = 4% (difference ${d.toFixed(6)} at S = 100)`, Math.abs(d) > 1e-4);
      }
    }
  }
  // In-out parity for the eight barriers: knock-in + knock-out = vanilla.
  for (const type of ['call', 'put']) for (const dir of ['down', 'up']) {
    const H = dir === 'down' ? 90 : 110;
    for (const S of [60, 85, 92, 100, 108, 115, 140]) for (const tau of [0.02, 0.25, 1]) {
      const sum = barrierPrice(type, S, 100, H, tau, 0.2, 0.04, dir, 'in') + barrierPrice(type, S, 100, H, tau, 0.2, 0.04, dir, 'out');
      near(`in-out parity ${dir} ${type} S=${S} tau=${tau}`, sum, price(type, S, 100, tau, 0.2, 0.04), 1e-10);
    }
  }
  // The notes: bond minus puts (value and payoff), bond minus down-and-in puts (value).
  for (const slug of ['reverse-convertible', 'barrier-reverse-convertible']) {
    const rep = json(slug);
    const prod = st(slug);
    const insts = instruments(rep.replica.instruments, replicaSetup(rep, prod).scope());
    for (const S of [40, 65, 70, 75, 90, 100, 110, 150]) {
      near(`${slug} = its replica today, S=${S}`, replicaValue(insts, S, 1, 0.2, 0.04), strategyPrice(prod, S, 0.2, 0.04), 1e-10);
      if (rep.views.includes('payoff')) near(`${slug} = its replica at expiry, S_T=${S}`, replicaValue(insts, S, 0, 0.2, 0.04), payoffAtExpiry(prod, S), 1e-10);
    }
  }
  // The autocalls: capital repaid = 100 - put(60) - 40 digital puts(60), exactly.
  for (const slug of ['athena-autocall', 'phoenix-autocall']) {
    const rep = json(slug);
    const prod = st(slug);
    const s = replicaSetup(rep, prod);
    const insts = instruments(rep.replica.instruments, s.scope());
    const grid = Array.from({ length: 1201 }, (_, i) => i * 0.25);
    check(`${slug}: capital repaid equals its replica at every S_T on a 0.25 grid, exactly`, grid.every((S) => replicaValue(insts, S, 0, 0.2, 0.04) === productPayoff(rep, prod, s.scope(), S) && productPayoff(rep, prod, s.scope(), S) === (S >= 60 ? 100 : S)));
  }

  // 6. Barrier plot: the solid expiry curve (most direct path) of the eight barrier types at
  // K = 100 and their reference H, against the rule of section 7 at five S_T on each side of
  // H; the jump at H is |H - K| for the reverse ones, none for the regular ones.
  for (const type of ['call', 'put']) for (const dir of ['down', 'up']) for (const knock of ['in', 'out']) {
    const H = dir === 'down' ? 90 : 110;
    const leg = { type, side: 1, K: 100, T: 0.25, qty: 1, style: 'barrier', dir, knock, H };
    const strat = { legs: [leg] };
    const vanilla = (S) => (type === 'call' ? Math.max(S - 100, 0) : Math.max(100 - S, 0));
    const rule = (S) => {
      const beyond = dir === 'down' ? S <= H : S >= H;
      return knock === 'in' ? (beyond ? vanilla(S) : 0) : (beyond ? 0 : vanilla(S));
    };
    const pts = dir === 'down' ? [55, 65, 75, 85, 89, 91, 95, 100, 120, 140] : [60, 80, 100, 105, 109, 111, 115, 120, 130, 145];
    const name = `${dir}-and-${knock} ${type}`;
    check(`${name}: solid curve follows the direct-path rule at 10 points`, pts.every((S) => directPayoff(strat, S) === rule(S)));
    const jump = Math.abs(directPayoff(strat, H) - directPayoff(strat, H * (dir === 'down' ? 1 + 1e-9 : 1 - 1e-9)));
    const reverse = type === 'call' ? H > 100 : H < 100;
    near(`${name}: jump at H ${reverse ? '= |H - K|' : '= 0'}`, jump, reverse ? Math.abs(H - 100) : 0, 1e-6);
    // The dashed curve: on the live side, the vanilla for a knock-in, 0 for a knock-out.
    check(`${name}: dashed curve (touched before) on the live side`, pts.filter((S) => (dir === 'down' ? S > H : S < H)).every((S) => directPayoff(strat, S, true) === (knock === 'in' ? vanilla(S) : 0)));
  }
});

// 11. Links (fix 09): every internal href and src of every HTML page, and the section
// links built in ui.js, resolve to a file, or to a directory with an index.html, relative
// to the page, so the site works under any subpath (GitHub Pages serves it at /GreekLab/).
// External http(s), data:, mailto: and same-page #anchors are skipped; links to Greek pages
// must name a live strategy.
section('links: internal href and src resolve, relative to the page', () => {
  const root = new URL('../', import.meta.url);
  const pages = [];
  const walk = (dir) => {
    for (const name of readdirSync(new URL(dir, root))) {
      if (name.startsWith('.') || name === 'vendor' || name === 'node_modules') continue;
      const rel = dir + name;
      if (statSync(new URL(rel, root)).isDirectory()) walk(rel + '/');
      else if (name.endsWith('.html')) pages.push(rel);
    }
  };
  walk('');
  const exists = (url) => {
    if (!existsSync(url)) return false;
    return !statSync(url).isDirectory() || existsSync(new URL('index.html', url.href.endsWith('/') ? url : url.href + '/'));
  };
  // A Greek page link names a live page of the folder it points into.
  const live = new Set(CATALOGUE.filter((e) => e.live).map((e) => `${e.section}/${e.slug}`));
  let n = 0;
  for (const page of pages) {
    const html = readFileSync(new URL(page, root), 'utf8');
    for (const m of html.matchAll(/\s(?:href|src)="([^"]*)"/g)) {
      const raw = m[1].replaceAll('&amp;', '&');
      if (!raw || /^(https?:|data:|mailto:|#)/.test(raw) || raw.includes('${')) continue;
      check(`${page}: no root-relative link ${raw}`, !raw.startsWith('/'));
      const url = new URL(raw, new URL(page, root));
      const target = new URL(url.pathname, url);
      check(`${page}: ${raw} resolves`, exists(target), target.pathname);
      // Batch 14: an anchor names an id of its page (the guide's #step-1 … #step-6 and #results
      // are opened by trade-guide.js; Greek pages and JS-built anchors are not static).
      const frag = url.hash.slice(1);
      if (frag && target.pathname.endsWith('.html') && exists(target)) {
        const guide = target.pathname.endsWith('/trade/guide.html') && /^(step-[1-6]|results)$/.test(frag);
        check(`${page}: ${raw} anchor exists`, guide || readFileSync(target, 'utf8').includes(`id="${frag}"`), frag);
      }
      const s = url.searchParams.get('s');
      if (url.pathname.endsWith('/greek.html') && s) check(`${page}: ${raw} names a live page of its section`, live.has(`${url.pathname.split('/').at(-2)}/${s}`));
      n++;
    }
  }
  check('links found', n > 100, String(n));
  check('the volatility tutorial is among the pages checked', pages.includes('volatility/surface.html') && pages.includes('volatility/index.html'));
  // Header links: ui.js builds <ROOT><slug>/ for each section.
  const ui = readFileSync(new URL('assets/js/ui.js', root), 'utf8');
  const slugs = [...ui.matchAll(/\['([a-z]+)', '[A-Z][a-z]+'\]/g)].map((m) => m[1]);
  check('ui.js sections found', slugs.join() === 'basics,vanillas,exotics,price,volatility,trade', slugs.join());
  for (const slug of slugs) check(`header link ${slug}/ resolves`, existsSync(new URL(`${slug}/index.html`, root)));
});

// Batch 14: every section's header menu (ui.js MENUS) against its pages: Basics' sections in
// order, the catalogue families in order (their anchors are groupId(group)), and the chapters
// in the order of each chapter landing.
const { MENUS, groupId } = await import('../assets/js/ui.js');
section('header menus: ui.js MENUS', () => {
  const root = new URL('../', import.meta.url);
  const read = (p) => readFileSync(new URL(p, root), 'utf8');
  check('six menus', Object.keys(MENUS).join() === 'basics,vanillas,exotics,price,volatility,trade', Object.keys(MENUS).join());
  const basics = [...read('basics/index.html').matchAll(/<section id="([^"]+)">\s*<h2><span class="n">\d+<\/span>([^<]+)<\/h2>/g)].map((m) => [m[1], m[2]]);
  check('Basics menu = its sections', JSON.stringify(MENUS.basics.map((e) => [e.href.split('#')[1], e.label])) === JSON.stringify(basics), JSON.stringify(basics));
  for (const sec of ['vanillas', 'exotics']) {
    const groups = [...new Set(CATALOGUE.filter((e) => e.section === sec).map((e) => e.group))];
    check(`${sec} menu = its families`, JSON.stringify(MENUS[sec].map((e) => [e.href, e.label])) === JSON.stringify(groups.map((g) => [`${sec}/#${groupId(g)}`, g])), groups.join());
  }
  for (const sec of ['price', 'trade', 'volatility']) {
    const ch = [...read(`${sec}/index.html`).matchAll(/<li><span class="n">\d+<\/span><div><a href="([^"]+)">([^<]+)<\/a>/g)].map((m) => [`${sec}/${m[1]}`, m[2]]);
    check(`${sec} menu = its landing's chapters`, ch.length === 2 && JSON.stringify(MENUS[sec].map((e) => [e.href, e.label])) === JSON.stringify(ch), JSON.stringify(ch));
    for (const e of MENUS[sec]) {
      check(`${e.href} exists`, existsSync(new URL(e.href, root)));
      const h1 = (read(e.href).match(/<h1>([^<]+)<\/h1>/) || [])[1];
      check(`${e.href}: its h1 is the menu's label`, h1 === e.label, h1);
    }
  }
});

console.log(`\n${passed} checks passed, ${failures.length} failed.`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures.slice(0, 40)) console.log('  ' + f);
  process.exit(1);
}
