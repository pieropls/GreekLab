// Replicating portfolios of the exotic pages (pure functions, no DOM).
//
// A page's replica JSON lists instruments, each with a quantity and parameters written as
// arithmetic in the page's parameters (K or K1…, H, Q, c, sigma, r, T and the replica's own
// controls, such as h):
//   {"type": "bond", "face": "100 + c", "qty": 1}
//   {"type": "share", "qty": 1}
//   {"type": "call" | "put", "K": "K - h", "qty": "Q / h", "sigma"?: "sigma / sqrt(3)", "q"?: "..."}
//   {"type": "digital", "option": "call" | "put", "K": "H", "Q": "H - K", "qty": -1}
//   {"type": "knock-out", "option": "call" | "put", "dir": "down" | "up", "K": "K", "H": "H", "qty": -1}
// Every instrument expires with the page's product (time to expiry tau). A call or put may
// carry its own volatility and a continuous dividend yield q.

import { price, digitalPrice, barrierPrice } from './bs.js';

// Arithmetic: numbers, names from the scope, + - * / ^ (power), unary minus, parentheses
// and sqrt(). A number is returned as it is.
export function evaluate(expr, scope = {}) {
  if (typeof expr === 'number') return expr;
  const tokens = String(expr).match(/\d+\.?\d*(?:e[+-]?\d+)?|[A-Za-z_]\w*|[-+*/^()]/g) || [];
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
      const v = sum();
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
  const v = sum();
  if (i !== tokens.length) fail(`unexpected ${tokens[i]}`);
  return v;
}

// Black-Scholes with a continuous dividend yield q: e^{-q tau} times the price with rate r - q.
export const priceWithYield = (type, S, K, tau, sigma, r, q) => Math.exp(-q * tau) * price(type, S, K, tau, sigma, r - q);

// Numbers in descriptions: at most 2 decimals, trailing zeros dropped, true minus.
const num = (v) => (v < 0 ? '−' : '') + String(+Math.abs(v).toFixed(2));
const pct = (v) => `${+(100 * v).toFixed(2)}%`;

// Instruments with their parameters evaluated in scope: [{desc, qty, value(S, tau, sigma, r)}].
export function instruments(list, scope) {
  const ev = (x) => evaluate(x, scope);
  return list.map((it) => {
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
    if (it.type === 'knock-out') {
      const K = ev(it.K);
      const H = ev(it.H);
      return { desc: `${it.dir}-and-out ${it.option}, K = ${num(K)}, H = ${num(H)}`, qty, value: (S, tau, sigma, r) => barrierPrice(it.option, S, K, H, tau, sigma, r, it.dir, 'out') };
    }
    throw new Error(`replica: unknown instrument type ${it.type}`);
  });
}

// Value of the portfolio at spot S, time to expiry tau.
export const replicaValue = (insts, S, tau, sigma, r) => insts.reduce((v, it) => v + it.qty * it.value(S, tau, sigma, r), 0);

// Names usable in the expressions: the levels (K or K1…, H), the replica's own controls,
// the payout Q of a digital leg, the coupon c of a note, and sigma, r, T in decimals and years.
export const replicaScope = (strat, levels, own, { sigma, r, T }) => ({
  ...levels, ...own, Q: strat.legs.find((L) => L.Q != null)?.Q, c: strat.coupon, sigma, r, T,
});
