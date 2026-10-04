// D3 chart components: payoff and P&L chart, Greek chart, catalogue sparkline.
// D3 v7 is loaded as a classic script (vendor/d3/d3.min.js) before this module.

import { toDesk } from './bs.js';
import { strategyPrice, payoffAtExpiry } from './legs.js';
import { slider, fmt, fmtSigned, fmtDays, DAYS_PER_YEAR } from './ui.js';

const d3 = window.d3;
const DUR = 250;
const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const C = {
  ink: token('--ink') || '#111111',
  muted: token('--muted') || '#6B6B6B',
  accent: token('--accent') || '#2F5BEA',
  pos: token('--pos') || '#1F8A4C',
  neg: token('--neg') || '#C2362F',
};
// Sequential gray ramp for maturities: longest lightest, shortest darkest.
const RAMP = ['#B3B3AE', '#85857F', '#50504C', '#111111'];

let uid = 0;
const linspace = (a, b, n) => d3.range(n).map((i) => a + ((b - a) * i) / (n - 1));

// Spot grid on [K - w, K + w], denser near the strike where short-dated Greeks are
// sharpest (spacing about 0.4x uniform at K, 2.5x at the edges). Includes K itself.
function strikeGrid(K, w, n = 361) {
  const a = 2.5;
  return linspace(-1, 1, n).map((u) => K + (w * Math.sinh(a * u)) / Math.sinh(a));
}

// ---------------------------------------------------------------------------
// Plot: one responsive SVG line chart. Series carry their own colors; the
// hovered series switches to the accent. Labels sit at the end of each curve.

class Plot {
  constructor(mount, opts = {}) {
    this.o = { right: 44, highlight: true, ...opts };
    this.box = document.createElement('div');
    this.box.className = 'plot';
    mount.appendChild(this.box);
    this.hi = null;
    this.width = 0;

    const id = `plot${++uid}`;
    const svg = (this.svg = d3.select(this.box).append('svg').attr('role', 'img'));
    if (opts.ariaLabel) svg.attr('aria-label', opts.ariaLabel);
    const defs = svg.append('defs');
    this.clip = defs.append('clipPath').attr('id', `${id}c`).append('rect');
    this.clipPos = defs.append('clipPath').attr('id', `${id}p`).append('rect');
    this.clipNeg = defs.append('clipPath').attr('id', `${id}n`).append('rect');

    const g = (this.g = svg.append('g'));
    this.gY = g.append('g').attr('class', 'axis grid');
    this.zero = g.append('line').attr('stroke', '#C9C9C4').attr('shape-rendering', 'crispEdges');
    this.gX = g.append('g').attr('class', 'axis');
    const fill = g.append('g').attr('clip-path', `url(#${id}c)`);
    this.fillPos = fill.append('path').attr('clip-path', `url(#${id}p)`).attr('fill', C.pos).attr('fill-opacity', 0.08);
    this.fillNeg = fill.append('path').attr('clip-path', `url(#${id}n)`).attr('fill', C.neg).attr('fill-opacity', 0.08);
    this.gMarkers = g.append('g');
    this.gSeries = g.append('g').attr('clip-path', `url(#${id}c)`);
    this.gLabels = g.append('g');
    this.gDots = g.append('g');
    this.yLabel = g.append('text').attr('class', 'axis-label');
    this.xLabel = g.append('text').attr('class', 'axis-label').attr('text-anchor', 'end');
    this.gHover = g.append('g').style('display', 'none').attr('pointer-events', 'none');
    this.cross = this.gHover.append('line').attr('class', 'crosshair');
    this.overlay = g.append('rect').attr('fill', 'transparent');
    this.tip = d3.select(this.box).append('div').attr('class', 'tip');

    this.overlay
      .on('pointermove pointerdown', (e) => this.hover(e))
      .on('pointerleave', () => this.unhover());
    new ResizeObserver(() => this.resize()).observe(this.box);
  }

  resize() {
    const w = Math.round(this.box.clientWidth);
    if (!w || w === this.width) return;
    this.width = w;
    this.height = Math.round(Math.max(240, Math.min(380, w * 0.46)));
    if (this.data) this.draw(false);
  }

