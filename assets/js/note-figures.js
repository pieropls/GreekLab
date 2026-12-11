// Isabella Lai's ten data figures, rebuilt with the site's chart code (charts.js Plot, hover
// readouts, chips as legends) from the derived files of scripts/notes/build_figures.py in
// _gen/notes/: seven in the box-spread note (GreekLab's 15:45 SPX snapshot of 29 Aug 2025),
// three in the KDE note (the Trade engine's per-entry outcomes). Every density is kde.js's.
// Each <figure data-fig> keeps her caption; a title goes above, our numbers below.

import { Plot, C, el } from './charts.js';
import { kde, kdeCdf, ecdf, scott, pObs, pKde } from './kde.js';
import { fmt } from './ui.js';
import { fmtDate, dayNumber, isoOf } from './backtest.js';
import { dateTicks, legend, snapper } from './trade-ui.js';

const d3 = window.d3;
const BASE = new URL('../../_gen/notes/', import.meta.url).href;
const files = {};
const load = (name) => (files[name] ??= fetch(`${BASE}${name}.json`).then((r) => {
  if (!r.ok) throw new Error(`${name}.json: ${r.status}`);
  return r.json();
}));
const DOT = C.dot;
const LIGHT = '#7490E8';
// The maturity ramp of the site's charts, shortest horizon darkest.
const RAMP = [{ color: '#1E3FA8', dash: null }, { color: '#2F5BEA', dash: '2 3' }, { color: '#7490E8', dash: '6 4' }];
const nf = (v, dp = 0) => (Number.isFinite(v) ? (v < 0 ? '−' : '') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp }) : '–');
const usd = (v) => (v < 0 ? '−$' : '$') + nf(Math.abs(v));
const pc = (v, dp = 2) => `${nf(v, dp)}%`;
const row = (label, value, color = null) => `<div class="row"><span class="sw">${color ? `<svg width="20" height="10"><circle cx="10" cy="5" r="3.5" fill="${color}"/></svg>` : ''}</span><span class="lab">${label}</span><span class="val">${value}</span></div>`;
const head = (t) => `<div class="head">${t}</div>`;
const quantile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))];
// A domain holding the middle share of the values, padded by 5%; and how many fall outside.
function middle(values, share = 0.99) {
  const s = [...values].sort((a, b) => a - b);
  const [a, b] = [quantile(s, (1 - share) / 2), quantile(s, 1 - (1 - share) / 2)];
  const pad = 0.05 * (b - a || 1);
  return { domain: [a - pad, b + pad], out: s.filter((v) => v < a - pad || v > b + pad).length };
}
// A density from kde.js on n + 1 points of [lo, hi], times scale.
function curve(xs, b, [lo, hi], scale = 1, n = 240) {
  const f = kde(xs, null, b);
  return d3.range(n + 1).map((k) => {
    const t = lo + ((hi - lo) * k) / n;
    return [t, scale * f(t)];
  });
}
// An empirical CDF as a step line over [lo, hi].
function steps(F, [lo, hi], scale = 1) {
  const pts = [[lo, 0]];
  let prev = 0;
  for (const s of F.steps) {
    pts.push([s.x, scale * prev], [s.x, scale * s.F]);
    prev = s.F;
  }
  pts.push([hi, scale * prev]);
  return pts;
}

// The figure frame: her image out, the title above, the panels, her caption below; our
// numbers in a line under the caption.
function frame(fig, title, n = 2) {
  fig.querySelector('img')?.remove();
  fig.classList.add('nfig', 'dfig');
  const cap = fig.querySelector('figcaption');
  const panels = el('div', `panels${n === 1 ? ' one' : n === 3 ? ' three' : ''}`);
  fig.insertBefore(el('p', 'fig-title', title), cap);
  fig.insertBefore(panels, cap);
  return panels;
}
function panel(panels, title, height = 280) {
  const wrap = el('div', 'panel');
  wrap.append(el('p', 'panel-title', title));
  panels.appendChild(wrap);
  return new Plot(wrap, { height, highlight: false, ariaLabel: title });
}
const line = (fig, html, cls = 'fig-note') => fig.appendChild(el('p', cls, html));
const chips = (fig, items, shown, redraw) => fig.insertBefore(legend(items, shown, redraw), fig.querySelector('figcaption'));
const dateAxis = (days, label = 'date') => {
  const dom = [days[0], days.at(-1)];
  const t = dateTicks(dom);
  // Half-width panels: at most six ticks; months without the year when it does not change.
  const ticks = t.ticks.length > 6 ? t.ticks.filter((_, k) => k % 2 === 0) : t.ticks;
  const oneYear = isoOf(dom[0]).slice(0, 4) === isoOf(dom[1]).slice(0, 4);
  return { domain: dom, label: oneYear && dom[1] - dom[0] > 120 ? `${label}, ${isoOf(dom[0]).slice(0, 4)}` : label, ticks, format: oneYear && dom[1] - dom[0] > 120 ? (v) => t.format(v).replace(/ \d{4}$/, '') : t.format };
};
const short = (iso) => fmtDate(iso).replace(/ \d{4}$/, '');
// The line under the first rebuilt figure of each note.
const REBUILT = 'The figures in this note are rebuilt with GreekLab\'s 15:45 quotes for the same dates and expiries; counts and levels differ slightly from the end-of-day data the text describes.';

