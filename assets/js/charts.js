// D3 chart components: payoff and P&L chart, Greek chart, Greek tiles, sparkline.
// D3 v7 is loaded as a classic script (vendor/d3/d3.min.js) before this module.

import { toDesk } from './bs.js';
import { strategyPrice, payoffAtExpiry } from './legs.js';
import { controlRow, renderMath, fmt, fmtSigned, fmtDays, DAYS_PER_YEAR } from './ui.js';

const d3 = window.d3;
const DUR = 250;
const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const C = {
  ink: token('--ink') || '#111111',
  accent: token('--accent') || '#2F5BEA',
  pos: token('--pos') || '#1F8A4C',
  neg: token('--neg') || '#C2362F',
};

// Maturities and their colors (Okabe-Ito, colorblind-safe). The chips are the legend.
export const MATURITIES = [
  { id: '3M', tau: 0.25, color: '#0072B2' },
  { id: '1M', tau: 1 / 12, color: '#009E73' },
  { id: '1W', tau: 7 / DAYS_PER_YEAR, color: '#E69F00' },
  { id: '1D', tau: 1 / DAYS_PER_YEAR, color: '#D55E00' },
];

let uid = 0;
const linspace = (a, b, n) => d3.range(n).map((i) => a + ((b - a) * i) / (n - 1));

// Spot grid on [K - w, K + w], denser near the strike where short-dated Greeks are
// sharpest (spacing about 0.4x uniform at K, 2.5x at the edges). Includes K itself.
function strikeGrid(K, w, n = 361) {
  const a = 2.5;
  return linspace(-1, 1, n).map((u) => K + (w * Math.sinh(a * u)) / Math.sinh(a));
}

// ---------------------------------------------------------------------------
// Plot: one responsive SVG line chart. Hovering brings the nearest series forward
// (others dim). Optional labels at the right end of each curve.

class Plot {
  constructor(mount, opts = {}) {
    this.o = { right: 16, highlight: true, endLabels: false, ...opts };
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
    this.height = w < 600 ? 260 : 320;
    if (this.data) this.draw(false);
  }

  render(data, animate = true) {
    this.data = data;
    for (const s of data.series) s.asc = s.points[0][0] <= s.points.at(-1)[0] ? s.points : [...s.points].reverse();
    if (this.width) this.draw(animate);
  }

  draw(animate) {
    const d = this.data;
    const W = this.width;
    const H = this.height;
    const narrow = W < 600;
    const m = { top: 28, right: this.o.right, bottom: 40, left: narrow ? 46 : 58 };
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
    lo = Math.min(lo ?? 0, 0);
    hi = Math.max(hi ?? 0, 0);
    if (hi - lo < 1e-12) hi = lo + 1;
    const y = (this.y = d3.scaleLinear().domain([lo, hi]).nice(5).range([ih, 0]));

    const t = this.svg.transition('u').duration(animate ? DUR : 0).ease(d3.easeCubicOut);
    const tr = (sel) => sel.transition(t);

    // Axes and horizontal gridlines.
    const yAxis = d3.axisLeft(y).ticks(narrow ? 4 : 5).tickSize(-iw).tickPadding(8);
    tr(this.gY).call(yAxis);
    this.gY.select('.domain').remove();
    const xAxis = d3.axisBottom(x).tickSize(4).tickPadding(6).ticks(narrow ? 4 : 7);
    this.gX.attr('transform', `translate(0,${ih})`);
    tr(this.gX).call(xAxis);
    tr(this.zero).attr('x1', 0).attr('x2', iw).attr('y1', y(0)).attr('y2', y(0));
    this.yLabel.attr('x', -m.left + 4).attr('y', -12).text(d.y.label);
    this.xLabel.attr('x', iw).attr('y', ih + 34).text(d.x.label);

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
    all.attr('stroke', (s) => s.color).attr('stroke-width', (s) => s.width || 2);
    tr(all).attr('d', (s) => line(s.points)).attr('opacity', (s) => this.opacityOf(s));

    // Optional direct labels at the right end of each curve, nudged apart.
    const ends = !this.o.endLabels ? [] : d.series
      .map((s) => {
        const p = s.asc.filter((q) => Number.isFinite(q[1])).at(-1);
        return { s, x: x(p[0]), y: Math.max(0, Math.min(ih, y(p[1]))) };
      })
      .sort((a, b) => a.y - b.y);
    for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 13);
    const labels = this.gLabels.selectAll('text').data(ends, (e) => e.s.id);
    labels.exit().remove();
    const lab = labels.enter().append('text').attr('class', 'series-label').attr('dy', '0.32em')
      .attr('x', (e) => e.x + 6).attr('y', (e) => e.y).merge(labels)
      .text((e) => e.s.label).attr('fill', (e) => e.s.color);
    tr(lab).attr('x', (e) => e.x + 6).attr('y', (e) => e.y);