  render(data, animate = true) {
    this.data = data;
    for (const s of data.series) s.asc = s.points[0][0] <= s.points.at(-1)[0] ? s.points : [...s.points].reverse();
    if (this.width) this.draw(animate);
  }

  colorOf(s) {
    return s.id === this.hi ? C.accent : s.color;
  }

  draw(animate) {
    const d = this.data;
    const W = this.width;
    const H = this.height;
    const narrow = W < 560;
    const m = { top: 30, right: this.o.right, bottom: 42, left: narrow ? 46 : 58 };
    const iw = W - m.left - m.right;
    const ih = H - m.top - m.bottom;
    this.m = m;
    this.iw = iw;

    this.svg.attr('viewBox', `0 0 ${W} ${H}`).attr('width', W).attr('height', H);
    this.g.attr('transform', `translate(${m.left},${m.top})`);
    this.clip.attr('x', -3).attr('y', -4).attr('width', iw + 6).attr('height', ih + 8);
    this.overlay.attr('width', iw).attr('height', ih);

    const x = (this.x = d3.scaleLinear().domain(d.x.domain).range([0, iw]));
    let [lo, hi] = d.y.domain || d3.extent(d.series.flatMap((s) => s.points.map((p) => p[1])).filter(Number.isFinite));
    lo = Math.min(lo, 0);
    hi = Math.max(hi, 0);
    if (hi - lo < 1e-12) hi = lo + 1;
    const y = (this.y = d3.scaleLinear().domain([lo, hi]).nice(5).range([ih, 0]));

    const t = this.svg.transition('u').duration(animate ? DUR : 0).ease(d3.easeCubicOut);
    const tr = (sel) => sel.transition(t);

    // Axes and horizontal gridlines.
    const yAxis = d3.axisLeft(y).ticks(narrow ? 4 : 5).tickSize(-iw).tickPadding(8);
    if (d.y.tickFormat) yAxis.tickFormat(d.y.tickFormat);
    tr(this.gY).call(yAxis);
    this.gY.select('.domain').remove();
    const xAxis = d3.axisBottom(x).tickSize(4).tickPadding(6);
    if (d.x.tickValues) xAxis.tickValues(d.x.tickValues);
    else xAxis.ticks(narrow ? 4 : 7);
    if (d.x.tickFormat) xAxis.tickFormat(d.x.tickFormat);
    this.gX.attr('transform', `translate(0,${ih})`);
    tr(this.gX).call(xAxis);
    tr(this.zero).attr('x1', 0).attr('x2', iw).attr('y1', y(0)).attr('y2', y(0));
    this.yLabel.attr('x', -m.left + 4).attr('y', -14).text(d.y.label);
    this.xLabel.attr('x', iw).attr('y', ih + 36).text(d.x.label);

    const line = d3.line().defined((p) => Number.isFinite(p[1])).x((p) => x(p[0])).y((p) => y(p[1]));

    // Fill between a series and zero: gains in --pos, losses in --neg.
    const fs = d.fill && d.series.find((s) => s.id === d.fill);
    const area = d3.area().x((p) => x(p[0])).y0(y(0)).y1((p) => y(p[1]));
    tr(this.clipPos).attr('x', 0).attr('y', -4).attr('width', iw).attr('height', Math.max(0, y(0) + 4));
    tr(this.clipNeg).attr('x', 0).attr('y', y(0)).attr('width', iw).attr('height', Math.max(0, ih - y(0) + 4));
    for (const p of [this.fillPos, this.fillNeg]) {
      if (fs) tr(p.style('display', null)).attr('d', area(fs.points));
      else p.style('display', 'none');
    }

    // Series.
    const paths = this.gSeries.selectAll('path.series').data(d.series, (s) => s.id);
    paths.exit().remove();
    const entered = paths.enter().append('path').attr('class', 'series').attr('d', (s) => line(s.points)).attr('opacity', 0);
    const all = entered.merge(paths);
    all.attr('stroke', (s) => this.colorOf(s)).attr('stroke-width', (s) => s.width || 1.75);
    tr(all).attr('d', (s) => line(s.points)).attr('opacity', 1);

    // Direct labels at the right end of each curve, nudged apart to avoid overlap.
    const ends = d.series
      .filter((s) => s.label)
      .map((s) => {
        const pts = s.points.filter((p) => Number.isFinite(p[1]));
        const p = x(pts[0][0]) > x(pts.at(-1)[0]) ? pts[0] : pts.at(-1);
        return { s, x: x(p[0]), y: Math.max(0, Math.min(ih, y(p[1]))) };
      })
      .sort((a, b) => a.y - b.y);
    const gap = 13;
    for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + gap);
    for (let i = ends.length - 1; i >= 0; i--) {
      const max = i === ends.length - 1 ? ih + 4 : ends[i + 1].y - gap;
      ends[i].y = Math.min(ends[i].y, max);
    }
    const labels = this.gLabels.selectAll('text').data(ends, (e) => e.s.id);
    labels.exit().remove();
    const lab = labels
      .enter()
      .append('text')
      .attr('class', 'series-label')
      .attr('x', (e) => e.x + 6)
      .attr('y', (e) => e.y)
      .attr('dy', '0.32em')
      .merge(labels)
      .text((e) => e.s.label)
      .attr('fill', (e) => this.colorOf(e.s));
    tr(lab).attr('x', (e) => e.x + 6).attr('y', (e) => e.y);

