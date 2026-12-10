// Binomial trees (Price page, section 05). Pure: no DOM, deterministic, testable in Node.
// Specification: price-spec.md 5.2.
//
// CRR: u = e^{sigma sqrt(dt)}, d = 1/u, q = (e^{r dt} - d)/(u - d). Extended CRR (default):
// the tree starts two steps early (t = -2 dt) at S, so that step 2 (t = 0) holds S u^2, S,
// S d^2 and step 4 holds S at t = 2 dt: delta, gamma and theta come from nodes at t = 0.
// Leisen-Reimer: odd N, Peizer-Pratt inversion (method 2) for q and q'; Greeks from steps 1
// and 2 of the plain tree (biased by O(dt)). American put: V = max(continuation, K - S) at
// every node; an American call on a non-dividend stock takes the same rule and never binds.
//
// p = {S, K, T, sigma, r, type: 'call' | 'put', style: 'european' | 'american'}.

import { d1d2 } from './bs.js';

const now = () => (globalThis.performance ? globalThis.performance.now() : Date.now());

// Peizer-Pratt inversion, method 2.
function peizerPratt(z, n) {
  const k = z / (n + 1 / 3 + 0.1 / (n + 1));
  return 0.5 + Math.sign(z) * 0.5 * Math.sqrt(1 - Math.exp(-k * k * (n + 1 / 6)));
}

// Up and down factors, probability and step for a tree of n steps of width dt.
export function treeParams(p, { N = 100, method = 'crr' } = {}) {
  let n = Math.max(1, Math.round(N));
  if (method === 'lr' && n % 2 === 0) n += 1;
  const dt = p.T / n;
  const growth = Math.exp(p.r * dt);
  if (method === 'lr') {
    const { d1, d2 } = d1d2(p.S, p.K, p.T, p.sigma, p.r);
    const q = peizerPratt(d2, n);
    const qs = peizerPratt(d1, n);
    const u = (growth * qs) / q;
    const d = (growth - q * u) / (1 - q);
    return { n, dt, u, d, q, growth };
  }
  const u = Math.exp(p.sigma * Math.sqrt(dt));
  const d = 1 / u;
  return { n, dt, u, d, q: (growth - d) / (u - d), growth };
}

// Barrier options (price-exotics-spec.md 4.3): p.barrier = {H, dir: 'down' | 'up', knock: 'out',
// monitoring: 'continuous' | 'discrete', dates: n}. CRR, V = 0 at the nodes on the knocked-out
// side (S <= H down, S >= H up) at every step (continuous) or at the steps that are monitoring
// dates t_i = iT/n (discrete: N rounded up to a multiple of n). alignN (continuous): the
// Boyle-Lau number of steps N* = floor(m^2 sigma^2 T / ln(S/H)^2), m the smallest integer with
// N* >= N, so that a layer of nodes lies just on the knocked-out side of H. No extended tree.
export function boyleLauN(p, N) {
  const L = Math.abs(Math.log(p.S / p.barrier.H));
  const v = p.sigma * p.sigma * p.T;
  if (!(L > 0)) return Math.max(1, Math.round(N));
  let m = Math.max(1, Math.ceil(Math.sqrt((N * L * L) / v)) - 1);
  while (Math.floor((m * m * v) / (L * L)) < N) m++;
  return Math.floor((m * m * v) / (L * L));
}
// Every Boyle-Lau N* in [lo, hi].
export function boyleLauNs(p, lo, hi) {
  const out = [];
  for (let n = boyleLauN(p, lo); n <= hi; n = boyleLauN(p, n + 1)) out.push(n);
  return out;
}
function barrierSteps(p, N, alignN) {
  const b = p.barrier;
  if (b.monitoring === 'discrete') {
    const n = Math.max(1, Math.round(b.dates));
    return n * Math.ceil(Math.max(1, Math.round(N)) / n);
  }
  return alignN ? boyleLauN(p, N) : N;
}