    // Markers: vertical (x) and horizontal (y) reference lines.
    const [x0, x1] = x.domain();
    const markers = (d.markers || []).map((mk) => ({ ...mk, inside: mk.axis !== 'x' || (mk.value >= x0 && mk.value <= x1) }));
    const mg = this.gMarkers.selectAll('g.mk').data(markers, (mk) => mk.id);
    mg.exit().remove();
    const mEnter = mg.enter().append('g').attr('class', 'mk');
    mEnter.append('line').attr('class', 'marker');
    mEnter.append('text').attr('class', 'marker-label');
    const fresh = new Set(mEnter.nodes());
    mEnter.merge(mg).style('display', (mk) => (mk.inside ? null : 'none')).each(function (mk) {
      const sel = d3.select(this);
      const isX = mk.axis === 'x';
      const L = isX ? { x1: x(mk.value), x2: x(mk.value), y1: 0, y2: ih } : { x1: 0, x2: iw, y1: y(mk.value), y2: y(mk.value) };
      const T = isX
        ? { x: x(mk.value) + (mk.anchor === 'end' ? -5 : 5), y: mk.pos === 'bottom' ? ih - 6 : 10 }
        : { x: 4, y: y(mk.value) - 6 };
      const ln = sel.select('line');
      const tx = sel.select('text').text(mk.label).attr('text-anchor', mk.anchor === 'end' ? 'end' : 'start');
      const set = (s, o) => { for (const k in o) s.attr(k, o[k]); };
      if (fresh.has(this)) { set(ln, L); set(tx, T); }
      set(tr(ln), L);
      set(tr(tx), T);
    });

    // Dots (current position).
    const dots = this.gDots.selectAll('circle').data(d.dots || [], (p) => p.id);
    dots.exit().remove();
    const dAll = dots.enter().append('circle').attr('class', 'dot').attr('r', 4)
      .attr('cx', (p) => x(p.x)).attr('cy', (p) => y(p.y)).merge(dots);
    dAll.attr('fill', (p) => p.color);
    tr(dAll).attr('cx', (p) => x(p.x)).attr('cy', (p) => y(p.y));

    this.cross.attr('y1', 0).attr('y2', ih);
    if (this.px != null) this.showAt(this.px, this.py);
  }

  opacityOf(s) {
    return this.hi == null || s.id === this.hi ? 1 : 0.28;
  }

  valueAt(s, xv) {
    const pts = s.asc;
    const i = d3.bisector((p) => p[0]).left(pts, xv);
    if (i <= 0) return pts[0][1];
    if (i >= pts.length) return pts.at(-1)[1];
    const [xa, ya] = pts[i - 1];
    const [xb, yb] = pts[i];
    return ya + ((yb - ya) * (xv - xa)) / (xb - xa);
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
    if (this.o.highlight && rows.length > 1) {
      let best = null;
      for (const r of rows) if (Number.isFinite(r.v) && (!best || Math.abs(this.y(r.v) - py) < Math.abs(this.y(best.v) - py))) best = r;
      this.setHi(best ? best.s.id : null);
    }
    this.gHover.style('display', null);
    this.cross.attr('x1', px).attr('x2', px);
    const hd = this.gHover.selectAll('circle').data(rows, (r) => r.s.id);
    hd.exit().remove();
    hd.enter().append('circle').attr('r', 3.5).merge(hd)
      .attr('cx', px).attr('cy', (r) => this.y(r.v)).attr('fill', (r) => r.s.color)
      .style('display', (r) => (Number.isFinite(r.v) ? null : 'none'));

    const fmtY = d.y.fmt || ((v) => fmt(v));
    this.tip.html(
      `<div class="x">${d.x.fmt(xv)}${d.y.unit ? ` · ${d.y.unit}` : ''}</div>` +
        rows.map((r) => `<div class="row${r.s.id === this.hi ? ' hi' : ''}"><span><i style="background:${r.s.color}"></i>${r.s.name || r.s.label}</span><span>${fmtY(r.v)}</span></div>`).join(''),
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
    this.gSeries.selectAll('path.series').attr('opacity', (s) => this.opacityOf(s)).filter((s) => s.id === id).raise();
  }
}

// ---------------------------------------------------------------------------
// Small DOM helpers.

function el(tag, cls, html) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html != null) n.innerHTML = html;
  return n;
}

function chip(html, on, onClick, color) {
  const b = el('button', `chip${on ? ' on' : ''}`, color ? `<i class="sw"></i>${html}` : html);
  b.type = 'button';
  if (color) b.style.setProperty('--c', color);
  b.setAttribute('aria-pressed', on);
  b.addEventListener('click', onClick);
  return b;
}

