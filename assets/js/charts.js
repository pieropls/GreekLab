// D3 chart components: payoff and P&L chart, Greek tiles, Greek chart, catalogue sparkline.
// Everything here is strategy-agnostic: it works from a strategy object ({legs, stock?},
// at the reference strikes and maturity) only.
// D3 v7 is loaded as a classic script (vendor/d3/d3.min.js) before this module.

import { toDesk } from './bs.js';
import { sectionCards, strategyPrice, strategyGreeks, valueAtFirstExpiry, payoffAtExpiry, severalExpiries, breakevens, maxLoss, maxGain, spotGrid, withParams, strikesOf, centreOf, isZeroGreek, barrierLeg, barrierDir, hasAsianLeg, chipsOf, TAUS, REF_SPOT } from './legs.js';
import { instruments, replicaValue, replicaScope } from './replica.js';
import { maturityValue } from './mc.js';
import { controlRow, renderMath, fmt, fmtSigned, DAYS_PER_YEAR } from './ui.js';

const d3 = window.d3;
const DUR = 250;
const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
export const C = {
  ink: token('--ink') || '#111111',
  accent: token('--accent') || '#2F5BEA',
  pos: token('--pos') || '#1F8A4C',
  neg: token('--neg') || '#C2362F',
};

// Maturities: blue ramp, every line at least 3:1 contrast on white, with a dash
// pattern as a second cue. The chips are the legend. A page's chips (chipsOf: 3M 1M 1W 1D,
// or 1Y 6M 3M 1M for the reverse convertibles) take the styles in order, longest first;
// the first and third are on by default.
const STYLES = [
  { color: '#7490E8', dash: '6 4', width: 2 },
  { color: '#2F5BEA', dash: '2 3', width: 2 },
  { color: '#1E3FA8', dash: null, width: 2 },
  { color: '#0B1F66', dash: null, width: 2.5 },
];
export const maturitiesOf = (strategy) => chipsOf(strategy).map((id, i) => ({ id, tau: TAUS[id], ...STYLES[i] }));
export const defaultMaturities = (strategy) => [chipsOf(strategy)[0], chipsOf(strategy)[2]];

// Reference parameters for thumbnails: reference strikes, sigma = 20%, r = 4%, the page's
// first maturity (3M, or 1Y for the reverse convertibles).
const REF = { sigma: 0.2, r: 0.04 };

let uid = 0;
const linspace = (a, b, n) => d3.range(n).map((i) => a + ((b - a) * i) / (n - 1));

// Axis titles and readout symbols are math, typeset with KaTeX (loaded before this module).
const tex = (t) => (window.katex ? window.katex.renderToString(t, { throwOnError: false }) : t);
const escapeHTML = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const titleHTML = (spec) => (spec.tex ? tex(spec.tex) : escapeHTML(spec.label || ''));

// Strike controls: one slider per distinct strike of the reference legs, K for one
// strike, K₁ < K₂ < … for several. Moving a strike onto or past a neighbour pushes the
// neighbour to 1 beyond it, so the order is kept.
const STRIKE_RANGE = [40, 200];
const SUBS = '₀₁₂₃₄₅₆₇₈₉';
const strikeLabel = (i, n) => (n === 1 ? 'K' : `K${SUBS[i + 1]}`);
export const strikeKeys = (n) => (n === 1 ? ['K'] : Array.from({ length: n }, (_, i) => `K${i + 1}`));
const strikeSpecs = (n) => strikeKeys(n).map((key, i) => ({
  key, label: strikeLabel(i, n), min: STRIKE_RANGE[0], max: STRIKE_RANGE[1], step: 1,
  title: n === 1 ? 'strike' : i === 0 ? 'lower strike' : i === n - 1 ? 'upper strike' : `strike ${i + 1}`,
}));
// Restores the order after the strike `moved` changed (in place); returns the keys changed.
export function orderStrikes(state, keys, moved) {
  const n = keys.length;
  const i = keys.indexOf(moved);
  const changed = [];
  const put = (k, v) => {
    if (state[k] !== v) changed.push(k);
    state[k] = v;
  };
  put(moved, Math.min(STRIKE_RANGE[1] - (n - 1 - i), Math.max(STRIKE_RANGE[0] + i, state[moved])));
  for (let j = i + 1; j < n; j++) if (state[keys[j]] <= state[keys[j - 1]]) put(keys[j], state[keys[j - 1]] + 1);
  for (let j = i - 1; j >= 0; j--) if (state[keys[j]] >= state[keys[j + 1]]) put(keys[j], state[keys[j + 1]] - 1);
  return changed;
}
// The control row's onChange for strike keys: restore the order on screen too.
const keepOrder = (ctl, state, keys, key) => {
  if (keys.includes(key)) for (const k of orderStrikes(state, keys, key)) ctl.set(k, { value: state[k] });
};

// Level controls of a strategy: its strike keys, kept in increasing order (order), plus
// 'H' for a barrier leg, kept on its side of the reference spot (down barriers 50 to 99, up
// barriers 101 to 150) and free to cross the strike. params lists every level key.
export const BARRIER_RANGE = { down: [50, 99], up: [101, 150] };
export function levelControls(strategy) {
  const ref = strikesOf(strategy);
  const keys = strikeKeys(ref.length);
  const b = barrierLeg(strategy);
  const hRange = b && BARRIER_RANGE[barrierDir(b)];
  const specs = [...strikeSpecs(ref.length), ...(b ? [{ key: 'H', label: 'H', title: 'barrier', min: hRange[0], max: hRange[1], step: 1 }] : [])];
  const defaults = { ...Object.fromEntries(keys.map((k, i) => [k, ref[i]])), ...(b ? { H: b.H } : {}) };
  const build = (st, T) => withParams(strategy, keys.map((k) => st[k]), T, b ? st.H : undefined);
  return { keys, order: keys, params: [...keys, ...(b ? ['H'] : [])], specs, defaults, barrier: b, build };
}

// A barrier level: dashed vertical line, in --neg for a knock-out and --pos for a knock-in,
// its label on the far side from the spot (left of a down barrier, right of an up one).
const barrierMarker = (L, H, label) => ({ id: 'H', axis: 'x', value: H, label, pos: 'top', anchor: barrierDir(L) === 'down' ? 'end' : 'start', cls: L.knock === 'in' ? 'barrier in' : 'barrier' });