// ---------------------------------------------------------------------------
// The box-spread note (volatility/box-spreads.html)

// 1. The November 6,500 call and put through August, and the index: three panels, as hers.
function dailyPaths(fig, d) {
  const panels = frame(fig, `The November ${nf(d.strike)} call and put, August 2025`, 3);
  const days = d.dates.map(dayNumber);
  const X = { ...dateAxis(days), snap: snapper(days) };
  const tipHead = (v) => fmtDate(isoOf(v));
  const ser = (id, label, key, color, dash = null) => ({ id, label, color, width: 2, dash, points: days.map((x, k) => [x, d[key][k]]) });
  const quotes = (title, side) => panel(panels, title, 260).render({
    x: X, y: { label: 'index points', free: true, domain: d3.extent([...d[`${side}_bid`], ...d[`${side}_ask`]]) },
    tip: { head: tipHead, val: (v) => nf(v, 2), order: ['bid', 'ask'] },
    series: [ser('ask', 'ask', `${side}_ask`, LIGHT, '6 4'), ser('bid', 'bid', `${side}_bid`, C.accent)],
  }, false);
  quotes('Call bid and ask', 'call');
  quotes('Put bid and ask', 'put');
  panel(panels, 'The index', 260).render({
    x: X, y: { label: 'index level', free: true, domain: d3.extent([...d.index_close, ...d.index_1545]) },
    tip: { head: tipHead, val: (v) => nf(v, 2) },
    series: [ser('close', 'close, 16:00', 'index_close', C.ink), { ...ser('snap', 'our 15:45 level', 'index_1545', C.accent, '2 3'), width: 1.5 }],
  }, false);
  line(fig, `Bid solid, ask dashed. Our quotes at 15:45 on ${d.dates.length} trading days, ${fmtDate(d.dates[0])} to ${fmtDate(d.dates.at(-1))}; the index closes from FRED.`);
  line(fig, REBUILT);
}

// The pairs of the November expiry: width, discount D = B_mid / W and box rate, per pair.
const pairTip = (d) => (p) => head(`${nf(p[0])}-point box`) + row('discount factor', fmt(d.D[p[2]], 6)) + row('box rate', pc(d.rate[p[2]])) ;

// 2. Pairwise discount factor and box rate against strike width.
function discountAndRate(fig, d) {
  const panels = frame(fig, 'Pairwise discount factor and box rate');
  const W = d.width;
  const wDom = d3.extent(W);
  for (const [key, title, label, f, fit, fmtv] of [['D', 'Discount factor by strike width', 'discount factor', (v) => v, d.stats.fit_D, (v) => fmt(v, 6)], ['rate', 'Box rate by strike width', 'box rate (%, continuous)', (v) => v, d.stats.fit_rate, (v) => pc(v)]]) {
    const p = panel(panels, title);
    const m = middle(d[key]);
    p.render({
      x: { domain: wDom, label: 'strike width (points)' },
      y: { label, free: true, domain: m.domain, format: key === 'D' ? d3.format('.4f') : null },
      tip: { head: () => '', point: pairTip(d) },
      scatter: [{ id: 'pairs', color: DOT, r: 1.1, opacity: 0.35, points: W.map((w, k) => [w, f(d[key][k]), k]) }],
      series: [{ id: 'fit', label: 'fit', color: C.accent, width: 2, points: [[wDom[0], fit], [wDom[1], fit]] }],
      markers: [{ id: 'fitlab', axis: 'y', value: fit, label: `midpoint fit ${fmtv(fit)}` }],
    }, false);
    p.outside = m.out;
  }
  line(fig, `Ours: ${nf(d.counts.pairs)} pairs at least ${nf(100)} points wide over ${d.counts.strikes} strikes (hers ${nf(d.counts.her_pairs)} over ${d.counts.her_strikes}); midpoint fit D = ${fmt(d.stats.fit_D, 6)}, box rate ${pc(d.stats.fit_rate)} (hers ${fmt(d.stats.her_fit_D, 6)} and ${pc(d.stats.her_fit_rate)}). The axes hold the middle 99% of the pairs.`);
}