export function tree(p, { N = 100, method = 'crr', extended = method === 'crr', keepNodes = false, display = null, alignN = false } = {}) {
  const t0 = now();
  const { K, type } = p;
  const american = p.style === 'american';
  const bar = p.barrier || null;
  const { n, dt, u, d, q, growth } = treeParams(p, { N: bar ? barrierSteps(p, N, alignN) : N, method });
  const ext = method === 'crr' && extended && !bar;
  // Barrier: knocked-out side (relative tolerance, so that an aligned layer at H counts) and
  // the steps at which it is checked.
  const knocked = !bar ? null : bar.dir === 'down' ? (s) => s <= bar.H * (1 + 1e-9) : (s) => s >= bar.H * (1 - 1e-9);
  const continuous = bar && bar.monitoring !== 'discrete';
  const every = bar && !continuous ? n / Math.max(1, Math.round(bar.dates)) : 1;
  const checked = (j) => !!bar && (continuous || (j > 0 && j % every === 0));
  const lead = ext ? 2 : 0; // steps before t = 0
  const steps = n + lead; // the last step is at T
  const disc = 1 / growth;
  const qu = disc * q;
  const qd = disc * (1 - q);
  const root = p.S;

  const lnU = Math.log(u);
  const lnD = Math.log(d);
  const up = new Float64Array(steps + 1);
  const dn = new Float64Array(steps + 1);
  up[0] = 1;
  dn[0] = 1;
  for (let i = 1; i <= steps; i++) {
    up[i] = up[i - 1] * u;
    dn[i] = dn[i - 1] * d;
  }
  const spot = (j, k) => root * up[k] * dn[j - k];
  const intrinsic = (s) => (type === 'call' ? Math.max(s - K, 0) : Math.max(K - s, 0));

  // Display surface, filled on the fly: each display tau maps to the step at t = T - tau.
  let surface = null;
  const byStep = new Map();
  let xsDisplay = null;
  if (display) {
    const nx = display.S.length;
    surface = { S: Float64Array.from(display.S), tau: Float64Array.from(display.tau), V: new Float64Array(nx * display.tau.length).fill(NaN) };
    xsDisplay = display.S.map((s) => Math.log(s));
    display.tau.forEach((tau, jy) => {
      const j = Math.round((p.T - tau) / dt) + lead;
      if (j < lead || j > steps) return;
      if (!byStep.has(j)) byStep.set(j, []);
      byStep.get(j).push(jy);
    });
  }
  function fillSurface(j, V) {
    const rows = byStep.get(j);
    if (!rows) return;
    const nx = xsDisplay.length;
    const x0 = Math.log(root) + j * lnD; // node k = 0, lowest spot
    const h = lnU - lnD;
    for (let ix = 0; ix < nx; ix++) {
      const f = (xsDisplay[ix] - x0) / h;
      let v = NaN;
      if (j === 0) {
        if (Math.abs(f) < 1e-9) v = V[0];
      } else if (f >= -1e-9 && f <= j + 1e-9) {
        const k = Math.min(Math.max(Math.floor(f), 0), j - 1);
        const w = f - k;
        v = (1 - w) * V[k] + w * V[k + 1];
      }
      if (bar && knocked(display.S[ix])) v = NaN;
      for (const jy of rows) surface.V[jy * nx + ix] = Number.isFinite(v) ? v : NaN;
    }
  }

  const nodes = keepNodes ? { t: [], S: [], V: [], exercised: american ? [] : null } : null;
  const boundary = american && type === 'put' ? new Float64Array(n + 1).fill(NaN) : null;
  const keep = (j, V, ex) => {
    if (!nodes || j < lead) return;
    const S = new Float64Array(j + 1);
    for (let k = 0; k <= j; k++) S[k] = spot(j, k);
    nodes.t.unshift((j - lead) * dt);
    nodes.S.unshift(S);
    nodes.V.unshift(Float64Array.from(V.subarray(0, j + 1)));
    if (ex) nodes.exercised.unshift(Uint8Array.from(ex.subarray(0, j + 1)));
  };

  const V = new Float64Array(steps + 1);
  const ex = american ? new Uint8Array(steps + 1) : null;
  for (let k = 0; k <= steps; k++) {
    V[k] = intrinsic(spot(steps, k));
    if (ex) ex[k] = V[k] > 1e-12 * K ? 1 : 0; // the node at K itself is not in the money
    if (checked(steps) && knocked(spot(steps, k))) V[k] = 0;
  }
  const mark = (j) => {
    if (!boundary || j < lead) return;
    let s = NaN;
    for (let k = j; k >= 0; k--) {
      if (ex[k]) {
        s = spot(j, k);
        break;
      }
    }
    boundary[j - lead] = s;
  };
  mark(steps);
  keep(steps, V, ex);
  fillSurface(steps, V);

  const saved = {};
  const want = ext ? [2, 4] : [0, 1, 2];
  if (want.includes(steps)) saved[steps] = Float64Array.from(V.subarray(0, steps + 1));
  for (let j = steps - 1; j >= 0; j--) {
    for (let k = 0; k <= j; k++) {
      const cont = qu * V[k + 1] + qd * V[k];
      if (american) {
        const g = intrinsic(spot(j, k));
        if (g > cont) {
          V[k] = g;
          ex[k] = 1;
        } else {
          V[k] = cont;
          ex[k] = 0;
        }
      } else {
        V[k] = cont;
      }
    }
    if (checked(j)) for (let k = 0; k <= j; k++) if (knocked(spot(j, k))) V[k] = 0;
    mark(j);
    keep(j, V, ex);
    fillSurface(j, V);
    if (want.includes(j)) saved[j] = Float64Array.from(V.subarray(0, j + 1));
  }

  let price;
  let delta;
  let gamma;
  let theta;
  if (ext) {
    // Step 2 holds S d^2, S, S u^2 at t = 0 (k = 0, 1, 2); step 4's middle node is S at 2 dt.
    const [vd, vm, vu] = saved[2];
    const Su = root * u * u;
    const Sd = root * d * d;
    price = vm;
    delta = (vu - vd) / (Su - Sd);
    gamma = ((vu - vm) / (Su - root) - (vm - vd) / (root - Sd)) / ((Su - Sd) / 2);
    theta = (saved[4][2] - vm) / (2 * dt);
  } else if (steps < 2) {
    // One step: the price only; the lattice Greeks need two steps.
    price = saved[0][0];
    delta = (saved[1][1] - saved[1][0]) / (root * u - root * d);
    gamma = NaN;
    theta = NaN;
  } else {
    const [v1d, v1u] = saved[1];
    const [v2dd, v2ud, v2uu] = saved[2];
    const S1u = root * u;
    const S1d = root * d;
    const S2uu = root * u * u;
    const S2ud = root * u * d;
    const S2dd = root * d * d;
    price = saved[0][0];
    delta = (v1u - v1d) / (S1u - S1d);
    gamma = ((v2uu - v2ud) / (S2uu - S2ud) - (v2ud - v2dd) / (S2ud - S2dd)) / ((S2uu - S2dd) / 2);
    theta = (v2ud - price) / (2 * dt);
  }

  return {
    price, delta, gamma, theta,
    valid: q > 0 && q < 1,
    nUsed: n,
    q, u, d, dt,
    nodes,
    boundary,
    surface,
    ms: now() - t0,
  };
}

// Prices against N for the zigzag chart: CRR, the average of CRR at N and N + 1, and
// Leisen-Reimer (odd N; an even N is priced at N + 1).
export function treeConvergence(p, { Ns, methods = ['crr', 'crr-avg', 'lr'] } = {}) {
  const out = { N: Ns.slice() };
  const crr = new Map();
  const crrAt = (n) => {
    if (!crr.has(n)) crr.set(n, tree(p, { N: n, method: 'crr', extended: false }).price);
    return crr.get(n);
  };
  if (methods.includes('crr')) out.crr = Ns.map(crrAt);
  if (methods.includes('crr-avg')) out['crr-avg'] = Ns.map((n) => (crrAt(n) + crrAt(n + 1)) / 2);
  if (methods.includes('lr')) out.lr = Ns.map((n) => tree(p, { N: n, method: 'lr' }).price);
  return out;
}