    // Markers: vertical (x) and horizontal (y) reference lines.
    const markers = (d.markers || []).map((mk) => ({ ...mk, inside: mk.axis === 'x' ? mk.value >= Math.min(...x.domain()) && mk.value <= Math.max(...x.domain()) : true }));
    const mg = this.gMarkers.selectAll('g.mk').data(markers, (mk) => mk.id);
    mg.exit().remove();
    const mEnter = mg.enter().append('g').attr('class', 'mk');
    mEnter.append('line').attr('class', 'marker');
    mEnter.append('text').attr('class', 'marker-label');
    const mAll = mEnter.merge(mg).style('display', (mk) => (mk.inside ? null : 'none'));
    mAll.select('text').text((mk) => mk.label).attr('text-anchor', (mk) => (mk.anchor === 'end' ? 'end' : 'start'));
    mAll.each(function (mk) {
      const sel = d3.select(this);
      const isX = mk.axis === 'x';
      const fresh = mEnter.nodes().includes(this);
      const ln = sel.select('line');
      const tx = sel.select('text');
      const L = isX ? { x1: x(mk.value), x2: x(mk.value), y1: 0, y2: ih } : { x1: 0, x2: iw, y1: y(mk.value), y2: y(mk.value) };
      const T = isX
        ? { x: x(mk.value) + (mk.anchor === 'end' ? -5 : 5), y: mk.pos === 'bottom' ? ih - 6 : 10 }
        : { x: mk.anchor === 'end' ? iw - 4 : 4, y: y(mk.value) - 6 };
      const set = (s, o) => { for (const k in o) s.attr(k, o[k]); };
      if (fresh) { set(ln, L); set(tx, T); }
      set(tr(ln), L);
      set(tr(tx), T);
    });

    // Dots (current position).
    const dots = this.gDots.selectAll('circle').data(d.dots || [], (p) => p.id);
    dots.exit().remove();
    const dAll = dots.enter().append('circle').attr('class', 'dot').attr('r', 4).attr('cx', (p) => x(p.x)).attr('cy', (p) => y(p.y)).merge(dots);
    dAll.attr('fill', (p) => p.color);
    tr(dAll).attr('cx', (p) => x(p.x)).attr('cy', (p) => y(p.y));

