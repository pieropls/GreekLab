// Replicating portfolios of the exotic pages (pure functions, no DOM).
//
// A page's replica JSON (schema in docs/strategy-template.md) lists instruments, each with a
// quantity and parameters written as arithmetic in the page's parameters (K or K1…, H, Q, c,
// sigma, r, T and the replica's own controls, such as K1, K2 and h):
//   {"type": "bond", "face": "100 + c", "qty": 1}
//   {"type": "share", "qty": 1}
//   {"type": "call" | "put", "K": "K1", "qty": "Q / h", "sigma"?: "sigma / sqrt(3)", "q"?: "..."}
//   {"type": "digital", "option": "call" | "put", "K": "60", "Q": "40", "qty": -1}
//   {"type": "knock-out" | "knock-in", "option": "call" | "put", "dir": "down" | "up", "K": "K", "H": "H", "qty": -1}
// Every instrument expires with the page's product (time to expiry tau; tau = 0 gives its
// payoff). A call or put may carry its own volatility and a continuous dividend yield q. An
// instrument with a "label" is also drawn on its own, as a component of the replica.

import { price, digitalPrice, barrierPrice } from './bs.js';
import { strikesOf, barrierLeg, payoffAtExpiry } from './legs.js';

// Arithmetic: numbers, names from the scope, + - * / ^ (power), unary minus, parentheses
// and sqrt(), and the comparisons < <= > >= (1 if true, 0 if not; lowest precedence), so a
// payoff can be written in pieces: "100 * (S >= 60) + S * (S < 60)". A number is returned
// as it is.
export function evaluate(expr, scope = {}) {
  if (typeof expr === 'number') return expr;
  const tokens = String(expr).match(/\d+\.?\d*(?:e[+-]?\d+)?|[A-Za-z_]\w*|[<>]=?|[-+*/^()]/g) || [];
  let i = 0;
  const peek = () => tokens[i];
  const take = () => tokens[i++];
  const fail = (msg) => {
    throw new Error(`replica expression "${expr}": ${msg}`);
  };
  const atom = () => {
    const t = take();
    if (t === undefined) fail('unexpected end');
    if (t === '(') {
      const v = compare();
      if (take() !== ')') fail('missing )');
      return v;
    }
    if (t === '-') return -power();
    if (t === '+') return power();
    if (/^\d/.test(t)) return Number(t);
    if (t === 'sqrt') {
      if (take() !== '(') fail('sqrt needs (');
      const v = sum();
      if (take() !== ')') fail('missing )');
      return Math.sqrt(v);
    }
    if (t in scope) return scope[t];
    return fail(`unknown name ${t}`);
  };
  const power = () => {
    const b = atom();
    if (peek() === '^') {
      take();
      return b ** power();
    }
    return b;
  };
  const product = () => {
    let v = power();
    while (peek() === '*' || peek() === '/') v = take() === '*' ? v * power() : v / power();
    return v;
  };
  const sum = () => {
    let v = product();
    while (peek() === '+' || peek() === '-') v = take() === '+' ? v + product() : v - product();
    return v;
  };
  const compare = () => {
    const v = sum();
    if (!/^[<>]/.test(peek() || '')) return v;
    const op = take();
    const w = sum();
    return Number(op === '<' ? v < w : op === '<=' ? v <= w : op === '>' ? v > w : v >= w);
  };
  const v = compare();
  if (i !== tokens.length) fail(`unexpected ${tokens[i]}`);
  return v;
}

// Black-Scholes with a continuous dividend yield q: e^{-q tau} times the price with rate r - q.
export const priceWithYield = (type, S, K, tau, sigma, r, q) => Math.exp(-q * tau) * price(type, S, K, tau, sigma, r - q);

// Numbers in descriptions: at most 2 decimals, trailing zeros dropped, true minus.
const num = (v) => (v < 0 ? '−' : '') + String(+Math.abs(v).toFixed(2));
const pct = (v) => `${+(100 * v).toFixed(2)}%`;

// Instruments with their parameters evaluated in scope:
// [{desc, label, qty, value(S, tau, sigma, r)}].
export function instruments(list, scope) {
  const ev = (x) => evaluate(x, scope);
  return list.map((it) => ({ ...instrument(it, ev), label: it.label }));
}