// 3. The bid-ask rate spread of each box, against width, and its density.
function widthAndKde(fig, d) {
  const panels = frame(fig, 'Box rate spread by strike width');
  const p1 = panel(panels, 'Rate spread by strike width');
  const p2 = panel(panels, 'Its density');
  const sp = d.spread_bp;
  const m = middle(sp);
  const dom = [Math.max(m.domain[0], d3.min(sp)), m.domain[1]];
  p1.render({
    x: { domain: d3.extent(d.width), label: 'strike width (points)' },
    y: { label: 'rate spread (bp)', domain: dom, format: d3.format(',') },
    tip: { head: () => '', point: (p) => head(`${nf(p[0])}-point box`) + row('rate spread', `${nf(p[1], 1)} bp`) },
    scatter: [{ id: 'pairs', color: DOT, r: 1.1, opacity: 0.35, points: d.width.map((w, k) => [w, sp[k]]) }],
    series: [],
  }, false);
  const b = scott(sp);
  p2.render({
    x: { domain: dom, label: 'rate spread (bp)' },
    y: { label: 'density per 100 bp' },
    tip: { head: (v) => `${nf(v)} bp`, val: (v) => fmt(v, 4) },
    series: [{ id: 'kde', label: 'density', color: C.ink, width: 2, points: curve(sp, b, dom, 100) }],
    markers: [{ id: 'med', axis: 'x', value: d.stats.median_bp, label: `median ${nf(d.stats.median_bp)} bp`, pos: 'top', anchor: 'start' }],
  }, false);
  line(fig, `Ours: ${nf(d.counts.pairs)} pairs; spread = 10⁴ ln(ask / bid) / τ; median ${nf(d.stats.median_bp)} bp. Gaussian KDE, Scott's bandwidth ${nf(b, 1)} bp. Both panels stop at the 99.5th percentile, ${nf(m.out)} pairs beyond (up to ${nf(d.stats.max_bp)} bp).`);
}

// 4. Midpoint parity residuals by strike, and their density.
function parityResiduals(fig, d) {
  const panels = frame(fig, 'Midpoint parity residuals');
  const p1 = panel(panels, 'Residual by strike, index points');
  const p2 = panel(panels, 'Their density');
  const r = d.residual;
  p1.render({
    x: { domain: d3.extent(d.strike), label: 'strike' },
    y: { label: 'residual (points)', domain: d3.extent(r) },
    tip: { head: () => '', point: (p) => head(`strike ${nf(p[0])}`) + row('residual', `${nf(p[1], 3)} points`) },
    scatter: [{ id: 'res', color: C.ink, r: 2.2, opacity: 0.8, points: d.strike.map((k, i) => [k, r[i]]) }],
    series: [],
  }, false);
  const b = scott(r);
  const dom = [d3.min(r) - 3 * b, d3.max(r) + 3 * b];
  p2.render({
    x: { domain: dom, label: 'residual (points)' },
    y: { label: 'density' },
    tip: { head: (v) => `${nf(v, 2)} points`, val: (v) => fmt(v, 4) },
    series: [{ id: 'kde', label: 'density', color: C.ink, width: 2, points: curve(r, b, dom) }],
  }, false);
  const wide = r.filter((v) => Math.abs(v) > 1).length;
  line(fig, `Ours: ${d.counts.strikes} strikes (hers ${d.counts.her_strikes}), residuals from ${nf(d.stats.min, 3)} to +${nf(d.stats.max, 3)} points (hers ${nf(d.stats.her_range[0], 3)} to +${nf(d.stats.her_range[1], 3)}): at 15:45 a few strikes quote a much wider call-minus-put spread than at the close, and ${wide} residuals exceed one point. Scott's bandwidth ${nf(b, 3)} points.`);
}