// ---------------------------------------------------------------------------
// Plot: one responsive SVG line chart. Hovering brings the nearest series forward
// (others fade, never below 60% opacity). Optional labels at the right end of each curve. opts.height is a
// fixed height in px, or omitted for 320px. opts.clearLabels keeps the labels of vertical
// markers (top and bottom of the plot) clear of the curves and horizontal markers.
// data.band = {a, b, color?, opacity?} shades the area between two series (same x grid),
// by default in --neg at 15%;
// a series with tipOnly is not drawn, only listed in the readout; one with noTip is drawn
// but not listed; endLabel: false drops its end label. data.base (default 0) is the level
// of the reference line, of the gain and loss fills and always inside the y-domain (100,
// the price paid, on the structured notes).

export class Plot {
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
    this.gX = g.append('g').attr('class', 'axis');
    // Zero line, always drawn (the y-domain always includes 0), above the x axis so it
    // stays visible when it sits on the edge of the plot.
    this.zero = g.append('line').attr('stroke', '#C9C9C4').attr('shape-rendering', 'crispEdges');
    const fill = g.append('g').attr('clip-path', `url(#${id}c)`);
    this.fillPos = fill.append('path').attr('clip-path', `url(#${id}p)`).attr('fill', C.pos).attr('fill-opacity', 0.08);
    this.fillNeg = fill.append('path').attr('clip-path', `url(#${id}n)`).attr('fill', C.neg).attr('fill-opacity', 0.08);
    this.band = fill.append('path').attr('fill', C.neg).attr('fill-opacity', 0.15);
    this.gMarkers = g.append('g');
    // Marker labels in their own layer, above every marker line: a line never crosses a label.
    this.gMarkerLabels = g.append('g');
    this.gSeries = g.append('g').attr('clip-path', `url(#${id}c)`);
    this.gLabels = g.append('g');
    this.gDots = g.append('g');

    this.gHover = g.append('g').style('display', 'none').attr('pointer-events', 'none');
    this.cross = this.gHover.append('line').attr('class', 'crosshair');
    this.overlay = g.append('rect').attr('fill', 'transparent');
    this.tip = d3.select(this.box).append('div').attr('class', 'tip');
    this.yTitle = d3.select(this.box).append('div').attr('class', 'axis-title');
    this.xTitle = d3.select(this.box).append('div').attr('class', 'axis-title');

