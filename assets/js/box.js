// The worked example of "Recovering many objects from box spreads" (Isabella Lai's note,
// volatility/box-spreads.html): three SPX strikes, their call and put quotes, and every
// number the note prints from them, computed by the note's formulas and by its Python
// functions ported to JavaScript (synthetic_quotes, box_rows, midpoint_fit, parity_bounds).
// The page draws its first four figures from these; tests/notes.test.mjs checks them
// against the printed values. Pure, no DOM.

// Spot 6,000, $100 multiplier, a quarter-year tenor, quotes in index points (call bid, call
// ask, put bid, put ask), one contract on every side; fees $6 at entry, $2 at exercise; a
// 4.00% target rate; a 1.50% dividend estimate.
export const EXAMPLE = {
  S: 6000, M: 100, tau: 0.25, target: 0.04, fees: { entry: 6, exit: 2 }, q: 0.015,
  K: [5500, 6000, 6500],
  prices: [[558.9, 559.1, 18.9, 19.1], [144.9, 145.1, 99.9, 100.1], [24.9, 25.1, 474.9, 475.1]],
};

// Synthetic bid lo = call bid - put ask and ask hi = call ask - put bid at each strike, with
// the sizes that limit them (a side without size is NaN).
export function syntheticQuotes(prices, sizes = prices.map(() => [1, 1, 1, 1])) {
  return prices.map(([cb, ca, pb, pa], i) => {
    const [ncb, nca, npb, npa] = sizes[i];
    const nlo = Math.min(ncb, npa), nhi = Math.min(nca, npb);
    return { lo: nlo > 0 ? cb - pa : NaN, hi: nhi > 0 ? ca - pb : NaN, nlo, nhi };
  });
}

// Every box: lower strike L against each higher strike H, its width, bid (sale proceeds)
// and ask (purchase cost), and the sizes of the short and the long box.
export function boxRows(K, q) {
  const out = [];
  for (let i = 0; i < K.length - 1; i++) for (let j = i + 1; j < K.length; j++)
    out.push({ L: K[i], H: K[j], W: K[j] - K[i], bid: q[i].lo - q[j].hi, ask: q[i].hi - q[j].lo, nshort: Math.min(q[i].nlo, q[j].nhi), nlong: Math.min(q[i].nhi, q[j].nlo) });
  return out;
}

// Midpoint fit: the least-squares line through the synthetic midpoints; D is minus its slope,
// F its zero crossing.
export function midpointFit(K, q) {
  const keep = K.map((k, i) => [k, q[i]]).filter(([, x]) => Number.isFinite(x.lo) && Number.isFinite(x.hi) && x.lo <= x.hi);
  if (keep.length < 2) throw new Error('need two quoted strikes');
  const k = keep.map(([v]) => v), y = keep.map(([, x]) => (x.lo + x.hi) / 2);
  const km = k.reduce((s, v) => s + v, 0) / k.length, ym = y.reduce((s, v) => s + v, 0) / y.length;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < k.length; i++) {
    sxy += (k[i] - km) * (y[i] - ym);
    sxx += (k[i] - km) ** 2;
  }
  const D = -sxy / sxx;
  if (D <= 0) throw new Error('nonpositive implied discount');
  const F = km + ym / D;
  if (F <= 0) throw new Error('nonpositive implied forward');
  return { D, F, residuals: k.map((v, i) => y[i] - D * (F - v)) };
}

