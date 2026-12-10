// Isabella Lai's two notes (volatility/box-spreads.html, trade/pnl-distribution.html): the
// math rendered with her own delimiters only, the table of contents, the four figures of
// the box note redrawn from its worked example (box.js), and each note's section "On
// GreekLab's data", which applies the note's method to the Trade section's surfaces.

import { injectHeader, toc, fmt } from './ui.js';
import { Plot, C, el, chip, setOn } from './charts.js';
import { example, EXAMPLE } from './box.js';
import { loadSurface, withCash, curveAt, fmtDate, isoOf, dayNumber } from './backtest.js';
import { UNDERLYINGS } from './trade-underlyings.js';
import { GEN, GREY, pct, pctS, num, dateTicks, xsOf, snapper, yRange, legend, q1 } from './trade-ui.js';

const d3 = window.d3;
const LIVE = UNDERLYINGS.filter((u) => u.live);
const ASK = '#7490E8';
const MID = '#6B6B6B';
const pts2 = (v) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const thousands = (v) => v.toLocaleString('en-US', { maximumFractionDigits: 0 }).replace('-', '−');

// Her math, between her own delimiters only: a dollar sign is a dollar sign.
function renderNoteMath(root = document.body) {
  if (!window.renderMathInElement) return;
  window.renderMathInElement(root, {
    delimiters: [{ left: '\\(', right: '\\)', display: false }, { left: '\\[', right: '\\]', display: true }],
    throwOnError: false,
  });
}
function noteToc() {
  const sections = [...document.querySelectorAll('main section[id]')].map((s) => {
    const h = s.querySelector('h2');
    return { id: s.id, n: h.querySelector('.n').textContent, label: [...h.childNodes].filter((x) => !(x.classList && x.classList.contains('n'))).map((x) => x.textContent).join('').trim() };
  });
  toc(q1('.toc'), sections);
}

// ---------------------------------------------------------------------------
// The four figures of the worked example: static panels in a fixed viewBox, drawn with D3.

const VW = 480, VH = 290;
function figureFrame(fig, title, sub, n = 2) {
  const head = el('div');
  head.append(el('p', 'fig-title', title), el('p', 'fig-sub', sub));
  const panels = el('div', `panels${n === 1 ? ' one' : ''}`);
  fig.prepend(head, panels);
  return panels;
}
// One panel: title, svg, inner group; x and y are D3 scales over the inner size.
function panel(mount, title, { w = VW, h = VH, m = { t: 18, r: 18, b: 46, l: 62 } } = {}) {
  const wrap = el('div', 'panel');
  if (title) wrap.append(el('p', 'panel-title', title));
  mount.appendChild(wrap);
  const svg = d3.select(wrap).append('svg').attr('viewBox', `0 0 ${w} ${h}`).attr('role', 'img').attr('aria-label', title || '');
  const g = svg.append('g').attr('transform', `translate(${m.l},${m.t})`);
  return { svg, g, iw: w - m.l - m.r, ih: h - m.t - m.b, m };
}
function axes(p, x, y, { xTicks, yTicks, xFmt = (v) => thousands(v), yFmt = (v) => thousands(v), xLabel = '', yGrid = true, yAxis = true }) {
  const gx = p.g.append('g').attr('class', 'axis').attr('transform', `translate(0,${p.ih})`).call(d3.axisBottom(x).tickValues(xTicks).tickFormat(xFmt).tickSize(4).tickPadding(6));
  gx.select('.domain').attr('stroke', 'var(--line)');
  if (yAxis) {
    const gy = p.g.append('g').attr('class', 'axis grid').call(d3.axisLeft(y).tickValues(yTicks).tickFormat(yFmt).tickSize(yGrid ? -p.iw : 4).tickPadding(8));
    gy.select('.domain').remove();
  }
  if (xLabel) p.g.append('text').attr('class', 'lab muted').attr('x', p.iw).attr('y', p.ih + 38).attr('text-anchor', 'end').text(xLabel);
}
const text = (g, x, y, t, cls = 'lab', anchor = 'start') => g.append('text').attr('class', `${cls} halo`).attr('x', x).attr('y', y).attr('text-anchor', anchor).text(t);
const dot = (g, x, y, color, r = 3.5, cls = '') => g.append('circle').attr('class', cls).attr('cx', x).attr('cy', y).attr('r', r).attr('fill', color);
const diamond = (g, x, y, color, s = 4.5, cls = '') => g.append('path').attr('class', cls).attr('d', `M${x},${y - s}L${x + s},${y}L${x},${y + s}L${x - s},${y}Z`).attr('fill', color);
// Legend chips that show or hide the elements of class s-<id> in the figure.
function figLegend(fig, items) {
  const row = el('div', 'ctl-chips');
  const shown = Object.fromEntries(items.map((it) => [it.id, true]));
  for (const it of items) {
    const b = chip(it.label, true, () => {
      shown[it.id] = !shown[it.id];
      setOn(b, shown[it.id]);
      fig.querySelectorAll(`.s-${it.id}`).forEach((n) => { n.style.display = shown[it.id] ? null : 'none'; });
    }, it);
    b.title = `Show or hide: ${it.label.toLowerCase()}`;
    row.appendChild(b);
  }
  fig.insertBefore(row, fig.querySelector('figcaption'));
}