const setOn = (b, on) => {
  b.classList.toggle('on', on);
  b.setAttribute('aria-pressed', on);
};

// ---------------------------------------------------------------------------
// Payoff and P&L chart with its own control row. build(p) returns the strategy
// struck at p.K and dated at p.T (years).

export function payoffChart(mount, { build }) {
  const fig = el('figure', 'chart');
  mount.appendChild(fig);
  const plot = new Plot(fig, { right: 62, highlight: false, endLabels: true, ariaLabel: 'Payoff and P&L chart' });
  const controls = el('div', 'controls');
  fig.appendChild(controls);

  const state = { S0: 100, K: 100, sigma: 20, r: 4, T: 91, days: 0 };
  let theo = true;
  const ctl = controlRow(
    controls,
    [
      { key: 'S0', label: 'S₀', title: 'spot at purchase', min: 40, max: 200, step: 0.5 },
      { key: 'K', label: 'K', title: 'strike', min: 40, max: 200, step: 1 },
      { key: 'sigma', label: 'σ', title: 'volatility', min: 5, max: 80, step: 0.5, unit: '%' },
      { key: 'r', label: 'r', title: 'risk-free rate', min: 0, max: 10, step: 0.25, unit: '%' },
      { key: 'T', label: 'T', title: 'days to expiry at purchase', min: 1, max: 730, step: 1, unit: 'd' },
      { key: 'days', label: 'days passed', title: 'days since purchase', min: 0, max: 91, step: 1, unit: 'd' },
    ],
    state,
    (key) => {
      if (key === 'T') ctl.set('days', { max: state.T, value: Math.min(state.days, state.T) });
      render();
    },
  );
  const tog = chip('theoretical P&amp;L', true, () => {
    theo = !theo;
    setOn(tog, theo);
    render();
  }, C.accent);
  tog.title = 'show the value today, C(S, τ) − C₀';
  const togBox = el('div', 'ctl ctl-chip');
  togBox.appendChild(tog);
  ctl.row.appendChild(togBox);

  function render(animate = true) {
    const p = { S0: state.S0, K: state.K, sigma: state.sigma / 100, r: state.r / 100, T: state.T / DAYS_PER_YEAR };
    const strat = build(p);
    const K = p.K;
    const C0 = strategyPrice(strat, p.S0, p.sigma, p.r, 0);
    const t = state.days / DAYS_PER_YEAR;
    const tauDays = state.T - state.days;
    const xs = strikeGrid(K, 0.5 * K);
    const expiry = xs.map((S) => [S, payoffAtExpiry(strat, S) - C0]);
    // Fixed y-range for given parameters, so the convergence reads clearly.
    const start = xs.map((S) => strategyPrice(strat, S, p.sigma, p.r, 0) - C0);
    const ys = [...expiry.map((q) => q[1]), ...start];
    const series = [{ id: 'expiry', label: 'expiry', name: 'at expiry', color: C.ink, width: 2, points: expiry }];
    const dots = [];
    if (theo) {
      const today = xs.map((S) => [S, strategyPrice(strat, S, p.sigma, p.r, t) - C0]);
      series.push({ id: 'today', label: 'today', name: `today, τ = ${fmtDays(tauDays)}`, color: C.accent, width: 2, points: today });
      dots.push({ id: 's0', x: p.S0, y: strategyPrice(strat, p.S0, p.sigma, p.r, t) - C0, color: C.accent });
    }
    const be = K + C0;
    plot.render(
      {
        x: { domain: [xs[0], xs.at(-1)], label: 'spot at expiry, S_T', fmt: (v) => `S = ${v.toFixed(2)}` },
        y: { domain: [d3.min(ys), d3.max(ys)], label: 'P&L', fmt: (v) => fmtSigned(v, 2) },
        series,
        fill: 'expiry',
        markers: [
          { id: 'K', axis: 'x', value: K, label: `K ${K}`, pos: 'bottom', anchor: 'end' },
          { id: 'be', axis: 'x', value: be, label: `breakeven ${be.toFixed(2)}`, pos: 'top' },
          { id: 'ml', axis: 'y', value: -C0, label: `max loss ${fmt(-C0, 2)}` },
        ],
        dots,
      },
      animate,
    );
  }

  render(false);
}

// ---------------------------------------------------------------------------
// Greek chart, vs spot. One instance per page: show(meta) switches the Greek and
// keeps the controls (maturities, K, sigma, r). greeksAt(p, S, tau, sigma) returns
// raw Greeks; meta = {key, axis, unit}.