// The extremes of h = 1/D and F over every line compatible with the quotes:
// K_i + h lo_i <= F <= K_i + h hi_i, h, F >= 0. A linear program in two variables, solved
// exactly by its vertices (intersections of two constraint lines that satisfy all the
// others); an extreme beyond 1e9 is infinite.
export function parityBounds(K, q) {
  const rows = []; // a h + c F <= b
  K.forEach((k, i) => {
    if (Number.isFinite(q[i].lo)) rows.push([q[i].lo, -1, -k]);
    if (Number.isFinite(q[i].hi)) rows.push([-q[i].hi, 1, k]);
  });
  if (!rows.length) throw new Error('no quoted sides');
  const BIG = 1e9;
  const all = [...rows, [-1, 0, 0], [0, -1, 0], [1, 0, BIG], [0, 1, BIG]];
  const feasible = (h, F) => all.every(([a, c, b]) => a * h + c * F <= b + 1e-9 * (1 + Math.abs(b)));
  const pts = [];
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const [a1, c1, b1] = all[i], [a2, c2, b2] = all[j];
    const det = a1 * c2 - a2 * c1;
    if (Math.abs(det) < 1e-14) continue;
    const h = (b1 * c2 - b2 * c1) / det, F = (a1 * b2 - a2 * b1) / det;
    if (feasible(h, F)) pts.push([h, F]);
  }
  if (!pts.length) throw new Error('incompatible strike quotes');
  const hs = pts.map((p) => p[0]), Fs = pts.map((p) => p[1]);
  const lim = (v) => (v >= BIG * (1 - 1e-12) ? Infinity : v);
  const out = { h: [Math.min(...hs), lim(Math.max(...hs))], F: [Math.min(...Fs), lim(Math.max(...Fs))] };
  if (Math.min(out.h[1], out.F[1]) <= 0) throw new Error('no positive discount and forward');
  return out;
}

// The debit and credit limits of one box at a target rate r (continuous) over tau, with fees
// cv at premium and cu at exercise settlement, in points: B_max^buy and B_min^sell.
export function limits({ W, M, r, tau, cv = 0, cu = 0 }) {
  const df = Math.exp(-r * tau);
  return { buy: ((M * W - cu) * df - cv) / M, sell: ((M * W + cu) * df + cv) / M };
}

// Every number the note prints from the example.
export function example(e = EXAMPLE) {
  const { K, prices, S, M, tau } = e;
  const q = syntheticQuotes(prices);
  const mid = prices.map(([cb, ca, pb, pa]) => [(cb + ca) / 2, (pb + pa) / 2]);
  const y = mid.map(([c, p]) => c - p);
  const boxes = boxRows(K, q);
  const outer = boxes.find((b) => b.L === K[0] && b.H === K[2]);
  const W = outer.W;
  const B = y[0] - y[2];
  const D = B / W;
  const F = K[1] + y[1] / D;
  const fit = midpointFit(K, q);
  const pb = parityBounds(K, q);
  // The narrowest two-sided rate interval among usable boxes, in basis points.
  let best = null;
  for (const b of boxes) {
    if (!(b.nshort >= 1 && b.nlong >= 1 && b.bid > 0 && b.ask >= b.bid)) continue;
    const bp = (1e4 * Math.log1p((b.ask - b.bid) / b.bid)) / tau;
    if (!best || bp < best.bp || (bp === best.bp && (b.L < best.L || (b.L === best.L && b.H < best.H)))) best = { bp, L: b.L, H: b.H };
  }
  const rate = -Math.log(D) / tau;
  const carry = Math.log(F / S) / tau;
  const { entry, exit } = e.fees;
  const free = limits({ W, M, r: e.target, tau });
  const fees = limits({ W, M, r: e.target, tau, cv: entry, cu: exit });
  return {
    q, y, mid, boxes, outer, W, B, D, F, fit, bounds: pb, best,
    intercept: D * F, // the parity line's value at K = 0, the prepaid forward D F
    bid: outer.bid, ask: outer.ask,
    adjacent: boxes.filter((b) => b.W === W / 2),
    rates: {
      mid: rate,
      borrow: Math.log((M * W) / (M * outer.bid)) / tau,
      lend: Math.log((M * W) / (M * outer.ask)) / tau,
      borrowFees: Math.log((M * W + exit) / (M * outer.bid - entry)) / tau,
      carry,
    },
    limits: { free: free.buy, buy: fees.buy, sell: fees.sell },
    dividendClaim: S - D * F,
    qEq: -Math.log((y[1] + D * K[1]) / S) / tau,
    funding: carry + e.q,
    fundingOverBox: carry + e.q - rate,
    D_range: [1 / pb.h[1], 1 / pb.h[0]],
    F_range: pb.F,
    carryRange: pb.F.map((f) => Math.log(f / S) / tau),
  };
}