// 5. Densities of the pairwise discounts and rates (the pairs of figure 2).
function pairDensity(fig, d) {
  const panels = frame(fig, 'Densities of the pairwise discount and rate');
  const bs = [];
  for (const [key, title, label, fit, med, f] of [['D', 'Pairwise discount factor', 'discount factor', d.stats.fit_D, d.stats.median_D, (v) => fmt(v, 6)], ['rate', 'Pairwise box rate', 'box rate (%)', d.stats.fit_rate, d.stats.median_rate, (v) => pc(v)]]) {
    const p = panel(panels, title);
    const xs = d[key];
    const b = scott(xs);
    bs.push(b);
    const dom = middle(xs).domain;
    p.render({
      x: { domain: dom, label, format: key === 'D' ? d3.format('.4f') : null },
      y: { label: 'density' },
      tip: { head: f, val: (v) => nf(v, 2) },
      series: [{ id: 'kde', label: 'density', color: C.ink, width: 2, points: curve(xs, b, dom) }],
      markers: [{ id: 'fit', axis: 'x', value: fit, label: 'fit', pos: 'top', anchor: 'end', cls: 'strike' }, { id: 'med', axis: 'x', value: med, label: 'median', pos: 'top', anchor: 'start' }],
    }, false);
  }
  line(fig, `Ours: one observation per pair, ${nf(d.counts.pairs)} pairs; median discount ${fmt(d.stats.median_D, 6)}, median rate ${pc(d.stats.median_rate)}; Scott's bandwidths ${fmt(bs[0], 6)} and ${nf(bs[1], 3)} percentage points. The axes hold the middle 99% of the pairs.`);
}

// 6. Four fitted box rates against the Treasury curve, their ranges, forward financing.
function fundingCurve(fig, d) {
  const panels = frame(fig, 'Box rates against the Treasury curve');
  const p1 = panel(panels, 'Box rate by cash date, and the Treasury zero curve');
  const p2 = panel(panels, 'Forward financing between cash dates');
  const E = d.expiries, F = d.forwards;
  const cash = E.map((e) => dayNumber(e.cash));
  const X = (label) => ({ domain: [cash[0] - 10, cash.at(-1) + 10], label, ticks: cash, format: (v) => short(isoOf(v)) });
  const prem = dayNumber(d.premium_date), quote = dayNumber(d.date);
  const lo = d3.min(E, (e) => e.lo ?? e.rate), hi = d3.max(E, (e) => e.hi ?? e.rate);
  p1.render({
    x: X('exercise cash date'),
    y: { label: '% a year, continuous', free: true, domain: [Math.min(lo, 3) - 0.5, Math.max(hi, 5) + 0.5] },
    tip: {
      head: () => '',
      point: (p, q) => (q.id === 'box'
        ? head(`${short(E[p[2]].fixing)} expiry, cash ${short(E[p[2]].cash)}, ${E[p[2]].strikes} strikes`) + row('box rate', pc(E[p[2]].rate)) + row('feasible range', `${pc(E[p[2]].lo)} to ${pc(E[p[2]].hi)}`) + row('Treasury, same dates', pc(E[p[2]].benchmark)) + row('hers', pc(E[p[2]].her.rate))
        : head(`${d.zero[p[2]].series}, ${d.zero[p[2]].days} days`) + row('zero rate', pc(d.zero[p[2]].z))),
    },
    series: [
      { id: 'curve', label: 'Treasury zero curve', color: DOT, width: 1.5, dash: '6 4', noTip: true, points: d.benchmark.tau_c.map((t, k) => [prem + 365 * t, d.benchmark.rate[k]]) },
      { id: 'boxline', label: 'box rate', color: C.accent, width: 1.5, noTip: true, points: E.map((e, k) => [cash[k], e.rate]) },
    ],
    scatter: [{ id: 'tsy', color: DOT, r: 3, opacity: 1, points: d.zero.map((z, k) => [quote + z.days, z.z, k]) }, { id: 'box', color: C.accent, r: 3.5, opacity: 1, points: E.map((e, k) => [cash[k], e.rate, k]) }],
    ranges: E.filter((e) => e.lo != null && e.hi != null).map((e) => ({ id: e.fixing, x: dayNumber(e.cash), lo: e.lo, hi: e.hi, color: LIGHT })),
  }, false);
  // Each forward applies only between its two cash dates: one segment each, as hers.
  const seg = (f, k, key, color, dash) => ({ id: `${key}${k}`, label: '', color, width: 2, dash, noTip: true, endLabel: false, points: [[dayNumber(f.start), f[key]], [dayNumber(f.end), f[key]]] });
  const ends = (key) => F.flatMap((f, k) => [[dayNumber(f.start), f[key], k], [dayNumber(f.end), f[key], k]]);
  const fTip = (p) => { const f = F[p[2]]; return head(`${short(f.start)} to ${short(f.end)}`) + row('box forward', pc(f.rate), C.accent) + row('Treasury forward', pc(f.benchmark), DOT); };
  p2.render({
    x: X('interval between cash dates'),
    y: { label: '% a year, continuous', free: true, domain: d3.extent([...F.map((f) => f.rate), ...F.map((f) => f.benchmark)]).map((v, i) => v + (i ? 0.4 : -0.4)) },
    tip: { head: () => '', point: fTip },
    series: [...F.map((f, k) => seg(f, k, 'benchmark', DOT, '6 4')), ...F.map((f, k) => seg(f, k, 'rate', C.accent, null))],
    // Invisible points along each segment: the readout answers anywhere on it, not only at its ends.
    scatter: [{ id: 'along', color: C.accent, r: 0, opacity: 0, points: F.flatMap((f, k) => d3.range(1, 8).flatMap((j) => { const t = dayNumber(f.start) + ((dayNumber(f.end) - dayNumber(f.start)) * j) / 8; return [[t, f.rate, k], [t, f.benchmark, k]]; })) },
      { id: 'tsyf', color: DOT, r: 2.5, opacity: 1, points: ends('benchmark') }, { id: 'boxf', color: C.accent, r: 3, opacity: 1, points: ends('rate') }],
  }, false);
  line(fig, `Blue: fitted box rates (bars: the range every strike's bid and ask allows); grey dashed: the Treasury zero curve from FRED's 1-, 3-, 6- and 12-month yields of ${fmtDate(d.date)}, continuously compounded. Ours by expiry: ${E.map((e) => `${short(e.fixing)} ${pc(e.rate)}`).join(', ')} (hers ${E.map((e) => pc(e.her.rate)).join(', ')}); forwards ${F.map((f) => pc(f.rate)).join(', ')}.`);
}