    this.cross.attr('y1', 0).attr('y2', ih);
    if (this.px != null) this.showAt(this.px, this.py);
  }

  valueAt(s, xv) {
    const pts = s.asc;
    const i = d3.bisector((p) => p[0]).left(pts, xv);
    if (i <= 0) return pts[0][1];
    if (i >= pts.length) return pts.at(-1)[1];
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    return y0 + ((y1 - y0) * (xv - x0)) / (x1 - x0);
  }

  hover(e) {
    const [px, py] = d3.pointer(e, this.g.node());
    this.showAt(px, py);
  }

  showAt(px, py) {
    if (!this.data || !this.x) return;
    px = Math.max(0, Math.min(this.iw, px));
    this.px = px;
    this.py = py;
    const d = this.data;
    const xv = this.x.invert(px);
    const rows = d.series.map((s) => ({ s, v: this.valueAt(s, xv) }));
    if (this.o.highlight) {
      let best = null;
      for (const r of rows) if (Number.isFinite(r.v) && (!best || Math.abs(this.y(r.v) - py) < Math.abs(this.y(best.v) - py))) best = r;
      this.setHi(best ? best.s.id : null);
    }
    this.gHover.style('display', null);
    this.cross.attr('x1', px).attr('x2', px);
    const hd = this.gHover.selectAll('circle').data(rows, (r) => r.s.id);
    hd.exit().remove();
    hd.enter()
      .append('circle')
      .attr('r', 3)
      .merge(hd)
      .attr('cx', px)
      .attr('cy', (r) => this.y(r.v))
      .attr('fill', (r) => this.colorOf(r.s))
      .style('display', (r) => (Number.isFinite(r.v) ? null : 'none'));

    const fmtY = d.y.fmt || ((v) => fmt(v));
    this.tip.html(
      `<div class="x">${d.x.fmt(xv)}</div>` +
        rows
          .map((r) => `<div class="row${r.s.id === this.hi ? ' hi' : ''}"><span>${r.s.name || r.s.label}</span><span>${fmtY(r.v)}</span></div>`)
          .join(''),
    );
    const tipW = this.tip.node().offsetWidth;
    let left = this.m.left + px + 14;
    if (left + tipW > this.width - 4) left = this.m.left + px - 14 - tipW;
    this.tip.style('left', `${Math.max(4, left)}px`).classed('show', true);
  }

  unhover() {
    this.px = this.py = null;
    this.gHover.style('display', 'none');
    this.tip.classed('show', false);
    this.setHi(null);
  }

  setHi(id) {
    if (id === this.hi) return;
    this.hi = id;
    this.gSeries.selectAll('path.series').attr('stroke', (s) => this.colorOf(s)).filter((s) => s.id === id).raise();
    this.gLabels.selectAll('text').attr('fill', (e) => this.colorOf(e.s));
  }
}

// ---------------------------------------------------------------------------
// Small DOM helpers for chart controls.

function el(tag, cls, html) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html != null) n.innerHTML = html;
  return n;
}

function chip(label, on, onClick) {
  const b = el('button', `chip${on ? ' on' : ''}`, label);
  b.type = 'button';
  b.setAttribute('aria-pressed', on);
  b.addEventListener('click', onClick);
  return b;
}

const setOn = (b, on) => {
  b.classList.toggle('on', on);
  b.setAttribute('aria-pressed', on);
};

// ---------------------------------------------------------------------------
// Chart A: payoff and P&L. A time slider moves tau from T to 0.
// build(p) returns the strategy struck at the panel's K and dated at its T.