function figSyntheticParity(fig, e) {
  const panels = figureFrame(fig, 'The synthetic quote and its parity line', 'Call minus put, in index points. Grey dots mark the three quote midpoints.');
  const line = (k) => e.intercept - e.D * k;
  // Full strike scale: the line from K = 0, its intercept DF and its zero crossing F.
  {
    const p = panel(panels, 'Full strike scale');
    const x = d3.scaleLinear().domain([0, 6750]).range([0, p.iw]);
    const y = d3.scaleLinear().domain([-1000, 6600]).range([p.ih, 0]);
    axes(p, x, y, { xTicks: [0, 2000, 4000, 6000], yTicks: [0, 2000, 4000, 6000], xLabel: 'strike (index points)' });
    p.g.append('line').attr('x1', 0).attr('x2', p.iw).attr('y1', y(0)).attr('y2', y(0)).attr('stroke', GREY);
    p.g.append('line').attr('class', 's-line').attr('x1', x(0)).attr('y1', y(line(0))).attr('x2', x(6750)).attr('y2', y(line(6750))).attr('stroke', C.ink).attr('stroke-width', 1.25);
    e.y.forEach((v, i) => dot(p.g, x(e.K[i]), y(v), MID, 3.5, 's-mid'));
    dot(p.g, x(0), y(e.intercept), C.accent, 4);
    dot(p.g, x(e.F), y(0), C.accent, 4);
    text(p.g, x(0) + 10, y(e.intercept) - 8, `DF = ${thousands(e.intercept)}`);
    text(p.g, x(e.F) - 8, y(0) + 20, `F = ${pts2(e.F)}`, 'lab', 'end');
  }
  // Quoted strikes: the three midpoints on the line, and its equation.
  {
    const p = panel(panels, 'Quoted strikes');
    const x = d3.scaleLinear().domain([5420, 6580]).range([0, p.iw]);
    const y = d3.scaleLinear().domain([-620, 680]).range([p.ih, 0]);
    axes(p, x, y, { xTicks: [5500, 6000, 6500], yTicks: [-500, -250, 0, 250, 500], xLabel: 'strike (index points)' });
    p.g.append('line').attr('x1', 0).attr('x2', p.iw).attr('y1', y(0)).attr('y2', y(0)).attr('stroke', GREY);
    p.g.append('line').attr('class', 's-line').attr('x1', x(5420)).attr('y1', y(line(5420))).attr('x2', x(6580)).attr('y2', y(line(6580))).attr('stroke', C.ink).attr('stroke-width', 1.25);
    e.y.forEach((v, i) => {
      dot(p.g, x(e.K[i]), y(v), MID, 4, 's-mid');
      text(p.g, x(e.K[i]) + (i === 2 ? -12 : 10), y(v) + (i === 2 ? 4 : -10), thousands(v), 'lab', i === 2 ? 'end' : 'start');
    });
    text(p.g, p.iw, 14, `Y = ${thousands(e.intercept)} − ${fmt(e.D, 2)}K`, 'lab acc', 'end');
  }
  figLegend(fig, [{ id: 'mid', label: 'quote midpoints', color: MID, width: 2 }, { id: 'line', label: 'parity line', color: C.ink, width: 1.25 }]);
}