// One instrument: {desc, qty, value(S, tau, sigma, r)}.
function instrument(it, ev) {
  const qty = ev(it.qty ?? 1);
  if (it.type === 'bond') {
    const face = ev(it.face);
    return { desc: `zero-coupon bond, face ${num(face)}`, qty, value: (S, tau, sigma, r) => face * Math.exp(-r * tau) };
  }
  if (it.type === 'share') return { desc: 'share', qty, value: (S) => S };
  if (it.type === 'call' || it.type === 'put') {
    const K = ev(it.K);
    const vol = it.sigma != null ? ev(it.sigma) : null;
    const q = it.q != null ? ev(it.q) : 0;
    const desc = `${it.type}, K = ${num(K)}` + (vol != null ? `, σ = ${pct(vol)}` : '') + (it.q != null ? `, yield ${pct(q)}` : '');
    return { desc, qty, value: (S, tau, sigma, r) => priceWithYield(it.type, S, K, tau, vol ?? sigma, r, q) };
  }
  if (it.type === 'digital') {
    const K = ev(it.K);
    const Q = ev(it.Q);
    return { desc: `digital ${it.option}, K = ${num(K)}, pays ${num(Q)}`, qty, value: (S, tau, sigma, r) => digitalPrice(it.option, S, K, tau, sigma, r, Q) };
  }
  if (it.type === 'knock-out' || it.type === 'knock-in') {
    const K = ev(it.K);
    const H = ev(it.H);
    const knock = it.type.slice(6);
    return { desc: `${it.dir}-and-${knock} ${it.option}, K = ${num(K)}, H = ${num(H)}`, qty, value: (S, tau, sigma, r) => barrierPrice(it.option, S, K, H, tau, sigma, r, it.dir, knock) };
  }
  throw new Error(`replica: unknown instrument type ${it.type}`);
}

// Value of the portfolio at spot S, time to expiry tau.
export const replicaValue = (insts, S, tau, sigma, r) => insts.reduce((v, it) => v + it.qty * it.value(S, tau, sigma, r), 0);

// Names usable in the expressions: the levels (K or K1…, H), the replica's own controls,
// the payout Q of a digital leg, the coupon c of a note, and sigma, r, T in decimals and years.
const replicaScope = (strat, levels, own, { sigma, r, T }) => ({
  ...levels, ...own, Q: strat.legs.find((L) => L.Q != null)?.Q, c: strat.coupon, sigma, r, T,
});

// The product's reference levels: K (or K1, K2, …) and H.
export function levelsOf(strategy) {
  const ks = strikesOf(strategy);
  const b = barrierLeg(strategy);
  return { ...(ks.length === 1 ? { K: ks[0] } : Object.fromEntries(ks.map((k, i) => [`K${i + 1}`, k]))), ...(b ? { H: b.H } : {}) };
}

// The state of a replication chart: its fixed market (mkt), the replica's own controls (own)
// with the default preset applied, the product's maturity T, the scope of the expressions
// (with the derived names of "let"), and the presets: apply(p) sets them, isOn(p) tells
// whether the state already is p.
export function replicaSetup(replica, strategy) {
  const T = strategy.legs.length ? Math.min(...strategy.legs.map((L) => L.T)) : null;
  const mkt = { ...replica.market };
  const own = Object.fromEntries((replica.controls || []).map((c) => [c.key, c.value]));
  const levels = levelsOf(strategy);
  const scope = () => {
    const s = replicaScope(strategy, levels, own, { sigma: mkt.sigma, r: mkt.r, T });
    for (const [k, e] of Object.entries(replica.let || {})) s[k] = evaluate(e, s);
    return s;
  };
  const targets = (p) => {
    const s = scope();
    return Object.entries(p.set).map(([k, e]) => [k, evaluate(e, s)]);
  };
  const apply = (p) => {
    for (const [k, v] of targets(p)) if (k in own) own[k] = v; else mkt[k] = v;
  };
  const isOn = (p) => targets(p).every(([k, v]) => Math.abs((k in own ? own[k] : mkt[k]) - v) < 1e-9);
  const start = (replica.presets || []).find((p) => p.label === replica.default);
  if (start) apply(start);
  return { T, mkt, own, levels, scope, apply, isOn };
}

// The product's payoff at expiry: the JSON's payoff expression in S, or the engine's.
export const productPayoff = (replica, strategy, scope, S) => (replica.product?.payoff ? evaluate(replica.product.payoff, { ...scope, S }) : payoffAtExpiry(strategy, S));