export function greekChart({ greeksAt }) {
  const fig = el('figure', 'chart');
  const plot = new Plot(fig, { ariaLabel: 'Greek chart' });
  const controls = el('div', 'controls');
  fig.appendChild(controls);

  const state = { on: new Set(['3M', '1W']), K: 100, sigma: 20, r: 4 };
  let meta = null;

  const chips = el('div', 'chips');
  for (const mt of MATURITIES) {
    const b = chip(mt.id, state.on.has(mt.id), () => {
      if (state.on.has(mt.id) && state.on.size === 1) return;
      state.on.has(mt.id) ? state.on.delete(mt.id) : state.on.add(mt.id);
      setOn(b, state.on.has(mt.id));
      render();
    }, mt.color);
    b.title = `time to expiry ${mt.id}`;
    chips.appendChild(b);
  }
  const ctl = controlRow(
    controls,
    [
      { key: 'K', label: 'K', title: 'strike', min: 40, max: 200, step: 1 },
      { key: 'sigma', label: 'σ', title: 'volatility', min: 5, max: 80, step: 0.5, unit: '%' },
      { key: 'r', label: 'r', title: 'risk-free rate', min: 0, max: 10, step: 0.25, unit: '%' },
    ],
    state,
    () => render(),
  );
  const chipBox = el('div', 'ctl ctl-chip');
  chipBox.appendChild(chips);
  ctl.row.prepend(chipBox);

  function render(animate = true) {
    if (!meta) return;
    const p = { K: state.K, r: state.r / 100 };
    const sigma = state.sigma / 100;
    const xs = strikeGrid(p.K, 0.4 * p.K);
    plot.render(
      {
        x: { domain: [xs[0], xs.at(-1)], label: 'spot, S', fmt: (v) => `S = ${v.toFixed(2)}` },
        y: { label: meta.axis, unit: meta.unit },
        series: MATURITIES.filter((mt) => state.on.has(mt.id)).map((mt) => ({
          id: mt.id,
          label: mt.id,
          color: mt.color,
          points: xs.map((S) => [S, toDesk(greeksAt(p, S, mt.tau, sigma))[meta.key]]),
        })),
        markers: [{ id: 'K', axis: 'x', value: p.K, label: 'K', pos: 'top' }],
      },
      animate,
    );
  }

  return {
    el: fig,
    show(m) {
      meta = m;
      plot.unhover();
      render();
    },
  };
}

// ---------------------------------------------------------------------------
// Greek tiles: name, symbol and a thumbnail of the Greek vs spot. items:
// [{key, name, sym, def, thumb: S => value}]; onOpen(key) on click.

export function greekTiles(mount, items, onOpen) {
  const xs = strikeGrid(100, 40, 121);
  const tiles = new Map();
  for (const it of items) {
    const tile = el('div', 'tile');
    const btn = el('button', 'tile-btn',
      `<span class="tile-name">${it.name}${it.sym ? ` <span class="sym">$${it.sym}$</span>` : ''}</span>${thumbnail(xs, xs.map(it.thumb))}`);
    btn.type = 'button';
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', `panel-${it.key}`);
    btn.addEventListener('click', () => onOpen(it.key));
    const def = el('a', 'def', 'def');
    def.href = it.def;
    def.title = `${it.name}: definition in Basics`;
    tile.append(btn, def);
    mount.appendChild(tile);
    tiles.set(it.key, tile);
  }
  renderMath(mount);
  return {
    setOpen(key) {
      for (const [k, tile] of tiles) {
        tile.classList.toggle('open', k === key);
        tile.querySelector('.tile-btn').setAttribute('aria-expanded', k === key);
      }
    },
  };
}

function thumbnail(xs, ys, w = 120, h = 36) {
  const x = d3.scaleLinear().domain(d3.extent(xs)).range([1, w - 1]);
  const y = d3.scaleLinear().domain(d3.extent(ys)).range([h - 3, 3]);
  const path = d3.line().x((_, i) => x(xs[i])).y((v) => y(v))(ys);
  return `<svg class="thumb" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><path d="${path}" vector-effect="non-scaling-stroke"/></svg>`;
}

// ---------------------------------------------------------------------------
// Catalogue sparkline: P&L at expiry, net of the Black-Scholes premium.

export function sparkline(strategy, { w = 64, h = 24, sigma = 0.2, r = 0.04 } = {}) {
  const K = strategy.legs[0].K;
  const C0 = strategyPrice(strategy, K, sigma, r, 0);
  const xs = linspace(0.5 * K, 1.5 * K, 41);
  const ys = xs.map((S) => payoffAtExpiry(strategy, S) - C0);
  const x = d3.scaleLinear().domain([xs[0], xs.at(-1)]).range([0, w]);
  const y = d3.scaleLinear().domain(d3.extent([...ys, 0])).range([h - 1, 1]);
  const path = d3.line().x((_, i) => x(xs[i])).y((v) => y(v))(ys);
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"><line x1="0" x2="${w}" y1="${y(0)}" y2="${y(0)}"/><path d="${path}"/></svg>`;
}