function figBoxQuotes(fig, e) {
  const span = e.ask - e.bid;
  const panels = figureFrame(fig, 'Box bids and asks by strike pair', `Each horizontal segment spans ${fmt(span, 2)} index points. The two panels use the same price increment.`);
  const draw = (title, rows, lo) => {
    const p = panel(panels, title, { m: { t: 18, r: 18, b: 46, l: 104 } });
    const x = d3.scaleLinear().domain([lo, lo + 1.1]).range([0, p.iw]);
    const band = p.ih / 2.6;
    axes(p, x, null, { xTicks: [lo + 0.05, lo + 0.55, lo + 1.05], xFmt: (v) => fmt(v, 1), xLabel: 'box price (points)', yAxis: false });
    rows.forEach((b, k) => {
      const yy = (rows.length === 1 ? p.ih / 2 : band * (k + 0.75));
      p.g.append('text').attr('class', 'lab muted').attr('x', -14).attr('y', yy).attr('dy', '0.32em').attr('text-anchor', 'end').text(`${thousands(b.L)}–${thousands(b.H)}`);
      p.g.append('line').attr('x1', x(b.bid)).attr('x2', x(b.ask)).attr('y1', yy).attr('y2', yy).attr('stroke', MID).attr('stroke-width', 1);
      dot(p.g, x((b.bid + b.ask) / 2), yy, MID, 3, 's-mid');
      dot(p.g, x(b.bid), yy, C.accent, 4.5, 's-bid');
      diamond(p.g, x(b.ask), yy, ASK, 5.5, 's-ask');
      text(p.g, x(b.bid), yy - 14, fmt(b.bid, 2), 'lab s-bid', 'middle');
      text(p.g, x(b.ask), yy - 14, fmt(b.ask, 2), 'lab s-ask', 'middle');
    });
  };
  const halfW = e.W / 2;
  // Both panels: 1.1 points wide from half a point below the bid, ticks every half point.
  draw(`${thousands(halfW)}-point boxes`, e.adjacent, Math.floor(2 * e.adjacent[0].bid) / 2 - 0.05);
  draw(`${thousands(e.W)}-point box`, [e.outer], Math.floor(2 * e.bid) / 2 - 0.05);
  figLegend(fig, [{ id: 'bid', label: 'bid', color: C.accent, width: 2 }, { id: 'ask', label: 'ask', color: ASK, width: 2 }, { id: 'mid', label: 'midpoint', color: MID, width: 2 }]);
}