    this.overlay
      .on('pointermove pointerdown', (e) => this.hover(e))
      .on('pointerleave', () => this.unhover());
    new ResizeObserver(() => this.resize()).observe(this.box);
  }

  resize() {
    const w = Math.round(this.box.clientWidth);
    if (!w || w === this.width) return;
    this.width = w;
    this.height = this.o.height || 320;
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
    // Room for the axis titles: y title above the top tick label, x title under the
    // tick labels, each with a 10px gap, so a title never overlaps a tick label.
    const m = { top: 40, right: this.o.right, bottom: 56, left: 60 };
    const iw = W - m.left - m.right;
    const ih = H - m.top - m.bottom;
    this.m = m;
    this.iw = iw;

    this.svg.attr('viewBox', `0 0 ${W} ${H}`).attr('width', W).attr('height', H);
    this.g.attr('transform', `translate(${m.left},${m.top})`);
    this.clip.attr('x', -3).attr('y', -4).attr('width', iw + 6).attr('height', ih + 8);
    this.overlay.attr('width', iw).attr('height', ih);

    const x = (this.x = d3.scaleLinear().domain(d.x.domain).range([0, iw]));
    const placed = placeLabels(d.markers || [], x);
    const B = d.base || 0;
    let [lo, hi] = d.y.domain || d3.extent(d.series.flatMap((s) => s.points.map((p) => p[1])).filter(Number.isFinite));
    lo = Math.min(lo ?? B, B);
    hi = Math.max(hi ?? B, B);
    if (hi - lo < 1e-15) hi = lo + 1;
    const y = (this.y = d3.scaleLinear().domain([lo, hi]).nice(ih < 200 ? 4 : 5).range([ih, 0]));
    if (this.o.clearLabels) clearLabelBands(y, ih, x, { ...d, markers: placed });

    const t = this.svg.transition('u').duration(animate ? DUR : 0).ease(d3.easeCubicOut);
    const tr = (sel) => sel.transition(t);

    // Axes and horizontal gridlines. Small values switch to scientific-style ticks.
    const yTicks = ih < 200 ? 4 : 5;
    const span = Math.max(Math.abs(y.domain()[0]), Math.abs(y.domain()[1]));
    const yFormat = span < 1e-3 ? d3.format('.1e') : y.tickFormat(yTicks);
    const yAxis = d3.axisLeft(y).ticks(yTicks).tickSize(-iw).tickPadding(8).tickFormat(yFormat);
    tr(this.gY).call(yAxis);
    this.gY.select('.domain').remove();
    const xAxis = d3.axisBottom(x).tickSize(4).tickPadding(6).ticks(W < 800 ? 5 : 7);
    this.gX.attr('transform', `translate(0,${ih})`);
    tr(this.gX).call(xAxis);
    tr(this.zero).attr('x1', 0).attr('x2', iw).attr('y1', y(B)).attr('y2', y(B));
    // Axis titles: symbol on y, S on x. Units live in the hover readout only.
    // y: left-aligned with the tick labels, bottom 10px above the top tick label.
    // x: right-aligned with the plot area, top 10px below the tick labels.
    // Tick labels are 11px JetBrains Mono (0.6em per character). Their text is set inside
    // a transition, so the width comes from the formatted values, not from the DOM.
    const tickW = d3.max(y.ticks(yTicks).map(yFormat), (s) => s.length) * 11 * 0.6;
    const TICK_HALF = 7; // half the height of an 11px tick label
    this.yTitle.html(titleHTML(d.y))
      .style('left', `${Math.max(0, m.left - 8 - tickW)}px`)
      .style('top', `${m.top - TICK_HALF - 10}px`)
      .style('transform', 'translateY(-100%)');
    const TICK_BOTTOM = 4 + 6 + 13; // tick, padding, label height
    this.xTitle.html(titleHTML(d.x)).style('right', `${m.right}px`).style('top', `${m.top + ih + TICK_BOTTOM + 10}px`);

    const line = d3.line().defined((p) => Number.isFinite(p[1])).x((p) => x(p[0])).y((p) => y(p[1]));

    // Fill between a series and zero: gains in --pos, losses in --neg.
    const fs = d.fill && d.series.find((s) => s.id === d.fill);
    const area = d3.area().x((p) => x(p[0])).y0(y(B)).y1((p) => y(p[1]));
    tr(this.clipPos).attr('x', 0).attr('y', -4).attr('width', iw).attr('height', Math.max(0, y(B) + 4));
    tr(this.clipNeg).attr('x', 0).attr('y', y(B)).attr('width', iw).attr('height', Math.max(0, ih - y(B) + 4));
    for (const p of [this.fillPos, this.fillNeg]) {
      if (fs) tr(p.style('display', null)).attr('d', area(fs.points));
      else p.style('display', 'none');
    }
    const ba = d.band && d.series.find((s) => s.id === d.band.a);
    const bb = d.band && d.series.find((s) => s.id === d.band.b);
    if (ba && bb) {
      const between = d3.area().x((p) => x(p[0])).y0((p, i) => y(bb.points[i][1])).y1((p) => y(p[1]));
      this.band.attr('fill', d.band.color || C.neg).attr('fill-opacity', d.band.opacity ?? 0.15);
      tr(this.band.style('display', null)).attr('d', between(ba.points));
    } else this.band.style('display', 'none');

    // Series.
    const paths = this.gSeries.selectAll('path.series').data(d.series.filter((s) => !s.tipOnly), (s) => s.id);
    paths.exit().remove();
    const entered = paths.enter().append('path').attr('class', 'series').attr('d', (s) => line(s.points)).attr('opacity', 0);
    const all = entered.merge(paths);
    all
      .attr('stroke', (s) => s.color)
      .attr('stroke-width', (s) => s.width || 2)
      .attr('stroke-dasharray', (s) => s.dash || null);
    tr(all).attr('d', (s) => line(s.points)).attr('opacity', (s) => this.opacityOf(s));

    // Optional direct labels at the right end of each curve, nudged apart.
    const ends = !this.o.endLabels ? [] : d.series
      .filter((s) => !s.tipOnly && s.endLabel !== false)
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
    const markers = placed.map((mk) => ({ ...mk, inside: mk.axis !== 'x' || (mk.value >= x0 && mk.value <= x1) }));
    const set = (s, o) => { for (const k in o) s.attr(k, o[k]); };
    const cls = (base) => (mk) => `${base}${mk.cls ? ` ${mk.cls}` : ''}`;
    const show = (mk) => (mk.inside ? null : 'none');
    const lines = this.gMarkers.selectAll('line').data(markers, (mk) => mk.id);
    lines.exit().remove();
    const lEnter = lines.enter().append('line');
    const freshL = new Set(lEnter.nodes());
    lEnter.merge(lines).attr('class', cls('marker')).style('display', show).each(function (mk) {
      const L = mk.axis === 'x' ? { x1: x(mk.value), x2: x(mk.value), y1: 0, y2: ih } : { x1: 0, x2: iw, y1: y(mk.value), y2: y(mk.value) };
      if (freshL.has(this)) set(d3.select(this), L);
      set(tr(d3.select(this)), L);
    });
    const texts = this.gMarkerLabels.selectAll('text').data(markers, (mk) => mk.id);
    texts.exit().remove();
    const tEnter = texts.enter().append('text');
    const freshT = new Set(tEnter.nodes());
    tEnter.merge(texts).attr('class', cls('marker-label')).style('display', show).each(function (mk) {
      const T = mk.axis === 'x'
        ? { x: x(mk.value) + (mk.anchor === 'end' ? -5 : 5), y: mk.pos === 'bottom' ? ih - 6 : 10 }
        : { x: mk.anchor === 'end' ? iw - 4 : 4, y: y(mk.value) - 6 };
      const tx = d3.select(this).text(mk.label).attr('text-anchor', mk.anchor === 'end' ? 'end' : 'start');
      if (freshT.has(this)) set(tx, T);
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
    return this.hi == null || s.id === this.hi ? 1 : 0.6;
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
    const rows = d.series.filter((s) => !s.noTip).map((s) => ({ s, v: this.valueAt(s, xv) }));
    const drawn = rows.filter((r) => !r.s.tipOnly);
    if (this.o.highlight && drawn.length > 1) {
      let best = null;
      for (const r of drawn) if (Number.isFinite(r.v) && (!best || Math.abs(this.y(r.v) - py) < Math.abs(this.y(best.v) - py))) best = r;
      this.setHi(best ? best.s.id : null);
    }
    this.gHover.style('display', null);
    this.cross.attr('x1', px).attr('x2', px);
    const hd = this.gHover.selectAll('circle').data(drawn, (r) => r.s.id);
    hd.exit().remove();
    hd.enter().append('circle').attr('r', 3.5).merge(hd)
      .attr('cx', px).attr('cy', (r) => this.y(r.v)).attr('fill', (r) => r.s.color)
      .style('display', (r) => (Number.isFinite(r.v) ? null : 'none'));

    // Readout: symbol and unit once in the header; one 3-column row per series
    // (swatch, label, value). Plain text, no KaTeX inside.
    const fmtY = d.tip.val || fmtValue;
    const order = d.tip.order ? d.tip.order.map((id) => rows.find((r) => r.s.id === id)).filter(Boolean) : rows;
    this.tip.html(
      `<div class="head">${d.tip.head(xv)}</div>` +
        order.map((r) => `<div class="row${r.s.id === this.hi ? ' hi' : ''}"><span class="sw">${swatch(r.s)}</span><span class="lab">${r.s.label}</span><span class="val">${fmtY(r.v)}</span></div>`).join(''),
    );
    // Fits its content, at most 40% of the plot; 12px right of the cursor, flipped to its
    // left in the right half of the plot, kept inside the plot; 8px below the top of the
    // plot area.
    this.tip.style('max-width', `${Math.round(0.4 * this.width)}px`).style('top', `${this.m.top + 8}px`);
    const tipW = this.tip.node().offsetWidth;
    const left = px < this.iw / 2 ? this.m.left + px + 12 : this.m.left + px - 12 - tipW;
    this.tip.style('left', `${Math.max(0, Math.min(left, this.width - tipW))}px`).classed('show', true);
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

// Vertical-marker labels in the same row (top or bottom) must not overlap: going left to
// right, a label right of its line that would run into the next label moves to the left of
// its line instead. Labels that never collide keep their anchor.
function placeLabels(markers, x) {
  const CHAR = 11 * 0.6;
  const out = markers.map((mk) => ({ ...mk }));
  for (const pos of ['top', 'bottom']) {
    const row = out.filter((mk) => mk.axis === 'x' && (mk.pos || 'top') === pos).sort((a, b) => a.value - b.value);
    const extent = (mk) => {
      const w = mk.label.length * CHAR;
      return mk.anchor === 'end' ? [x(mk.value) - 5 - w, x(mk.value) - 5] : [x(mk.value) + 5, x(mk.value) + 5 + w];
    };
    for (let i = 0; i + 1 < row.length; i++) {
      if (row[i].anchor === 'end') continue;
      if (extent(row[i])[1] + 4 <= extent(row[i + 1])[0]) continue;
      const flipped = { ...row[i], anchor: 'end' };
      if (i > 0 && extent(row[i - 1])[1] + 4 > extent(flipped)[0]) continue;
      row[i].anchor = 'end';
    }
  }
  return out;
}

// Vertical-marker labels sit in a band at the top (baseline 10px) or the bottom (baseline
// ih - 6px) of the plot area. Where a curve or a horizontal marker would cross a label,
// the y-domain is widened until it passes under (top) or over (bottom) the band.
function clearLabelBands(y, ih, x, d) {
  const TOP = 15; // the top band ends 15px below the top of the plot area
  const BOTTOM = 17; // the bottom band starts 17px above its bottom
  const CHAR = 11 * 0.6; // width of one character of an 11px JetBrains Mono label
  const [x0, x1] = x.domain();
  const levels = (d.markers || []).filter((mk) => mk.axis === 'y').map((mk) => mk.value);
  let top = -Infinity;
  let bottom = Infinity;
  for (const mk of d.markers || []) {
    if (mk.axis !== 'x' || mk.value < x0 || mk.value > x1) continue;
    const w = mk.label.length * CHAR;
    const [p0, p1] = mk.anchor === 'end' ? [x(mk.value) - 5 - w, x(mk.value) - 5] : [x(mk.value) + 5, x(mk.value) + 5 + w];
    const under = d.series.flatMap((s) => s.points.filter((q) => x(q[0]) >= p0 && x(q[0]) <= p1 && Number.isFinite(q[1])).map((q) => q[1]));
    if (mk.pos === 'bottom') bottom = Math.min(bottom, ...under, ...levels);
    else top = Math.max(top, ...under, ...levels);
  }
  // y(v) = ih (b - v) / (b - a); a few passes, since nice() moves both ends.
  for (let pass = 0; pass < 4; pass++) {
    let [a, b] = y.domain();
    const a0 = a;
    const b0 = b;
    if (Number.isFinite(top) && y(top) < TOP) b = (ih * top - TOP * a) / (ih - TOP);
    if (Number.isFinite(bottom) && y(bottom) > ih - BOTTOM) a = (ih * bottom - BOTTOM * b) / (ih - BOTTOM);
    if (a === a0 && b === b0) return;
    y.domain([a, b]).nice(ih < 200 ? 4 : 5);
  }
}

// Readout values: 4 decimals, or 3 significant digits for small values. Values below
// 1e-10 are numerically zero (deep in or out of the money) and read 0.0000.
export function fmtValue(v) {
  if (!Number.isFinite(v)) return '–';
  if (Math.abs(v) < 1e-10) return fmt(0, 4);
  if (Math.abs(v) < 1e-3) return (v < 0 ? '−' : '') + Math.abs(v).toExponential(2);
  return fmt(v, 4);
}

// A short line sample showing a series' color, width and dash pattern.
function swatch({ color, dash, width = 2 }) {
  return `<svg class="sw" width="22" height="8" aria-hidden="true"><line x1="1" y1="4" x2="21" y2="4" stroke="${color}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ''}/></svg>`;
}

// ---------------------------------------------------------------------------
// Small DOM helpers.

export function el(tag, cls, html) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html != null) n.innerHTML = html;
  return n;
}

export function chip(html, on, onClick, style) {
  const b = el('button', `chip${on ? ' on' : ''}`, (style ? swatch(style) : '') + html);
  b.type = 'button';
  b.setAttribute('aria-pressed', on);
  b.addEventListener('click', onClick);
  return b;
}

export const setOn = (b, on) => {
  b.classList.toggle('on', on);
  b.setAttribute('aria-pressed', on);
};

// ---------------------------------------------------------------------------
// Payoff and P&L plot, controls above the chart, centred on the strikes. Strikes,
// breakevens, max loss and max gain are computed from the legs and shown as markers only.
// The parameters (S0, levels, sigma, r, T, days) may be shared with other charts of the
// page: pass state, and onChange(key) runs after each edit. Returns {render, sync}; sync()
// puts the control row back in line with state after another chart changed it.

// Default parameters of the payoff plot, and its control specs.
export const payoffState = (lv, strategy) => ({ S0: 100, ...lv.defaults, sigma: 20, r: 4, T: Math.round(Math.min(...strategy.legs.map((L) => L.T)) * DAYS_PER_YEAR), days: 0 });
const payoffSpecs = (lv) => [
  { key: 'S0', label: 'S₀', title: 'spot at purchase', min: 40, max: 200, step: 0.5 },
  ...lv.specs,
  { key: 'sigma', label: 'σ', title: 'volatility', min: 5, max: 80, step: 0.5, unit: '%' },
  { key: 'r', label: 'r', title: 'risk-free rate', min: 0, max: 10, step: 0.25, unit: '%' },
  { key: 'T', label: 'T', title: 'days to expiry at purchase', min: 1, max: 730, step: 1, unit: 'd' },
  { key: 'days', label: 'days passed', title: 'days since purchase', min: 0, max: 91, step: 1, unit: 'd' },
];
// A control row on the payoff parameters (plus extra specs): days passed never exceeds T,
// levels keep their order. Returns the row and its sync().
function payoffControls(controls, lv, state, extra, changed) {
  const specs = [...payoffSpecs(lv), ...extra];
  const ctl = controlRow(controls, specs, state, (key) => {
    if (key === 'T') ctl.set('days', { max: state.T, value: Math.min(state.days, state.T) });
    keepOrder(ctl, state, lv.order, key);
    changed(key);
  });
  ctl.set('days', { max: state.T });
  const sync = () => {
    ctl.set('days', { max: state.T });
    for (const sp of specs) ctl.set(sp.key, { value: state[sp.key] });
  };
  return { ctl, sync };
}

export function payoffChart(mount, { strategy, state: shared, onChange }) {
  const fig = el('figure', 'chart');
  mount.appendChild(fig);
  const controls = el('div', 'controls');
  const chips = el('div', 'ctl-chips');
  controls.appendChild(chips);
  fig.appendChild(controls);
  const plot = new Plot(fig, { right: 62, highlight: false, endLabels: true, clearLabels: true, ariaLabel: 'Payoff and P&L chart' });

  const lv = levelControls(strategy);
  const asian = hasAsianLeg(strategy); // the expiry P&L is drawn against the average G_T
  const state = shared || payoffState(lv, strategy);
  let theo = true;
  const { sync } = payoffControls(controls, lv, state, [], (key) => {
    render();
    onChange?.(key);
  });
  const tog = chip(strategy.notional != null ? 'value today' : 'theoretical P&amp;L', true, () => {
    theo = !theo;
    setOn(tog, theo);
    render();
  }, { color: C.accent });
  tog.title = 'show the value today, before expiry';
  chips.appendChild(tog);
  // Barrier pages: the expiry curve is named in a legend chip (the payoff if the barrier was
  // never touched for a knock-out, if it was touched for a knock-in). A note with a
  // knock-in (the barrier reverse convertible) has both curves: never touched (dashed, on
  // the live side) and touched (solid).
  // Structured notes plot values in percent of the notional against the price paid (100),
  // not the P&L; markers are still the P&L's (breakeven where the value is 100).
  const knockIn = lv.barrier?.knock === 'in';
  const note = strategy.notional != null;
  const twoCurves = note && knockIn;
  let showExpiry = true;
  let showNever = true;
  const legend = (label, style, get, set) => {
    const b = chip(label, true, () => {
      set(!get());
      setOn(b, get());
      render();
    }, style);
    b.title = 'show the value at expiry';
    return b;
  };
  if (twoCurves) {
    chips.prepend(
      legend('barrier never touched', { color: C.ink, dash: '6 4' }, () => showNever, (v) => { showNever = v; }),
      legend('barrier touched', { color: C.ink }, () => showExpiry, (v) => { showExpiry = v; }),
    );
  } else if (lv.barrier) {
    chips.prepend(legend(`expiry, barrier ${knockIn ? 'touched' : 'never touched'}`, { color: C.ink }, () => showExpiry, (v) => { showExpiry = v; }));
  }

  function render(animate = true) {
    const p = { S0: state.S0, sigma: state.sigma / 100, r: state.r / 100, T: state.T / DAYS_PER_YEAR };
    const strat = lv.build(state, p.T);
    const near = severalExpiries(strat); // legs expire on different dates: plot the near expiry
    // Amount paid at inception (a note: its notional); plotted values are the P&L (value
    // minus premium), or for a note the value itself, against the base 100.
    const premium = note ? strategy.notional : strategyPrice(strat, p.S0, p.sigma, p.r, 0);
    const shift = note ? 0 : premium;
    const base = note ? premium : 0;
    const t = state.days / DAYS_PER_YEAR;
    const m = centreOf(strat);
    // The grid plus every strike inside it: the expiry P&L is drawn exactly at its kinks, so a
    // peak at a strike (a ratio spread's max gain) is neither cut off nor missed by the markers.
    // A barrier adds H and the point a relative 1e-9 on its live side, where a reverse
    // knock-out's payoff drops to 0.
    const grid = spotGrid(m, 0.5 * m);
    const bl = barrierLeg(strat);
    const levels = [...strikesOf(strat), ...(bl ? [bl.H, bl.H * (barrierDir(bl) === 'down' ? 1 + 1e-9 : 1 - 1e-9)] : [])];
    const xs = [...new Set([...grid, ...levels.filter((k) => k > grid[0] && k < grid.at(-1))])].sort((a, b) => a - b);
    // P&L at expiry; with legs expiring on different dates, at the near expiry, the later
    // legs priced at their remaining time.
    const expiry = xs.map((S) => [S, valueAtFirstExpiry(strat, S, p.sigma, p.r) - shift]);
    // Fixed y-range for given parameters, so the convergence reads clearly.
    const start = xs.map((S) => strategyPrice(strat, S, p.sigma, p.r, 0) - shift);
    // Max loss and max gain are marked when they are reached inside the plotted spot range.
    const loss = maxLoss(strat, premium, p.sigma, p.r);
    const showLoss = Number.isFinite(loss) && Math.abs(d3.min(expiry, (q) => q[1]) - (base - loss)) < 1e-9 * (1 + loss + base);
    const gain = maxGain(strat, premium, p.sigma, p.r);
    const showGain = Number.isFinite(gain) && Math.abs(d3.max(expiry, (q) => q[1]) - (base + gain)) < 1e-9 * (1 + Math.abs(gain) + base);
    const ys = [...expiry.map((q) => q[1]), ...start];
    const series = [];
    const b = lv.barrier && barrierLeg(strat);
    if (!b) series.push({ id: 'expiry', label: near ? 'near expiry' : 'expiry', color: C.ink, width: 2, points: expiry });
    else if (twoCurves) {
      const live = (S) => (barrierDir(b) === 'down' ? S >= b.H : S <= b.H);
      const never = { ...strat, legs: strat.legs.filter((L) => !(L.style === 'barrier' && L.knock === 'in')) };
      if (showNever) series.push({ id: 'never', label: 'never touched', color: C.ink, width: 2, dash: '6 4', points: xs.filter(live).map((S) => [S, valueAtFirstExpiry(never, S, p.sigma, p.r) - shift]), endLabel: false });
      if (showExpiry) series.push({ id: 'expiry', label: 'touched', color: C.ink, width: 2, points: expiry, endLabel: false });
    } else if (showExpiry) {
      // Labelled by the chip. A knock-in: dashed on the live side (paid only if the barrier
      // was touched), solid beyond H; one readout row for both.
      const live = (S) => (barrierDir(b) === 'down' ? S >= b.H : S <= b.H);
      const beyond = expiry.filter((q) => !live(q[0]) || q[0] === b.H);
      series.push({ id: 'expiry', label: 'expiry', color: C.ink, width: 2, points: knockIn ? beyond : expiry, endLabel: false, noTip: knockIn });
      if (knockIn) {
        series.push({ id: 'expiry-live', label: 'expiry', color: C.ink, width: 2, dash: '6 4', points: expiry.filter((q) => live(q[0])), endLabel: false, noTip: true });
        series.push({ id: 'expiry-tip', label: 'expiry', color: C.ink, width: 2, points: expiry, tipOnly: true });
      }
    }
    const dots = [];
    if (theo) {
      const today = xs.map((S) => [S, strategyPrice(strat, S, p.sigma, p.r, t) - shift]);
      series.push({ id: 'today', label: 'today', color: C.accent, width: 2, points: today });
      dots.push({ id: 's0', x: p.S0, y: strategyPrice(strat, p.S0, p.sigma, p.r, t) - shift, color: C.accent });
    }
    const strikes = strikesOf(strat);
    // A max-loss or max-gain label sits at the end of its line where the expiry P&L
    // touches it (the flat segment): left for calls, right for puts.
    const touchSide = (v) => (Math.abs(expiry[0][1] - v) <= 1e-9 * (1 + Math.abs(v)) ? 'start' : 'end');
    const markers = [
      // Strike labels sit left of their line; with several strikes the highest one's sits
      // right of it, so the labels spread outward and never overlap.
      ...strikes.map((k, i) => ({
        id: `K${i}`, axis: 'x', value: k, label: `${strikeLabel(i, strikes.length)} ${+k.toFixed(2)}`, pos: 'bottom',
        anchor: i > 0 && i === strikes.length - 1 ? 'start' : 'end',
      })),
      ...breakevens(strat, premium, p.sigma, p.r).map((v, i) => ({ id: `be${i}`, axis: 'x', value: v, label: `breakeven ${v.toFixed(2)}${knockIn ? ' if touched' : ''}`, pos: 'top' })),
      ...(showLoss ? [{ id: 'ml', axis: 'y', value: base - loss, label: `max loss ${fmt(-loss, 2)}`, anchor: touchSide(base - loss) }] : []),
      ...(showGain ? [{ id: 'mg', axis: 'y', value: base + gain, label: `max gain ${fmt(gain, 2)}`, anchor: touchSide(base + gain) }] : []),
      ...(lv.barrier ? [barrierMarker(lv.barrier, state.H, `barrier ${state.H}`)] : []),
    ];
    plot.render(
      {
        x: { domain: [xs[0], xs.at(-1)], tex: asian ? 'G_T' : near ? 'S_{T_1}' : 'S_T' },
        y: { domain: [d3.min(ys), d3.max(ys)], label: note ? 'value (% of notional)' : 'P&L' },
        base,
        tip: {
          head: asian
            ? (v) => `P&amp;L · G<sub>T</sub> = ${v.toFixed(2)} (expiry), S = ${v.toFixed(2)} (today)`
            : (v) => `${note ? 'value' : 'P&amp;L'} · S<sub>T${near ? '<sub>1</sub>' : ''}</sub> = ${v.toFixed(2)}`,
          val: note ? (v) => fmt(v, 2) : (v) => fmtSigned(v, 2), order: ['today', 'expiry', 'never', 'expiry-tip'],
        },
        series,
        fill: 'expiry',
        markers,
        dots,
      },
      animate,
    );
  }

  render(false);
  return { render, sync };
}

// ---------------------------------------------------------------------------
// Replication (exotic pages): the product against its replicating portfolio, from the
// page's replica JSON (assets/js/replica.js). Under the page's text: a legs table
// (Instrument · Quantity · Value today, the portfolio's total, then the product's own
// value), the payoff plot's controls with the replica's own, and a chart of both values
// over the plot's spot grid, the difference shaded; a muted caption gives the largest
// difference on the grid. replica = {label, instruments, controls?, liveSide?, note?}, or
// {alternatives: [{name, label, instruments, note?}, ...], controls?, liveSide?}: chips
// switch between the alternatives. liveSide (on the replica or an alternative) restricts the
// grid to the barrier's live side.

export function replicationChart(mount, { strategy, replica, state, onChange }) {
  const lv = levelControls(strategy);
  const alts = replica.alternatives || [replica];
  let alt = 0;
  for (const c of replica.controls || []) if (state[c.key] == null) state[c.key] = c.value;
  const show = { product: true, replica: true, difference: true };

  const legs = el('div', 'table-wrap');
  mount.appendChild(legs);
  const fig = el('figure', 'chart');
  mount.appendChild(fig);
  const controls = el('div', 'controls');
  const chips = el('div', 'ctl-chips');
  controls.appendChild(chips);
  fig.appendChild(controls);
  const STYLE = {
    product: { color: C.ink, width: 2 },
    replica: { color: C.accent, width: 2, dash: '6 4' },
    difference: { color: 'rgba(194, 54, 47, 0.3)', width: 6 },
  };
  if (alts.length > 1) {
    const altChips = alts.map((a, i) => chip(a.name, i === alt, () => {
      alt = i;
      altChips.forEach((b, j) => setOn(b, j === alt));
      render();
    }));
    chips.append(...altChips);
  }
  for (const k of Object.keys(show)) {
    const b = chip(k, true, () => {
      show[k] = !show[k];
      setOn(b, show[k]);
      render();
    }, STYLE[k]);
    chips.appendChild(b);
  }
  const extra = (replica.controls || []).map(({ key, label, title, min, max, step, unit }) => ({ key, label, title, min, max, step, unit }));
  const { sync } = payoffControls(controls, lv, state, extra, (key) => {
    render();
    onChange?.(key);
  });
  const plot = new Plot(fig, { ariaLabel: 'Replication chart' });
  const caption = el('p', 'muted small replica-caption');
  const noteLine = el('p', 'muted small replica-caption');
  mount.append(caption, noteLine);

  function render(animate = true) {
    const a = alts[alt];
    const p = { S0: state.S0, sigma: state.sigma / 100, r: state.r / 100, T: state.T / DAYS_PER_YEAR };
    const t = Math.min(state.days, state.T) / DAYS_PER_YEAR;
    const tau = p.T - t;
    const strat = lv.build(state, p.T);
    const scope = replicaScope(strat, Object.fromEntries(lv.params.map((k) => [k, state[k]])), Object.fromEntries((replica.controls || []).map((c) => [c.key, state[c.key]])), p);
    const insts = instruments(a.instruments, scope);
    const product = (S) => strategyPrice(strat, S, p.sigma, p.r, t);
    const rep = (S) => replicaValue(insts, S, tau, p.sigma, p.r);

    // Spot grid of the payoff plot (and its strikes), on the live side when asked.
    const m = centreOf(strat);
    const grid = spotGrid(m, 0.5 * m);
    let xs = [...new Set([...grid, ...strikesOf(strat).filter((k) => k > grid[0] && k < grid.at(-1))])].sort((u, v) => u - v);
    const b = barrierLeg(strat);
    if ((a.liveSide ?? replica.liveSide) && b) {
      const down = barrierDir(b) === 'down';
      xs = [...new Set([...xs.filter((S) => (down ? S > b.H : S < b.H)), b.H])].sort((u, v) => u - v);
    }
    const prod = xs.map((S) => [S, product(S)]);
    const repl = xs.map((S) => [S, rep(S)]);
    const diff = xs.map((S, i) => [S, prod[i][1] - repl[i][1]]);
    let worst = diff[0];
    for (const q of diff) if (Math.abs(q[1]) > Math.abs(worst[1])) worst = q;
    const big = Math.abs(worst[1]);
    const exact = big < 5e-5;

    // Legs table at the spot S0, valued today.
    const rows = insts.map((it) => `<tr><td>${it.desc}</td><td>${num(it.qty)}</td><td>${fmt(it.qty * it.value(p.S0, tau, p.sigma, p.r), 4)}</td></tr>`);
    legs.innerHTML =
      '<table class="c2 c3 replica-legs"><colgroup><col style="width: 60%"><col style="width: 20%"><col style="width: 20%"></colgroup>' +
      `<thead><tr><th>Instrument</th><th>Quantity</th><th>Value today</th></tr></thead><tbody>${rows.join('')}` +
      `<tr class="total"><td>${a.label || replica.label || 'replica'}, total</td><td></td><td>${fmt(rep(p.S0), 4)}</td></tr>` +
      `<tr class="total"><td>${strategy.name}</td><td></td><td>${fmt(product(p.S0), 4)}</td></tr></tbody></table>`;

    const ys = [...prod, ...repl].map((q) => q[1]);
    plot.render(
      {
        x: { domain: [xs[0], xs.at(-1)], tex: 'S' },
        y: { domain: [d3.min(ys), d3.max(ys)], label: strategy.notional != null ? 'value (% of notional)' : 'value' },
        base: strategy.notional ?? 0,
        tip: { head: (v) => `value · S = ${v.toFixed(2)}`, val: fmtValue, order: ['product', 'replica', 'difference'] },
        series: [
          ...(show.product ? [{ id: 'product', label: 'product', ...STYLE.product, points: prod }] : []),
          ...(show.replica ? [{ id: 'replica', label: 'replica', ...STYLE.replica, points: repl }] : []),
          ...(show.difference ? [{ id: 'difference', label: 'difference', ...STYLE.difference, points: diff, tipOnly: true }] : []),
        ],
        band: show.difference && !exact ? { a: 'product', b: 'replica' } : null,
        // A barrier at the edge of the grid (live side only) keeps its label inside the plot.
        markers: b ? [{ ...barrierMarker(b, b.H, `barrier ${+b.H.toFixed(2)}`), ...(b.H <= xs[0] ? { anchor: 'start' } : b.H >= xs.at(-1) ? { anchor: 'end' } : {}) }] : [],
      },
      animate,
    );
    caption.textContent = exact ? 'largest difference 0.0000' : `largest difference ${fmt(big, big < 0.005 ? 4 : 2)} at S = ${+worst[0].toFixed(0)}`;
    noteLine.textContent = a.note || replica.note || '';
    noteLine.hidden = !noteLine.textContent;
  }

  render(false);
  return { render, sync };
}

// Quantities: at most 4 decimals, trailing zeros dropped, true minus.
const num = (v) => (v < 0 ? '−' : '') + String(+Math.abs(v).toFixed(4));

// ---------------------------------------------------------------------------
// Greek tiles (strategy page): one link per Greek with its name, its definition as a
// derivative and a thumbnail of the Greek vs spot at the reference legs and parameters,
// centred on the strikes. href(greek) gives the link.

export function greekTiles(mount, greeks, { strategy, href }) {
  const m = centreOf(strategy);
  const xs = spotGrid(m, 0.4 * m, 121);
  const strat = withParams(strategy, strikesOf(strategy), TAUS[chipsOf(strategy)[0]]);
  const values = xs.map((S) => toDesk(strategyGreeks(strat, S, REF.sigma, REF.r)));
  // A Greek identically zero is drawn as a flat line on zero, not as numerical noise.
  tilesFrom(mount, greeks, xs, (g) => (isZeroGreek(strategy, g.key) ? values.map(() => 0) : values.map((v) => v[g.key])), href);
}

// Tiles from given curves: ysOf(greek) on the grid xs (desk units).
export function tilesFrom(mount, greeks, xs, ysOf, href) {
  mount.innerHTML = greeks
    .map((g) => {
      const ys = ysOf(g);
      return `<a class="gtile" href="${href(g)}">
        <span class="gtile-name">${g.name}${g.symbol ? ` <span class="sym">$${g.symbol}$</span>` : ''}</span>
        <span class="gtile-def">$\\displaystyle ${g.definition}$</span>
        ${thumbnail(xs, ys)}
      </a>`;
    })
    .join('');
  renderMath(mount);
}

// One curve, no axes or labels; a faint zero line, always (the domain includes 0). A curve
// flat on zero sits in the middle.
function thumbnail(xs, ys, w = 160, h = 90) {
  const lo = Math.min(0, d3.min(ys));
  const hi = Math.max(0, d3.max(ys));
  const x = d3.scaleLinear().domain(d3.extent(xs)).range([0, w]);
  const y = d3.scaleLinear().domain(hi === lo ? [lo - 1, lo + 1] : [lo, hi]).range([h - 4, 4]);
  const path = d3.line().x((_, i) => x(xs[i])).y((v) => y(v))(ys);
  const zero = `<line x1="0" x2="${w}" y1="${y(0)}" y2="${y(0)}" vector-effect="non-scaling-stroke"/>`;
  return `<svg class="gtile-plot" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">${zero}<path d="${path}" vector-effect="non-scaling-stroke"/></svg>`;
}

// ---------------------------------------------------------------------------
// Greek chart (Greek page): control row above a 400px chart of one Greek vs spot,
// centred on the strikes. state = {on: Set of maturity ids, K (or K1, K2, …), sigma (%),
// r (%)} is read and updated in place; onChange(state) runs after every edit (the page
// writes it to the URL).

export function greekChart(mount, greek, { strategy, state, onChange }) {
  const lv = levelControls(strategy);
  const keys = lv.keys;
  // A Greek identically zero (B1 rule, at the reference legs): the curve is the zero line.
  const zero = isZeroGreek(strategy, greek.key);
  const controls = el('div', 'controls');
  mount.appendChild(controls);
  const chips = el('div', 'ctl-chips');
  controls.appendChild(chips);
  const MATURITIES = maturitiesOf(strategy);
  for (const mt of MATURITIES) {
    const b = chip(mt.id, state.on.has(mt.id), () => {
      if (state.on.has(mt.id) && state.on.size === 1) return;
      state.on.has(mt.id) ? state.on.delete(mt.id) : state.on.add(mt.id);
      setOn(b, state.on.has(mt.id));
      update();
    }, mt);
    b.title = `time to expiry ${mt.id}`;
    chips.appendChild(b);
  }
  const ctl = controlRow(
    controls,
    [
      ...lv.specs,
      { key: 'sigma', label: 'σ', title: 'volatility', min: 5, max: 80, step: 0.5, unit: '%' },
      { key: 'r', label: 'r', title: 'risk-free rate', min: 0, max: 10, step: 0.25, unit: '%' },
    ],
    state,
    (key) => {
      keepOrder(ctl, state, lv.order, key);
      update();
    },
  );
  const plot = new Plot(mount, { height: 400, ariaLabel: `${greek.name} chart` });

  function update(animate = true) {
    const Ks = keys.map((k) => state[k]);
    const sigma = state.sigma / 100;
    const r = state.r / 100;
    const m = (Ks[0] + Ks.at(-1)) / 2;
    const xs = spotGrid(m, 0.4 * m);
    // Readout header: the Greek's name and its short unit code.
    const head = [greek.name.toLowerCase(), greek.readoutUnit].filter(Boolean).join(' ');
    plot.render(
      {
        x: { domain: [xs[0], xs.at(-1)], tex: 'S' },
        y: { ...(greek.symbol ? { tex: greek.symbol } : { label: greek.name.toLowerCase() }), ...(zero ? { domain: [-1, 1] } : {}) },
        tip: { head: (v) => `${head} · S = ${v.toFixed(2)}`, val: zero ? () => '0' : fmtValue },
        series: MATURITIES.filter((mt) => state.on.has(mt.id)).map((mt) => {
          const strat = lv.build(state, mt.tau);
          return {
            id: mt.id, label: mt.id, color: mt.color, dash: mt.dash, width: mt.width,
            points: xs.map((S) => [S, zero ? 0 : toDesk(strategyGreeks(strat, S, sigma, r))[greek.key]]),
          };
        }),
        markers: [
          ...Ks.map((k, i) => ({ id: `K${i}`, axis: 'x', value: k, label: strikeLabel(i, Ks.length), pos: 'top' })),
          ...(lv.barrier ? [barrierMarker(lv.barrier, state.H, 'H')] : []),
        ],
      },
      animate,
    );
    onChange?.(state);
  }

  update(false);
}

// ---------------------------------------------------------------------------
// Barrier sketch (How barriers work): the payoff at expiry of one knock-out leg, from the
// engine: the vanilla payoff in light grey, the live-side payoff in black, the barrier as a
// dashed line, the knocked-out side shaded in --neg at 8%. Small, no controls.

export function barrierSketch(mount, leg) {
  const plot = new Plot(mount, { height: 200, highlight: false, ariaLabel: 'Barrier payoff sketch' });
  const xs = linspace(50, 150, 401);
  const levels = [...new Set([...xs, leg.K, leg.H, leg.H * (barrierDir(leg) === 'down' ? 1 + 1e-9 : 1 - 1e-9)])].sort((a, b) => a - b);
  const vanilla = { legs: [{ ...leg, style: undefined, dir: undefined, knock: undefined, H: undefined }] };
  const live = (S) => (barrierDir(leg) === 'down' ? S > leg.H : S < leg.H);
  const out = levels.filter((S) => !live(S));
  const shade = (y) => out.map((S) => [S, y]);
  plot.render({
    x: { domain: [50, 150], tex: 'S_T' },
    y: { domain: [0, 50], label: 'payoff' },
    tip: { head: (v) => `payoff · S<sub>T</sub> = ${v.toFixed(2)}`, val: (v) => fmt(v, 2) },
    series: [
      { id: 'vanilla', label: 'vanilla', color: '#C9C9C4', width: 2, points: levels.map((S) => [S, payoffAtExpiry(vanilla, S)]) },
      { id: 'live', label: 'live side', color: C.ink, width: 2, points: levels.filter((S) => live(S) || S === leg.H).map((S) => [S, payoffAtExpiry({ legs: [leg] }, S === leg.H ? S * (barrierDir(leg) === 'down' ? 1 + 1e-9 : 1 - 1e-9) : S)]) },
      { id: 'top', label: '', color: C.neg, points: shade(1e4), tipOnly: true, noTip: true },
      { id: 'bottom', label: '', color: C.neg, points: shade(-1e4), tipOnly: true, noTip: true },
    ],
    band: { a: 'top', b: 'bottom', color: C.neg, opacity: 0.08 },
    markers: [barrierMarker(leg, leg.H, `barrier ${leg.H}`)],
  }, false);
}

// ---------------------------------------------------------------------------
// Catalogue (vanillas/index.html, exotics/index.html): one card per structure, one button
// per page, from sectionCards (legs.js). A button holds its label (Long, Short, Open or a
// named pair's) and the page's payoff sparkline; a rare card adds 'rarely traded' after its
// name; a group's note sits under its heading. Two consecutive groups of at most 2 cards
// each share one row; a group is paired once.

export function catalogueCards(mount, section) {
  const button = ({ label, side, entry }) => {
    const spark = entry.strategy ? sparkline(entry.strategy, { w: 120, h: 24 }) : '<svg class="spark" viewBox="0 0 120 24" aria-hidden="true"></svg>';
    const inner = `<span class="tag side ${side}">${label}</span>${spark}`;
    return entry.live
      ? `<a class="cat-btn" href="${entry.slug}.html" aria-label="${entry.name}" title="${entry.name}">${inner}</a>`
      : `<span class="cat-btn off" title="${entry.name}">${inner}</span>`;
  };
  const card = (c) => `<div class="vcard"><span class="name">${c.name}${c.rare ? ' <span class="tag kind">rarely traded</span>' : ''}</span>` +
    `<div class="btns">${c.buttons.map(button).join('')}</div></div>`;
  const group = (g) => `<section class="cat-group" data-group="${g.group}"><h2>${g.group}</h2>${g.note ? `<p class="cat-note">${g.note}</p>` : ''}` +
    `<div class="cat-grid">${g.cards.map(card).join('')}</div></section>`;
  const groups = sectionCards(section);
  let html = '';
  for (let i = 0; i < groups.length; i++) {
    const next = groups[i + 1];
    if (next && groups[i].cards.length <= 2 && next.cards.length <= 2) {
      html += `<div class="vcat-row">${group(groups[i])}${group(next)}</div>`;
      i++;
    } else html += group(groups[i]);
  }
  mount.innerHTML = html;
}

// ---------------------------------------------------------------------------
// Catalogue sparkline: P&L at expiry, net of the Black-Scholes premium paid at
// S = REF_SPOT (a note: its notional), on [0.5m, 1.5m] around the centre m of the strikes;
// an autocall: its redemption at maturity, net of 100, on [50, 150].

export function sparkline(strategy, { w = 64, h = 24, sigma = 0.2, r = 0.04 } = {}) {
  const auto = strategy.autocall;
  const m = auto ? 100 : centreOf(strategy);
  const premium = auto ? 100 : strategy.notional ?? strategyPrice(strategy, REF_SPOT, sigma, r, 0);
  const xs = linspace(0.5 * m, 1.5 * m, auto ? 201 : 41);
  const ys = xs.map((S) => (auto ? maturityValue(auto, S) : valueAtFirstExpiry(strategy, S, sigma, r)) - premium);
  const x = d3.scaleLinear().domain([xs[0], xs.at(-1)]).range([0, w]);
  const y = d3.scaleLinear().domain(d3.extent([...ys, 0])).range([h - 1, 1]);
  const path = d3.line().x((_, i) => x(xs[i])).y((v) => y(v))(ys);
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"><line x1="0" x2="${w}" y1="${y(0)}" y2="${y(0)}"/><path d="${path}"/></svg>`;
}