export function payoffChart(mount, { build }) {
  const fig = el('figure', 'chart bleed');
  mount.appendChild(fig);
  const plot = new Plot(fig, { right: 64, highlight: false, ariaLabel: 'Payoff and P&L chart' });
  const controls = el('div', 'controls');
  const readout = el('div', 'readout');
  fig.append(controls, readout);

  let frac = 0; // fraction of T elapsed: 0 = today (tau = T), 1 = expiry
  let p;
  const tLabel = el('span', '', 'time to expiry');
  const tVal = el('span', 'v');
  const sl = slider({
    min: 0, max: 1000, step: 1, value: 0, label: 'time to expiry',
    onInput: (v) => { frac = v / 1000; render(); },
  });
  controls.append(tLabel, sl.input, tVal);

  function render(animate = true) {
    const strat = build(p);
    const K = p.K;
    const C0 = strategyPrice(strat, p.S0, p.sigma, p.r, 0);
    const t = frac * p.T;
    const tauDays = (p.T - t) * DAYS_PER_YEAR;
    const xs = strikeGrid(K, 0.5 * K);
    const expiry = xs.map((S) => [S, payoffAtExpiry(strat, S) - C0]);
    const today = xs.map((S) => [S, strategyPrice(strat, S, p.sigma, p.r, t) - C0]);
    // Fixed y-range for a given panel, so the convergence reads clearly.
    const start = xs.map((S) => strategyPrice(strat, S, p.sigma, p.r, 0) - C0);
    const ys = [...expiry.map((q) => q[1]), ...start];
    const be = K + C0;
    const nowS0 = strategyPrice(strat, p.S0, p.sigma, p.r, t);

    plot.render(
      {
        x: { domain: [xs[0], xs.at(-1)], label: 'spot at expiry, S_T', fmt: (v) => `S = ${v.toFixed(2)}` },
        y: { domain: [d3.min(ys), d3.max(ys)], label: 'P&L', fmt: (v) => fmtSigned(v, 2) },
        series: [
          { id: 'expiry', label: 'expiry', name: 'at expiry', color: C.ink, width: 2, points: expiry },
          { id: 'today', label: 'today', name: `today, τ = ${fmtDays(round2(tauDays))}`, color: C.accent, width: 1.75, points: today },
        ],
        fill: 'expiry',
        markers: [
          { id: 'K', axis: 'x', value: K, label: `K ${K}`, pos: 'bottom', anchor: 'end' },
          { id: 'be', axis: 'x', value: be, label: `breakeven ${be.toFixed(2)}`, pos: 'top' },
          { id: 'ml', axis: 'y', value: -C0, label: `max loss ${fmt(-C0, 2)}` },
        ],
        dots: [{ id: 's0', x: p.S0, y: nowS0 - C0, color: C.accent }],
      },
      animate,
    );
    tVal.textContent = `τ = ${fmtDays(round2(tauDays))}`;
    readout.innerHTML = `Premium <b>C₀ = ${fmt(C0)}</b>. At S₀ = ${p.S0} with τ = ${fmtDays(round2(tauDays))}: value ${fmt(nowS0)}, P&amp;L ${fmtSigned(nowS0 - C0, 4)}.`;
  }

  return {
    update(next, animate = true) {
      p = next;
      render(animate);
    },
  };
}

const round2 = (v) => Math.round(v * 100) / 100;

// ---------------------------------------------------------------------------
// Greek chart. View 1: vs spot, one series per time to expiry. View 2: vs time
// to expiry, one series per moneyness. Own vol slider, linked to the panel
// until moved. greeksAt(p, S, tau, sigma) returns raw Greeks.

const MATURITIES = [
  { id: '3M', tau: 0.25 },
  { id: '1M', tau: 1 / 12 },
  { id: '1W', tau: 7 / DAYS_PER_YEAR },
  { id: '1D', tau: 1 / DAYS_PER_YEAR },
];
const MONEYNESS = [
  { id: 'ITM', m: 1.1, color: '#85857F' },
  { id: 'ATM', m: 1.0, color: C.ink },
  { id: 'OTM', m: 0.9, color: '#B3B3AE' },
];
// Days to expiry from 1Y down to 1 day, denser near expiry where Greeks move fast.
const DAYS = [...linspace(365, 14, 160), ...linspace(13.5, 1, 80)];
const TIME_TICKS = new Map([[365, '1Y'], [273.75, '9M'], [182.5, '6M'], [91.25, '3M'], [0, '0']]);