function figExecutionLimits(fig, e, E) {
  const { M, tau, fees } = E;
  const W = e.W;
  const panels = figureFrame(fig, 'A rate target gives a debit or credit limit', `One ${thousands(W)}-point box over a quarter year, including $${fees.entry} at entry and $${fees.exit} at exercise.`);
  const at = (r) => {
    const df = Math.exp(-r * tau);
    return { buy: ((M * W - fees.exit) * df - fees.entry) / M, free: W * df, sell: ((M * W + fees.exit) * df + fees.entry) / M };
  };
  const SER = [{ id: 'buy', label: 'max. debit', color: C.accent, dash: null }, { id: 'free', label: 'fee-free', color: MID, dash: null }, { id: 'sell', label: 'min. credit', color: ASK, dash: '5 4' }];
  // Limits over the target rate, from the lending yield to the borrowing rate of the box.
  {
    const p = panel(panels, 'Limits over the target rate');
    const r0 = e.rates.lend, r1 = e.rates.borrow;
    const rs = d3.range(0, 41).map((k) => r0 + ((r1 - r0) * k) / 40);
    const x = d3.scaleLinear().domain([100 * r0, 100 * r1]).range([0, p.iw]);
    const all = rs.flatMap((r) => Object.values(at(r)));
    const y = d3.scaleLinear().domain([d3.min(all) - 0.05, d3.max(all) + 0.05]).nice(5).range([p.ih, 0]);
    axes(p, x, y, { xTicks: [3.86, 3.94, 4.02, 4.1, 4.18], yTicks: y.ticks(5), xFmt: (v) => fmt(v, 2), yFmt: (v) => fmt(v, 1), xLabel: 'target rate (% a year)' });
    for (const s of SER) {
      p.g.append('path').attr('class', `s-${s.id}`).attr('d', d3.line().x((r) => x(100 * r)).y((r) => y(at(r)[s.id]))(rs)).attr('fill', 'none').attr('stroke', s.color).attr('stroke-width', 1.5).attr('stroke-dasharray', s.dash);
      dot(p.g, x(100 * E.target), y(at(E.target)[s.id]), s.color, 3.5, `s-${s.id}`);
    }
    p.g.append('line').attr('x1', x(100 * E.target)).attr('x2', x(100 * E.target)).attr('y1', 0).attr('y2', p.ih).attr('stroke', GREY).attr('stroke-dasharray', '2 3');
  }
  // At the 4.00% target: the three limits.
  {
    const p = panel(panels, `At a ${fmt(100 * E.target, 2)}% target`, { m: { t: 18, r: 30, b: 46, l: 104 } });
    const v = at(E.target);
    const x = d3.scaleLinear().domain([989.95, 990.25]).range([0, p.iw]);
    axes(p, x, null, { xTicks: [989.95, 990.05, 990.15, 990.25], xFmt: (t) => fmt(t, 2), xLabel: 'package limit (points)', yAxis: false });
    [...SER].reverse().forEach((s, k) => {
      const yy = (p.ih / 3) * (k + 0.5);
      p.g.append('text').attr('class', 'lab muted').attr('x', -14).attr('y', yy).attr('dy', '0.32em').attr('text-anchor', 'end').text(s.label.charAt(0).toUpperCase() + s.label.slice(1));
      if (s.id === 'sell') diamond(p.g, x(v[s.id]), yy, s.color, 5.5, `s-${s.id}`);
      else dot(p.g, x(v[s.id]), yy, s.color, 4.5, `s-${s.id}`);
      text(p.g, x(v[s.id]) + 12, yy, fmt(v[s.id], 4), `lab s-${s.id}`).attr('dy', '0.32em');
    });
  }
  figLegend(fig, SER.map((s) => ({ ...s, width: 1.5 })));
}

function figPrepaidSpotForward(fig, e, E) {
  const panels = figureFrame(fig, 'Spot, prepaid forward and forward', 'SPX index points on the common value dates used in the example.', 1);
  const p = panel(panels, '', { w: 960, h: 200, m: { t: 30, r: 30, b: 46, l: 30 } });
  const x = d3.scaleLinear().domain([5976, 6052]).range([0, p.iw]);
  axes(p, x, null, { xTicks: [5980, 6000, 6020, 6040, 6050], xLabel: 'index points', yAxis: false });
  const yy = 62;
  const pts = [{ v: e.intercept, name: 'Prepaid forward', color: C.accent }, { v: E.S, name: 'Spot', color: MID }, { v: e.F, name: 'Forward', color: C.accent }];
  for (const q of pts) {
    dot(p.g, x(q.v), yy, q.color, 5);
    text(p.g, x(q.v), yy - 34, q.name, 'lab', 'middle');
    text(p.g, x(q.v), yy - 16, pts2(q.v), 'lab muted', 'middle');
  }
  const by = yy + 30;
  p.g.append('path').attr('d', `M${x(e.intercept)},${by - 6}V${by}H${x(E.S)}V${by - 6}`).attr('fill', 'none').attr('stroke', C.accent).attr('stroke-dasharray', '3 3');
  text(p.g, (x(e.intercept) + x(E.S)) / 2, by + 18, `Dividend claim ${pts2(e.dividendClaim)}`, 'lab acc', 'middle');
}

// ---------------------------------------------------------------------------
// The box note's section "On GreekLab's data": the 3-month box rate against the 3-month
// T-bill, the spread, the net carry and the implied dividend yield, for one underlying.