// 7. The forward and the annual carry by fixing.
function tenorAndIndex(fig, d) {
  const panels = frame(fig, 'SPX forward and carry by fixing');
  const p1 = panel(panels, 'Forward, index points');
  const p2 = panel(panels, 'Net carry, % a year');
  const E = d.expiries;
  const x = E.map((e) => dayNumber(e.fixing));
  const X = { domain: [x[0] - 10, x.at(-1) + 10], label: '2025 fixing', ticks: x, format: (v) => short(isoOf(v)) };
  const tipE = (key, f) => (p, q) => head(`${short(E[p[2]].fixing)} fixing`) + row(q.id === 'close' ? 'against the close' : 'against our 15:45 level', f(p[1])) + row('range', `${f(E[p[2]][`${key}_lo`])} to ${f(E[p[2]][`${key}_hi`])}`) + row('hers', f(E[p[2]].her[key]));
  const joined = (id, key, color, width = 1.5) => ({ id, label: '', color, width, noTip: true, endLabel: false, points: E.map((e, k) => [x[k], e[key]]) });
  p1.render({
    x: X,
    y: { label: 'index points', free: true, domain: [Math.min(d.index_close, d.S) - 10, d3.max(E, (e) => e.F_hi) + 10] },
    tip: { head: () => '', point: tipE('F', (v) => nf(v, 2)) },
    series: [joined('Fl', 'F', C.accent)],
    scatter: [{ id: 'F', color: C.accent, r: 3.5, opacity: 1, points: E.map((e, k) => [x[k], e.F, k]) }],
    ranges: E.map((e, k) => ({ id: e.fixing, x: x[k], lo: e.F_lo, hi: e.F_hi, color: LIGHT })),
    markers: [{ id: 'S', axis: 'y', value: d.S, label: `index at 15:45 ${nf(d.S, 2)}` }],
  }, false);
  p2.render({
    x: X,
    y: { label: '% a year, continuous', free: true, domain: [d3.min(E, (e) => Math.min(e.carry_lo, e.carry_close)) - 0.1, d3.max(E, (e) => Math.max(e.carry_hi, e.carry_close)) + 0.1] },
    tip: { head: () => '', point: tipE('carry', (v) => pc(v)) },
    series: [joined('cl', 'carry_close', DOT), joined('cr', 'carry', C.accent)],
    scatter: [{ id: 'close', color: DOT, r: 3, opacity: 1, points: E.map((e, k) => [x[k], e.carry_close, k]) }, { id: 'carry', color: C.accent, r: 3.5, opacity: 1, points: E.map((e, k) => [x[k], e.carry, k]) }],
    ranges: E.map((e, k) => ({ id: e.fixing, x: x[k], lo: e.carry_lo, hi: e.carry_hi, color: LIGHT })),
  }, false);
  line(fig, `Carry = ln(F / S) / τ, τ in calendar days to the fixing. Blue: against our 15:45 index level; grey: against the 16:00 close (${nf(d.index_close, 2)}), as her text does. Bars: the range every strike's bid and ask allows.`);
}

// ---------------------------------------------------------------------------
// The KDE note (trade/pnl-distribution.html)

