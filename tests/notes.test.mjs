// Run with: node tests/notes.test.mjs
// Isabella Lai's two notes: the estimator of the KDE note (assets/js/kde.js) against its
// properties, and the worked box-spread example of the box note (assets/js/box.js) against
// the values printed in the note. Plain Node.

import { kde, kdeCdf, scott, moments, ecdf, pObs, pKde, esEmp, esKde, weightsOf } from '../assets/js/kde.js';
import { normPdf } from '../assets/js/bs.js';
import { mulberry32, polar } from '../assets/js/mc.js';
import { example, EXAMPLE, syntheticQuotes, midpointFit, parityBounds } from '../assets/js/box.js';
import { readFileSync, readdirSync } from 'node:fs';

let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => (ok ? passed++ : failures.push(`${name}${detail ? '  ' + detail : ''}`));
const near = (name, got, want, tol) => check(name, Math.abs(got - want) <= tol, `got ${got}, want ${want}, tol ${tol}`);
function section(title, fn) {
  const before = failures.length;
  fn();
  console.log(`${failures.length === before ? 'ok  ' : 'FAIL'}  ${title}`);
}

// Inverse of the standard normal CDF (Acklam, then one Newton step on normCdf).
function normInv(p) {
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  let x;
  if (p < lo) {
    const q = Math.sqrt(-2 * Math.log(p));
    x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else if (p > 1 - lo) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    x = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else {
    const q = p - 0.5, r = q * q;
    x = ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  return x;
}

// Trapezoid rule on a fine grid (spectrally accurate for sums of Gaussians).
function integrate(f, a, b, n = 20000) {
  const h = (b - a) / n;
  let s = 0.5 * (f(a) + f(b));
  for (let k = 1; k < n; k++) s += f(a + k * h);
  return s * h;
}

// Samples: skewed P&L-like draws (a short-straddle-like mix: small gains, rare large losses).
function sample(seed, n) {
  const u = mulberry32(seed);
  const z = polar(u);
  return Array.from({ length: n }, () => {
    const g = z();
    return u() < 0.06 ? -8 + 4 * g : 0.6 + 0.8 * g;
  });
}

section('KDE: integrates to one, variance = weighted variance + b^2, Scott as SciPy', () => {
  for (const [seed, n, weighted] of [[1, 155, false], [2, 40, true], [3, 400, false], [4, 12, true]]) {
    const x = sample(seed, n);
    const w = weighted ? Array.from(x, (_, i) => 1 + (i % 5)) : null;
    const W = weightsOf(x, w);
    const b = scott(x, w);
    const f = kde(x, w, b);
    const lo = Math.min(...x) - 12 * b, hi = Math.max(...x) + 12 * b;
    near(`sample ${seed}: integral`, integrate(f, lo, hi), 1, 1e-6);
    const mean = integrate((t) => t * f(t), lo, hi);
    const varK = integrate((t) => (t - mean) ** 2 * f(t), lo, hi, 40000);
    const m = moments(x, w);
    near(`sample ${seed}: variance`, varK, m.variance + b * b, 1e-9 * Math.max(1, m.variance));
    // SciPy: sd with aweights (sum w (x - m)^2 / (1 - sum w^2)), n_eff = 1 / sum w^2.
    const w2 = W.reduce((s, v) => s + v * v, 0);
    near(`sample ${seed}: Scott bandwidth`, b, Math.sqrt(m.variance / (1 - w2)) * (1 / w2) ** -0.2, 1e-12);
  }
  // Equal weights, n = 155: smoothing adds s^2 n^(-2/5) = 0.133 s^2, the KDE's sd is 1.061 s.
  const n = 155;
  near('n = 155: smoothing adds 0.133 s^2', n ** -0.4, 0.133, 5e-4);
  near('n = 155: KDE sd 1.061 s', Math.sqrt((n - 1) / n + n ** -0.4), 1.061, 5e-4);
  check('all outcomes equal: the rule is undefined', Number.isNaN(scott([2, 2, 2])));
});

section('loss probability: pKde matches a direct integral of the density; pObs counts', () => {
  const x = sample(5, 155);
  const b = scott(x);
  for (const L of [1, 3, 6, 10]) {
    const direct = integrate(kde(x, null, b), Math.min(...x) - 14 * b, -L, 40000);
    near(`L = ${L}`, pKde(x, null, b, L), direct, 1e-8);
    near(`pObs L = ${L}`, pObs(x, null, L), x.filter((v) => v <= -L).length / x.length, 1e-15);
  }
});

section('expected shortfall: esEmp <= esKde <= esEmp + b phi(Phi^-1(alpha)) / alpha, 1,000 samples', () => {
  let bad = 0, worst = '';
  for (let k = 0; k < 1000; k++) {
    const u = mulberry32(1000 + k);
    const n = 20 + Math.floor(u() * 300);
    const x = sample(5000 + k, n);
    const w = k % 3 === 0 ? Array.from(x, () => 0.2 + u()) : null;
    const alpha = [0.01, 0.05, 0.1, 0.25][k % 4];
    const b = scott(x, w) * [0.5, 1, 2][k % 3];
    const e = esEmp(x, w, alpha), s = esKde(x, w, b, alpha);
    const gap = (b * normPdf(normInv(alpha))) / alpha;
    if (!(e <= s + 1e-9 && s <= e + gap + 1e-9)) {
      bad++;
      worst = `k ${k}: emp ${e}, kde ${s}, bound ${e + gap}`;
    }
  }
  check('bounds hold on every sample', bad === 0, worst);
  // At 5% the gap is 2.063 b.
  near('gap at 5%: 2.063 b', normPdf(normInv(0.05)) / 0.05, 2.063, 5e-4);
  // 155 equal weights at 5%: the seven worst and 75% of the eighth, over 7.75.
  const x = Array.from({ length: 155 }, (_, i) => i - 100);
  near('fractional n alpha', esEmp(x, null, 0.05), -(x.slice(0, 7).reduce((s, v) => s + v, 0) + 0.75 * x[7]) / 7.75, 1e-9);
  // The maximiser is the KDE's alpha-quantile.
  const y = sample(9, 155), b = scott(y);
  const { q } = esKde(y, null, b, 0.05, { withQuantile: true });
  near('q is the 5% quantile of the KDE', kdeCdf(y, null, b)(q), 0.05, 1e-10);
});

section('point masses: the bull call spread of the note puts at least 49.6% of the KDE outside [0, 1]', () => {
  // 38 entries paid nothing, 96 the full width, one in between, out of 135.
  const U = [...Array(38).fill(0), ...Array(96).fill(1), 0.7];
  const F = ecdf(U);
  near('ECDF jump at 0', F(0), 38 / 135, 1e-15);
  near('ECDF before 1', F(0.99), 39 / 135, 1e-15);
  near('ECDF at 1', F(1), 1, 1e-12);
  for (const mult of [0.05, 0.5, 1, 2, 10]) {
    const b = scott(U) * mult;
    const C = kdeCdf(U, null, b);
    const outside = C(0) + (1 - C(1));
    check(`bandwidth ${mult} x Scott: outside mass ${(100 * outside).toFixed(2)}% >= 49.6%`, outside >= (38 + 96) / (2 * 135) - 1e-12);
  }
  near('(38 + 96) / (2 x 135) = 49.6%', (38 + 96) / 270, 0.496, 5e-4);
});

section('box note: the worked 3-strike example reproduces every printed value', () => {
  const e = example();
  // To the printed precision: within half a unit of the last printed digit.
  const printed = (name, got, text) => {
    const dp = (text.split('.')[1] || '').length;
    near(name, got, +text, 0.5 * 10 ** -dp + 1e-12);
  };
  printed('D', e.D, '0.99');
  printed('F', e.F, '6045.4545');
  printed('B bid', e.bid, '989.60');
  printed('B ask', e.ask, '990.40');
  check('two adjacent 500-point boxes', e.adjacent.length === 2);
  for (const b of e.adjacent) {
    printed(`adjacent ${b.L}/${b.H} bid`, b.bid, '494.60');
    printed(`adjacent ${b.L}/${b.H} ask`, b.ask, '495.40');
  }
  printed('box-implied zero rate at mid (%)', 100 * e.rates.mid, '4.0201');
  printed('gross borrowing rate (%)', 100 * e.rates.borrow, '4.1818');
  printed('gross lending yield (%)', 100 * e.rates.lend, '3.8586');
  printed('borrower with $6 and $2 fees (%)', 100 * e.rates.borrowFees, '4.2140');
  printed('net index carry (%)', 100 * e.rates.carry, '3.0189');
  printed('fee-free limit', e.limits.free, '990.0498');
  printed('maximum debit', e.limits.buy, '989.9700');
  printed('minimum credit', e.limits.sell, '990.1296');
  printed('dividend claim', e.dividendClaim, '15.00');
  printed('q_eq (%)', 100 * e.qEq, '1.0013');
  printed('basket funding (%)', 100 * e.funding, '4.5189');
  printed('over the box midpoint (bp)', 1e4 * e.fundingOverBox, '49.87');
  printed('D lower bound', e.D_range[0], '0.9896');
  printed('D upper bound', e.D_range[1], '0.9904');
  printed('F lower bound', e.F_range[0], '6045.2525');
  printed('F upper bound', e.F_range[1], '6045.6566');
  printed('carry lower bound (%)', 100 * e.carryRange[0], '3.0055');
  printed('carry upper bound (%)', 100 * e.carryRange[1], '3.0322');
  check('narrowest-rate box 5,500/6,500', e.best.L === 5500 && e.best.H === 6500, JSON.stringify(e.best));
  printed('prepaid forward D F', e.intercept, '5985');
  // The midpoint fit through the three strikes: D and F exact, every residual zero.
  near('midpoint fit D', e.fit.D, 0.99, 1e-12);
  near('midpoint fit F', e.fit.F, e.F, 1e-9);
  check('all midpoint residuals vanish', e.fit.residuals.every((r) => Math.abs(r) < 1e-9));
  // parity_bounds on a chain with a missing side and on incompatible quotes.
  const K = EXAMPLE.K;
  const q = syntheticQuotes(EXAMPLE.prices, [[1, 1, 1, 1], [1, 0, 0, 1], [1, 1, 1, 1]]);
  const pb = parityBounds(K, q);
  check('a missing side widens the bounds', pb.h[0] <= 1 / e.D_range[1] + 1e-12 && pb.h[1] >= 1 / e.D_range[0] - 1e-12);
  let threw = '';
  try { parityBounds(K, [{ lo: 600, hi: 601 }, { lo: 590, hi: 591 }, { lo: 700, hi: 701 }]); } catch (err) { threw = err.message; }
  check('incompatible quotes are refused', /incompatible/.test(threw), threw);
  let nf = '';
  try { midpointFit([1, 2], [{ lo: 1, hi: 1 }, { lo: 2, hi: 2 }]); } catch (err) { nf = err.message; }
  check('a rising line has no positive discount', /nonpositive/.test(nf), nf);
});

// Batch 14: the data of her ten figures, rebuilt natively (assets/js/note-figures.js) from
// _gen/notes/ (scripts/notes/build_figures.py, kde_inputs.mjs): each file's shape, finite values
// and the counts its caption states; no quote outside the one example; no image left.
section('her ten figures: the files of _gen/notes/', () => {
  const dir = new URL('../_gen/notes/', import.meta.url);
  const J = (n) => JSON.parse(readFileSync(new URL(`${n}.json`, dir), 'utf8'));
  const finite = (a) => a.length > 0 && a.every(Number.isFinite);
  const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  check('eight files', files.join() === 'box-daily-paths.json,box-discount-and-rate.json,box-funding-curve.json,box-parity-residuals.json,box-tenor-and-index.json,box-width-and-kde.json,kde-expiry-atoms.json,kde-short-straddle.json', files.join());
  for (const f of files) {
    const text = readFileSync(new URL(f, dir), 'utf8');
    const quotes = /"(bid|ask|call_bid|call_ask|put_bid|put_ask|bid_size|ask_size)"/.test(text);
    check(`${f}: no quote outside the daily-paths example`, f === 'box-daily-paths.json' || !quotes);
  }
  // 1. daily-paths: 20 days of one call and put, the index.
  const dp = J('box-daily-paths');
  check('daily-paths: 20 trading days, 4 to 29 Aug 2025', dp.dates.length === 20 && dp.counts.days === 20 && dp.dates[0] === '2025-08-04' && dp.dates.at(-1) === '2025-08-29');
  for (const k of ['call_bid', 'call_ask', 'put_bid', 'put_ask', 'index_close', 'index_1545']) check(`daily-paths: ${k} finite, one per day`, dp[k].length === 20 && finite(dp[k]));
  check('daily-paths: bid <= ask', dp.call_bid.every((b, i) => b <= dp.call_ask[i]) && dp.put_bid.every((b, i) => b <= dp.put_ask[i]));
  check('daily-paths: strike 6,500, expiry 21 Nov 2025', dp.strike === 6500 && dp.expiry === '2025-11-21');
  // 2 and 5. discount-and-rate (pair-density draws the same pairs): 15,390 pairs over 192 strikes,
  // the rate of each pair -ln D / tau_c.
  const dr = J('box-discount-and-rate');
  check('discount-and-rate: 15,390 pairs over 192 strikes, as her caption', dr.counts.pairs === 15390 && dr.counts.strikes === 192 && dr.width.length === 15390 && dr.D.length === 15390 && dr.rate.length === 15390);
  check('discount-and-rate: finite, widths >= 100', finite(dr.width) && finite(dr.D) && finite(dr.rate) && dr.width.every((w) => w >= 100));
  let worst = 0;
  dr.D.forEach((D, i) => { worst = Math.max(worst, Math.abs(100 * (-Math.log(D) / dr.tau_c) - dr.rate[i])); });
  check('discount-and-rate: rate = -ln D / tau_c (% continuous)', worst < 0.01, String(worst));
  near('discount-and-rate: the midpoint fit near hers (D)', dr.stats.fit_D, dr.stats.her_fit_D, 2e-4);
  // 3. width-and-kde: one spread per pair.
  const wk = J('box-width-and-kde');
  check('width-and-kde: one spread per pair', wk.spread_bp.length === 15390 && wk.width.length === 15390 && finite(wk.spread_bp));
  check('width-and-kde: median inside the data', wk.stats.median_bp > wk.stats.min_bp && wk.stats.median_bp < wk.stats.max_bp);
  // 4. parity-residuals: all 192 strikes, the residuals of a least-squares fit average about zero.
  const pr = J('box-parity-residuals');
  check('parity-residuals: 192 strikes, as her caption', pr.strike.length === 192 && pr.residual.length === 192 && pr.counts.strikes === 192 && finite(pr.residual));
  check('parity-residuals: strikes rising, within 10% of the index', pr.strike.every((k, i) => !i || k > pr.strike[i - 1]) && pr.strike.every((k) => Math.abs(k / pr.S - 1) <= 0.1 + 1e-9));
  // 6. funding-curve: four expiries, their strikes as hers, rates inside their ranges, three forwards.
  const fc = J('box-funding-curve');
  check('funding-curve: four expiries, strikes 231, 220, 192, 170 as hers', fc.expiries.length === 4 && fc.counts.strikes.join() === '231,220,192,170' && fc.counts.her_strikes.join() === '231,220,192,170');
  check('funding-curve: each rate inside its feasible range', fc.expiries.every((e) => e.lo <= e.rate && e.rate <= e.hi));
  check('funding-curve: three forwards, four Treasury points', fc.forwards.length === 3 && fc.zero.length === 4 && finite(fc.forwards.map((f) => f.rate)) && finite(fc.zero.map((z) => z.z)));
  // 7. tenor-and-index: forwards rising with the fixing, inside their ranges.
  const ti = J('box-tenor-and-index');
  check('tenor-and-index: four fixings, F rising, inside its range', ti.expiries.length === 4 && ti.expiries.every((e, i) => e.F_lo <= e.F && e.F <= e.F_hi && (!i || e.F > ti.expiries[i - 1].F)));
  // 8 and 9. the short straddle: 155 entries, 2 Jan to 15 Aug 2025, three horizons.
  const ss = J('kde-short-straddle');
  check('short-straddle: 155 entries, 2 Jan to 15 Aug 2025, as her text', ss.dates.length === 155 && ss.counts.entries === 155 && ss.dates[0] === '2025-01-02' && ss.dates.at(-1) === '2025-08-15');
  for (const h of [1, 2, 3, 4, 5, 10]) check(`short-straddle: H = ${h}, one finite outcome per entry`, ss[`H${h}`].length === 155 && finite(ss[`H${h}`]));
  check('short-straddle: the calendar runs from the first entry to the last mark, 29 Aug 2025 (her final exit)', ss.days[0] === ss.dates[0] && ss.days.length >= ss.dates.length + 5 && ss.days.includes('2025-08-29') && ss.dates.every((x, k) => ss.days[k] === x));
  check('short-straddle: the first entry expires 21 Feb 2025, as hers', ss.first.date === '2025-01-02' && ss.first.expiry === '2025-02-21' && Math.abs(ss.first.premium - (ss.first.call + ss.first.put)) < 0.011);
  const sorted = [...ss.H5].sort((a, c) => a - c);
  check('short-straddle: the five-day median positive and the mean negative, as hers', sorted[77] > 0 && ss.H5.reduce((a, c) => a + c, 0) < 0);
  // 10. expiry-atoms: 135 entries through 18 Jul 2025, seven expiries, U in [0, 1].
  const ea = J('kde-expiry-atoms');
  check('expiry-atoms: 135 entries over 7 expiries, as her text', ea.rows.length === 135 && ea.counts.entries === 135 && ea.counts.expiries === 7 && new Set(ea.rows.map((r) => r.expiry)).size === 7);
  check('expiry-atoms: U in [0, 1], counts add up', ea.rows.every((r) => r.U >= 0 && r.U <= 1) && ea.counts.zero + ea.counts.one + ea.counts.interior === 135 && ea.rows.filter((r) => r.U === 0).length === ea.counts.zero);
  check('expiry-atoms: U from the settlement', ea.rows.every((r) => Math.abs(Math.min(1, Math.max(0, (r.settle - r.K) / r.W)) - r.U) < 1e-3));
  // The pages: a native figure for each of the ten, no image left.
  const root = new URL('../', import.meta.url);
  const box = readFileSync(new URL('volatility/box-spreads.html', root), 'utf8');
  const pnl = readFileSync(new URL('trade/pnl-distribution.html', root), 'utf8');
  const js = readFileSync(new URL('assets/js/note-figures.js', root), 'utf8');
  const want = ['daily-paths', 'discount-and-rate', 'width-and-kde', 'parity-residuals', 'pair-density', 'funding-curve', 'tenor-and-index', 'short-straddle', 'bandwidth-and-left-tail', 'expiry-atoms'];
  for (const w of want) check(`figure ${w}: in its page and drawn by note-figures.js`, (box + pnl).includes(`data-fig="${w}"`) && js.includes(`'${w}': [`));
  check('no image in the notes', !/<img /.test(box + pnl));
});

console.log(`\n${passed} checks passed, ${failures.length} failed.`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures.slice(0, 40)) console.log('  ' + f);
  process.exit(1);
}