const T91 = 91 / 365;
function boxData(s) {
  const n = s.n;
  const box = new Float64Array(n), bill = new Float64Array(n), carry = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    box[i] = -curveAt(s, i, s.lnD, T91) / T91;
    // T-bill bond-equivalent yield, as a continuously compounded rate over 91 days.
    bill[i] = Math.log(1 + s.y[i] * T91) / T91;
    carry[i] = curveAt(s, i, s.lnFS, T91) / T91;
  }
  return { box, bill, carry, q: s.q };
}
async function onBoxData(mount) {
  const st = { u: LIVE[0].key, zoom: null };
  const cache = {};
  let tbill = null;
  const chips = el('div', 'ctl-chips');
  const uChips = LIVE.map((u) => {
    const b = chip(u.label, u.key === st.u, () => {
      if (st.u === u.key) return;
      st.u = u.key;
      uChips.forEach((c, i) => setOn(c, LIVE[i].key === st.u));
      show();
    });
    b.title = `Options on the ${u.name}`;
    return b;
  });
  chips.append(el('span', 'blabel', 'Underlying'), ...uChips);
  const h1 = el('h3', null, 'The 3-month box rate against the 3-month T-bill');
  const shown1 = { box: true, bill: true };
  const leg1 = legend([{ id: 'box', label: 'box rate, 91 days', color: C.ink, width: 2, title: 'r_box = −ln D(91 days) / (91/365), D from the parity fit of each day' }, { id: 'bill', label: 'T-bill, 3 months', color: C.accent, width: 1.5, title: 'FRED DTB3, the bond-equivalent yield as a continuously compounded rate over 91 days' }], shown1, () => draw());
  const events = el('span', 'events');
  const reset = chip('reset zoom', false, () => zoom(null));
  reset.hidden = true;
  reset.title = 'Show the whole history again';
  leg1.append(events, reset);
  const fig1 = el('figure', 'chart');
  const onZoom = (z) => zoom(z);
  const p1 = new Plot(fig1, { height: 320, highlight: false, onZoom, ariaLabel: 'Box rate and T-bill rate' });
  const p2 = new Plot(fig1, { height: 170, highlight: false, onZoom, ariaLabel: 'Box rate minus T-bill, in basis points' });
  const h2 = el('h3', null, 'Net carry and the implied dividend yield');
  const shown2 = { carry: true, q: true };
  const leg2 = legend([{ id: 'carry', label: 'net carry b, 91 days', color: C.ink, width: 2, title: 'b = ln(F/S)(91 days) / (91/365), F from the parity fit' }, { id: 'q', label: 'implied dividend yield q, 30 days', color: C.accent, width: 1.5, title: 'q = −(ln D + ln(F/S)) / τ at 30 days, the 5-day trailing median stored with the surface' }], shown2, () => draw());
  const fig2 = el('figure', 'chart');
  const p3 = new Plot(fig2, { height: 300, highlight: false, onZoom, ariaLabel: 'Net carry and implied dividend yield' });
  const sentence = el('p', 'computed');
  const limit = el('p', 'limit', 'Our fit is a weighted least-squares line through each expiry\'s call-minus-put mids at one snapshot a day, on calendar days to expiry; it ignores the premium and exercise settlement lags the note describes, and the bid–ask bounds of its last sections.');
  mount.replaceChildren(chips, h1, leg1, fig1, sentence, h2, leg2, fig2, limit);

  function zoom(z) {
    st.zoom = z;
    reset.hidden = !z;
    for (const c of events.children) setOn(c, !!z && Math.abs(dayNumber(c.dataset.from) - z[0]) < 1e-9);
    draw();
  }
  function draw() {
    const { s, d } = cache[st.u];
    const xs = xsOf(s.dates);
    const dom = st.zoom || [xs[0], xs.at(-1)];
    const t = dateTicks(dom);
    const X = { domain: dom, label: '', ticks: t.ticks, format: t.format, snap: snapper(xs) };
    const ser = (id, label, color, width, arr, scale = 100, dash = null) => ({ id, label, color, width, dash, points: xs.map((x, k) => [x, scale * arr[k]]) });
    const s1 = [];
    if (shown1.bill) s1.push(ser('bill', 'T-bill', C.accent, 1.5, d.bill));
    if (shown1.box) s1.push(ser('box', 'box rate', C.ink, 1.5, d.box));
    const empty = (v) => [{ id: 'none', label: '', color: 'transparent', points: [[dom[0], v], [dom[1], v]], noTip: true }];
    p1.render({ x: X, y: { domain: s1.length ? yRange(s1, dom) : [0, 1], label: 'rate (% a year, continuous)' }, tip: { head: (v) => fmtDate(isoOf(v)), val: (v) => pct(v, 2), order: ['box', 'bill'] }, series: s1.length ? s1 : empty(0) });
    const sp = { id: 'spread', label: 'box minus T-bill', color: C.ink, width: 1, points: xs.map((x, k) => [x, 1e4 * (d.box[k] - d.bill[k])]) };
    p2.render({ x: { ...X, label: 'date' }, y: { domain: yRange([sp], dom), label: 'spread (bp)' }, tip: { head: (v) => fmtDate(isoOf(v)), val: (v) => `${fmt(v, 0)} bp` }, series: [sp], fill: 'spread' });
    const s3 = [];
    if (shown2.q) s3.push(ser('q', 'dividend yield q', C.accent, 1.5, d.q));
    if (shown2.carry) s3.push(ser('carry', 'net carry b', C.ink, 1.5, d.carry));
    p3.render({ x: { ...X, label: 'date' }, y: { domain: s3.length ? yRange(s3, dom) : [0, 1], label: '% a year' }, tip: { head: (v) => fmtDate(isoOf(v)), val: (v) => pct(v, 2), order: ['carry', 'q'] }, series: s3.length ? s3 : empty(0) });
  }
  async function show() {
    const u = LIVE.find((x) => x.key === st.u);
    if (!cache[st.u]) {
      sentence.textContent = `Loading the ${u.label} surface…`;
      tbill ??= await fetch(`${GEN}tbill.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      const s = withCash(await loadSurface(GEN, st.u), tbill);
      cache[st.u] = { s, d: boxData(s) };
    }
    const { s, d } = cache[st.u];
    let sb = 0, sbill = 0, wide = -Infinity, at = 0;
    for (let i = 0; i < s.n; i++) {
      sb += d.box[i];
      sbill += d.bill[i];
      const v = d.box[i] - d.bill[i];
      if (v > wide) [wide, at] = [v, i];
    }
    const mb = sb / s.n, mt = sbill / s.n;
    sentence.innerHTML = `Over the full history, the 3-month box rate on ${u.label} averaged ${pct(100 * mb, 2)} against ${pct(100 * mt, 2)} for T-bills, a spread of ${fmt(1e4 * (mb - mt), 0)} bp; the spread was widest on ${fmtDate(s.dates[at])}, at ${fmt(1e4 * wide, 0)} bp.`;
    const ev = u.events.filter(([, a, b]) => a >= s.dates[0] && b <= s.dates[s.n - 1]);
    events.replaceChildren(...ev.map(([name, a, b]) => {
      const c = chip(name, false, () => zoom(st.zoom && Math.abs(st.zoom[0] - dayNumber(a)) < 1e-9 ? null : [dayNumber(a), dayNumber(b)]));
      c.dataset.from = a;
      c.title = `Zoom to ${fmtDate(a)} to ${fmtDate(b)} (click again to reset)`;
      return c;
    }));
    st.zoom = null;
    reset.hidden = true;
    draw();
  }
  await show();
}

export function boxPage() {
  injectHeader();
  noteToc();
  const e = { ...example(), K: EXAMPLE.K };
  const figs = Object.fromEntries([...document.querySelectorAll('figure.nfig')].map((f) => [f.dataset.fig, f]));
  figSyntheticParity(figs['synthetic-parity'], e);
  figBoxQuotes(figs['box-quotes'], e);
  figExecutionLimits(figs['execution-limits'], e, EXAMPLE);
  figPrepaidSpotForward(figs['prepaid-spot-forward'], e, EXAMPLE);
  renderNoteMath(q1('main'));
  onBoxData(q1('[data-mount="on-data"]')).catch((err) => {
    q1('[data-mount="on-data"]').innerHTML = `<p class="builder-error">The data could not be loaded (${err.message}).</p>`;
  });
}