const H = [1, 5, 10];
const stat = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const k = Math.max(1, Math.ceil(0.05 * s.length));
  return { median: d3.median(s), mean: d3.mean(s), worst: d3.mean(s.slice(0, k)), q05: s[k - 1] };
};

// 8. The short straddle three ways: its expiry map, one wealth path, densities, dated outcomes.
function shortStraddle(fig, d) {
  const panels = frame(fig, 'One short straddle, three displays');
  const [pa, pb, pc_, pd] = ['Expiry P&L of the first entry', 'A funded account, five-day rolls', 'Densities at 1, 5 and 10 trading days', 'Five-day outcomes by entry date'].map((t) => panel(panels, t, 270));
  const { K, premium: P } = d.first;
  const dom = [K - 1.4 * P, K + 1.4 * P];
  const pay = (s) => 100 * (P - Math.abs(s - K));
  pa.render({
    x: { domain: dom, tex: 'S_T' },
    y: { label: 'P&L ($)', format: (v) => usd(v) },
    tip: { head: (v) => `S_T = ${nf(v)}`, val: (v) => usd(v) },
    series: [{ id: 'pay', label: 'P&L at expiry', color: C.ink, width: 2, points: d3.range(0, 201).map((k) => { const s = dom[0] + ((dom[1] - dom[0]) * k) / 200; return [s, pay(s)]; }) }],
    fill: 'pay',
    markers: [{ id: 'K', axis: 'x', value: K, label: `strike ${nf(K)}`, pos: 'top', anchor: 'start', cls: 'strike' }],
  }, false);
  // Rolls: the entries 0, 5, 10, … each held five trading days and marked every day; one
  // package against an account of $1,000,000, kept at one package (adds) or scaled with
  // equity (compounds), as hers.
  const W0 = 1e6;
  const day = d.dates.map(dayNumber);
  const cal = d.days.map(dayNumber);
  let a = W0, b = W0;
  const one = [[cal[0], 1]], scaled = [[cal[0], 1]];
  for (let k = 0; k < d.dates.length; k += 5) {
    for (let h = 1; h <= 5; h++) {
      const x = d[`H${h}`][k];
      one.push([cal[k + h], (a + x) / 1e6]);
      scaled.push([cal[k + h], (b * (1 + x / W0)) / 1e6]);
    }
    a += d.H5[k];
    b *= 1 + d.H5[k] / W0;
  }
  const xs = one.map((p) => p[0]);
  pb.render({
    x: { ...dateAxis(xs, 'trading day, five-day rolls'), snap: snapper(xs) },
    y: { label: 'equity ($ millions)', free: true, domain: d3.extent([...one, ...scaled].map((p) => p[1])), format: d3.format('.3f') },
    tip: { head: (v) => fmtDate(isoOf(v)), val: (v) => `$${nf(v * 1e6)}` },
    series: [{ id: 'one', label: 'one package', color: C.ink, width: 2, points: one }, { id: 'scaled', label: 'equity-scaled', color: C.accent, width: 1.5, dash: '6 4', points: scaled }],
  }, false);
  // Densities, per $1,000, Scott's bandwidth each.
  const shown = { 1: true, 5: true, 10: true };
  const all = H.flatMap((h) => d[`H${h}`]);
  const kdom = [d3.min(all) - 3000, d3.max(all) + 3000];
  const items = H.map((h, i) => ({ id: String(h), label: `${h} trading day${h > 1 ? 's' : ''}`, ...RAMP[i], width: 2 }));
  const drawK = () => {
    const series = items.filter((it) => shown[it.id]).map((it) => ({ ...it, points: curve(d[`H${it.id}`], scott(d[`H${it.id}`]), kdom, 1000) }));
    pc_.render({ x: { domain: kdom, label: 'P&L per straddle ($)', format: (v) => usd(v) }, y: { label: 'density per $1,000' }, tip: { head: (v) => usd(v), val: (v) => fmt(v, 3) }, series: series.length ? series : [{ id: 'none', label: '', color: 'transparent', points: [[kdom[0], 0], [kdom[1], 0]], noTip: true }] }, false);
  };
  chips(fig, items, shown, drawK);
  drawK();
  const s5 = stat(d.H5);
  pd.render({
    x: dateAxis(day, 'entry date'),
    y: { label: 'P&L after 5 days ($)', format: (v) => usd(v) },
    tip: { head: () => '', point: (p, q) => head(`entered ${fmtDate(d.dates[p[2]])}`) + row('P&L after 5 days', usd(p[1])) + (q.id === 'worst' ? row('', 'in the worst 5%') : '') },
    scatter: [{ id: 'all', color: DOT, r: 2.5, opacity: 0.9, points: day.map((x, k) => [x, d.H5[k], k]).filter((p) => p[1] > s5.q05) }, { id: 'worst', color: C.neg, r: 3, opacity: 1, points: day.map((x, k) => [x, d.H5[k], k]).filter((p) => p[1] <= s5.q05) }],
    series: [],
  }, false);
  const st = H.map((h) => stat(d[`H${h}`]));
  const her = { median: [180, 630, 1995], mean: [-183, -491, -429], worst: [-6042, -17354, -26910] };
  const tri = (key) => st.map((s) => usd(s[key])).join(', ');
  line(fig, `The first entry: ${fmtDate(d.first.date)}, the ${short(d.first.expiry)} ${nf(K)} call and put for ${nf(P, 2)} points (hers 5,875 and 247.05). Over ${d.counts.entries} entries at 1, 5 and 10 trading days, ours: median ${tri('median')}; mean ${tri('mean')}; worst 5% mean ${tri('worst')} (hers ${her.median.map(usd).join(', ')}; ${her.mean.map(usd).join(', ')}; ${her.worst.map(usd).join(', ')}).`);
  line(fig, REBUILT);
}