export function greekChart(mount, { key, name, axis, unit, rawUnit, greeksAt }) {
  const fig = el('figure', 'chart bleed');
  fig.id = `chart-${key}`;
  mount.appendChild(fig);

  const state = { view: 'spot', on: new Set(['3M', '1M', '1W']), sigma: null };
  let p;

  const bar = el('div', 'bar');
  const seg = el('div', 'chips seg');
  const views = {
    spot: chip('vs spot', true, () => setView('spot')),
    time: chip('vs time to expiry', false, () => setView('time')),
  };
  seg.append(views.spot, views.time);
  const mats = el('div', 'chips');
  const matChips = {};
  for (const mt of MATURITIES) {
    matChips[mt.id] = chip(mt.id, state.on.has(mt.id), () => {
      if (state.on.has(mt.id) && state.on.size === 1) return;
      state.on.has(mt.id) ? state.on.delete(mt.id) : state.on.add(mt.id);
      setOn(matChips[mt.id], state.on.has(mt.id));
      render();
    });
    matChips[mt.id].title = `time to expiry ${mt.id}`;
    mats.appendChild(matChips[mt.id]);
  }
  bar.append(seg, mats);
  fig.appendChild(bar);

  const plot = new Plot(fig, { right: 40, ariaLabel: `${name} chart` });

  const controls = el('div', 'controls');
  const vVal = el('span', 'v');
  const vol = slider({
    min: 5, max: 80, step: 0.5, value: 20, label: `${name} chart volatility`,
    onInput: (v) => { state.sigma = v / 100; render(); },
  });
  const reset = el('button', 'link', 'reset');
  reset.type = 'button';
  reset.addEventListener('click', () => {
    state.sigma = null;
    render();
  });
  controls.append(el('span', '', 'σ'), vol.input, vVal, reset);
  const readout = el('div', 'readout');
  fig.append(controls, readout);

  function setView(v) {
    state.view = v;
    setOn(views.spot, v === 'spot');
    setOn(views.time, v === 'time');
    mats.style.visibility = v === 'spot' ? 'visible' : 'hidden';
    plot.unhover();
    render();
  }

  const desk = (S, tau, sigma) => toDesk(greeksAt(p, S, tau, sigma))[key];

  function render(animate = true) {
    const sigma = state.sigma ?? p.sigma;
    vol.set(sigma * 100);
    vVal.textContent = `${+(sigma * 100).toFixed(1)}%`;
    reset.disabled = state.sigma == null;

    let data;
    if (state.view === 'spot') {
      const xs = strikeGrid(p.K, 0.4 * p.K);
      data = {
        x: { domain: [xs[0], xs.at(-1)], label: 'spot, S', fmt: (v) => `S = ${v.toFixed(2)}` },
        series: MATURITIES.map((mt, i) => ({ ...mt, color: RAMP[i] }))
          .filter((mt) => state.on.has(mt.id))
          .map((mt) => ({ id: mt.id, label: mt.id, color: mt.color, points: xs.map((S) => [S, desk(S, mt.tau, sigma)]) })),
        markers: [{ id: 's0', axis: 'x', value: p.S0, label: 'S₀', pos: 'top' }],
      };
    } else {
      data = {
        x: {
          domain: [365, 0],
          label: 'time to expiry',
          tickValues: [...TIME_TICKS.keys()],
          tickFormat: (v) => TIME_TICKS.get(v),
          fmt: (v) => `τ = ${v.toFixed(1)} d`,
        },
        series: MONEYNESS.map((mo) => ({
          id: mo.id,
          label: mo.id,
          name: `${mo.id}, S = ${+(mo.m * p.K).toFixed(2)}`,
          color: mo.color,
          points: DAYS.map((dd) => [dd, desk(mo.m * p.K, dd / DAYS_PER_YEAR, sigma)]),
        })),
        markers: [{ id: 'T', axis: 'x', value: p.Tdays, label: 'T', pos: 'top' }],
      };
    }
    data.y = { label: axis };
    plot.render(data, animate);

    const raw = greeksAt(p, p.S0, p.T, sigma)[key];
    const dv = toDesk({ [key]: raw })[key];
    readout.innerHTML =
      `${name} at S₀ = ${p.S0}, τ = ${fmtDays(p.Tdays)}, σ = ${+(sigma * 100).toFixed(1)}%: <b>${fmt(dv)}</b>${unit ? ' ' + unit : ''}` +
      (rawUnit ? ` <span class="muted">(${fmt(raw)} ${rawUnit})</span>` : '');
  }

  return {
    update(next, animate = true) {
      p = next;
      render(animate);
    },
  };
}

// ---------------------------------------------------------------------------
// Catalogue sparkline: P&L at expiry, net of the Black-Scholes premium.

export function sparkline(strategy, { w = 56, h = 20, sigma = 0.2, r = 0.04 } = {}) {
  const K = strategy.legs[0].K;
  const C0 = strategyPrice(strategy, K, sigma, r, 0);
  const xs = linspace(0.5 * K, 1.5 * K, 41);
  const ys = xs.map((S) => payoffAtExpiry(strategy, S) - C0);
  const x = d3.scaleLinear().domain([xs[0], xs.at(-1)]).range([0, w]);
  const y = d3.scaleLinear().domain(d3.extent([...ys, 0])).range([h - 1, 1]);
  const path = d3.line().x((_, i) => x(xs[i])).y((v) => y(v))(ys);
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"><line x1="0" x2="${w}" y1="${y(0)}" y2="${y(0)}"/><path d="${path}"/></svg>`;
}