// 9. The five-day density at three bandwidths; its left tail against the empirical one.
function bandwidthAndTail(fig, d) {
  const panels = frame(fig, 'Bandwidth and the left tail');
  const p1 = panel(panels, 'The five-day density at three bandwidths');
  const p2 = panel(panels, 'The left tail: P&L at most a threshold');
  const x = d.H5;
  const b = scott(x);
  const kdom = [d3.min(x) - 3000, d3.max(x) + 3000];
  const tdom = [Math.floor(d3.min(x) / 5000) * 5000, 0];
  const items = [0.5, 1, 2].map((m, i) => ({ id: String(m), label: `${m} × Scott`, ...RAMP[i], width: 2, m }));
  const shown = Object.fromEntries(items.map((i) => [i.id, true]));
  const F = ecdf(x);
  const draw = () => {
    const on = items.filter((it) => shown[it.id]);
    const dens = on.map((it) => ({ ...it, points: curve(x, it.m * b, kdom, 1000) }));
    p1.render({ x: { domain: kdom, label: 'P&L per straddle ($)', format: (v) => usd(v) }, y: { label: 'density per $1,000' }, tip: { head: (v) => usd(v), val: (v) => fmt(v, 3) }, series: dens.length ? dens : [{ id: 'none', label: '', color: 'transparent', points: [[kdom[0], 0], [kdom[1], 0]], noTip: true }] }, false);
    // Her right panel: the empirical CDF against the smoothed ones, at signed thresholds up to 0.
    const cdfs = on.map((it) => { const G = kdeCdf(x, null, it.m * b); return { ...it, points: d3.range(0, 301).map((k) => { const t = tdom[0] + ((tdom[1] - tdom[0]) * k) / 300; return [t, 100 * G(t)]; }) }; });
    p2.render({
      x: { domain: tdom, label: 'threshold, signed P&L ($)', format: (v) => usd(v) },
      y: { label: 'cumulative probability (%)' },
      tip: { head: (v) => `P&L at most ${usd(v)}`, val: (v) => pc(v, 1), order: ['emp', ...on.map((it) => it.id)] },
      series: [{ id: 'emp', label: 'empirical CDF', color: C.ink, width: 2, points: steps({ steps: F.steps.filter((q) => q.x <= tdom[1]) }, tdom, 100) }, ...cdfs],
      markers: [{ id: 'L10', axis: 'x', value: -10000, label: '−$10,000', pos: 'top', anchor: 'start', cls: 'strike' }],
    }, false);
  };
  chips(fig, items, shown, draw);
  draw();
  const n10 = x.filter((v) => v <= -10000).length;
  line(fig, `Ours: ${n10} of ${x.length} straddles lost at least $10,000 over five trading days, <em>p</em><sub>obs</sub> = ${pc(100 * pObs(x, null, 10000))}; Scott's bandwidth ${usd(b)}, <em>p</em><sub>KDE</sub> = ${pc(100 * pKde(x, null, b, 10000))}; halved ${pc(100 * pKde(x, null, b / 2, 10000))}, doubled ${pc(100 * pKde(x, null, 2 * b, 10000))} (hers 4 of 155, 2.58%; $1,962, 2.91%; 2.56%, 4.58%).`);
}

// 10. Call-spread payoffs at settlement: the CDF with its atoms; the entries by expiry.
function expiryAtoms(fig, d) {
  const panels = frame(fig, 'Call spread payoffs at settlement');
  const p1 = panel(panels, 'Empirical against smoothed CDF');
  const p2 = panel(panels, 'Entries sharing one settlement');
  const U = d.rows.map((r) => r.U);
  const b = scott(U);
  const dom = [-0.3, 1.3];
  const G = kdeCdf(U, null, b);
  p1.render({
    x: { domain: dom, label: 'U, the share of the width paid', format: d3.format('.2f') },
    y: { label: 'cumulative probability (%)' },
    tip: { head: (v) => `U = ${fmt(v, 2)}`, val: (v) => pc(v, 1) },
    series: [{ id: 'emp', label: 'empirical CDF', color: C.ink, width: 2, points: steps(ecdf(U), dom, 100) }, { id: 'kde', label: 'Gaussian-smoothed', color: C.accent, width: 2, dash: '6 4', points: d3.range(0, 241).map((k) => { const t = dom[0] + ((dom[1] - dom[0]) * k) / 240; return [t, 100 * G(t)]; }) }],
    regions: [{ from: dom[0], to: 0, color: C.neg, opacity: 0.05 }, { from: 1, to: dom[1], color: C.neg, opacity: 0.05 }],
  }, false);
  const ex = [...new Set(d.rows.map((r) => r.expiry))];
  const xs = ex.map(dayNumber);
  const pos = {};
  const pts = d.rows.map((r, k) => {
    const g = d.rows.filter((q) => q.expiry === r.expiry);
    const i = (pos[r.expiry] = (pos[r.expiry] ?? -1) + 1);
    return [dayNumber(r.expiry) + (g.length > 1 ? -6 + (12 * i) / (g.length - 1) : 0), 100 * r.U, k];
  });
  p2.render({
    x: { domain: [xs[0] - 12, xs.at(-1) + 12], label: 'expiry', ticks: xs, format: (v) => short(isoOf(v)) },
    y: { label: 'payoff / width (%)', domain: [0, 100] },
    tip: { head: () => '', point: (p) => { const r = d.rows[p[2]]; return head(`entered ${fmtDate(r.date)}`) + row('expiry', fmtDate(r.expiry)) + row('strikes', `${nf(r.K)} / ${nf(r.K + r.W)}`) + row('index at expiry', nf(r.settle, 2)) + row('U', fmt(r.U, 2)); } },
    scatter: [{ id: 'U', color: DOT, r: 2.5, opacity: 0.9, points: pts }],
    series: [],
  }, false);
  const c = d.counts;
  line(fig, `Ours: the guide's call spread (buy the 100% call, sell the 105% call, monthly expiry), ${c.entries} entries through ${fmtDate(d.rows.at(-1).date)} over ${c.expiries} expiries: ${c.zero} at U = 0, ${c.one} at U = 1, ${c.interior} in between (hers, a spread whose strikes the text does not give: 38, 96 and 1). The KDE puts at least ${pc((100 * (c.zero + c.one)) / (2 * c.entries), 1)} of its mass outside [0, 1] (hers 49.6%). The index at 15:45 on the expiry day stands in for the AM settlement.`);
}

// ---------------------------------------------------------------------------

const FIGS = {
  'daily-paths': ['box-daily-paths', dailyPaths],
  'discount-and-rate': ['box-discount-and-rate', discountAndRate],
  'width-and-kde': ['box-width-and-kde', widthAndKde],
  'parity-residuals': ['box-parity-residuals', parityResiduals],
  'pair-density': ['box-discount-and-rate', pairDensity],
  'funding-curve': ['box-funding-curve', fundingCurve],
  'tenor-and-index': ['box-tenor-and-index', tenorAndIndex],
  'short-straddle': ['kde-short-straddle', shortStraddle],
  'bandwidth-and-left-tail': ['kde-short-straddle', bandwidthAndTail],
  'expiry-atoms': ['kde-expiry-atoms', expiryAtoms],
};
// Draws every rebuilt figure of the page; a figure whose file fails says so in place.
export function drawNoteFigures(root = document) {
  for (const fig of root.querySelectorAll('figure[data-fig]')) {
    const spec = FIGS[fig.dataset.fig];
    if (!spec) continue;
    const msg = el('p', 'muted small', 'Loading the figure…');
    msg.dataset.loading = '';
    fig.insertBefore(msg, fig.querySelector('figcaption'));
    load(spec[0]).then((d) => {
      msg.remove();
      spec[1](fig, d);
    }).catch((e) => {
      msg.removeAttribute('data-loading');
      msg.className = 'builder-error';
      msg.textContent = `The figure's data could not be loaded (${e.message}). Reload the page to try again.`;
    });
  }
}
