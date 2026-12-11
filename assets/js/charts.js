// D3 chart components: payoff and P&L chart, replication chart, Greek tiles, Greek chart,
// catalogue sparkline.
// Everything here is strategy-agnostic: it works from a strategy object ({legs, stock?},
// at the reference strikes and maturity) only.
// D3 v7 is loaded as a classic script (vendor/d3/d3.min.js) before this module.

import { toDesk } from './bs.js';
import { sectionCards, strategyPrice, strategyGreeks, valueAtFirstExpiry, payoffAtExpiry, directPayoff, severalExpiries, breakevens, maxLoss, maxGain, spotGrid, withParams, strikesOf, centreOf, isZeroGreek, barrierLeg, barrierDir, hasAsianLeg, chipsOf, TAUS, REF_SPOT } from './legs.js';
import { evaluate, instruments, replicaValue, replicaSetup, productPayoff } from './replica.js';
import { maturityValue } from './mc.js';
import { controlRow, renderMath, fmt, fmtSigned, DAYS_PER_YEAR, groupId } from './ui.js';

const d3 = window.d3;
const DUR = 250;
const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
export const C = {
  ink: token('--ink') || '#111111',
  accent: token('--accent') || '#2F5BEA',
  pos: token('--pos') || '#1F8A4C',
  neg: token('--neg') || '#C2362F',
  muted: token('--muted') || '#6B6B6B',
  grey: token('--grey') || '#C9C9C4',
  dot: token('--dot') || '#9A9A95',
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

// The barrier drawing of a payoff plot (the payoff chart, the sketches of How barriers
// work), from the barrier leg L on the spot range [x0, x1]: the strike dotted, labelled at
// the top; the barrier (barrierMarker); the far side of H shaded, --neg for a knock-out and
// --pos for a knock-in, with its label at the edge of the plot.
function barrierLayer(L, [x0, x1]) {
  const down = barrierDir(L) === 'down';
  const knockIn = L.knock === 'in';
  return {
    regions: [{ from: down ? x0 : L.H, to: down ? L.H : x1, color: knockIn ? C.pos : C.neg, opacity: 0.06 }],
    markers: [
      { id: 'K0', axis: 'x', value: L.K, label: `strike ${+L.K.toFixed(2)}`, pos: 'top', anchor: 'start', cls: 'strike' },
      barrierMarker(L, L.H, `barrier ${+L.H.toFixed(2)}`),
      { id: 'region', axis: 'x', value: down ? x0 : x1, label: knockIn ? 'knocked in' : 'knocked out', pos: 'top', anchor: down ? 'start' : 'end', cls: `region${knockIn ? ' in' : ''}`, fixed: true },
    ],
  };
}
// The two expiry curves of a barrier strategy (directPayoff): solid, the spot reaches S_T by
// the most direct path; dashed grey, on the live side only, H was touched before.
const BARRIER_CAPTION = 'Solid: the spot ends at S_T without touching H before, unless S_T is beyond H. Dashed: it touched H on the way and came back.';
const TOUCHED_STYLE = { color: C.grey, width: 2, dash: '6 4' };
const barrierCurves = (strat, L, xs, shift) => {
  const live = (S) => (barrierDir(L) === 'down' ? S >= L.H : S <= L.H);
  return {
    expiry: xs.map((S) => [S, directPayoff(strat, S) - shift]),
    touched: xs.filter(live).map((S) => [S, directPayoff(strat, S, true) - shift]),
  };
};

// ---------------------------------------------------------------------------
// Plot: one responsive SVG line chart. Hovering brings the nearest series forward
// (others fade, never below 60% opacity). Optional labels at the right end of each curve. opts.height is a
// fixed height in px, or omitted for 320px. opts.clearLabels keeps the labels of vertical
// markers (top and bottom of the plot) clear of the curves and horizontal markers.
// data.band = {a, b, color?, opacity?} shades the area between two series (same x grid),
// by default in --neg at 15%; with {up, down} instead of color, in up where a is above b and
// in down where it is below;
// a series with tipOnly is not drawn, only listed in the readout; one with noTip is drawn
// but not listed; endLabel: false drops its end label. data.base (default 0) is the level
// of the reference line, of the gain and loss fills and always inside the y-domain (100,
// the price paid, on the structured notes). data.regions = [{from, to, color, opacity}] shades
// vertical bands over the whole height (the far side of a barrier), or with axis: 'y'
// horizontal bands over the whole width (to may be infinite). A marker with fixed:
// true keeps its anchor (a region's label, at the edge of the plot).
// Data figures (Isabella Lai's notes): data.y.free leaves 0 out of the y-domain (and hides the
// zero line); data.scatter = [{id, color, r?, opacity?, points: [[x, y, ...]]}] draws points
// (one path per set, fast for thousands), and with data.tip.point(p, set) the readout
// shows the point nearest the pointer instead of the values at x; data.ranges = [{id, x, lo,
// hi, color?}] draws vertical range bars with end caps.
// Dates and zoom (the Trade page): data.x.ticks and data.x.format set the x tick values
// and labels; data.ticks = [{id, x, y}] draws a short vertical mark on a curve;
// data.tip.extra(x) adds rows to the readout; data.x.snap(x) snaps the readout to a data
// point; opts.onZoom([x0, x1] | null) makes a drag
// across the plot zoom (a double click resets). data.y.log draws a log scale (no nice
// rounding); data.y.ticks and data.y.format set its tick values and labels.

export class Plot {
  constructor(mount, opts = {}) {
    this.o = { right: 16, highlight: true, endLabels: false, ...opts };
    this.box = document.createElement('div');
    this.box.className = 'plot';
    // Its height is known now: reserved before the first draw, so the page does not shift.
    this.box.style.minHeight = `${opts.height || 320}px`;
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
    this.zero = g.append('line').attr('stroke', C.grey).attr('shape-rendering', 'crispEdges');
    const fill = g.append('g').attr('clip-path', `url(#${id}c)`);
    this.gRegions = fill.append('g');
    this.fillPos = fill.append('path').attr('clip-path', `url(#${id}p)`).attr('fill', C.pos).attr('fill-opacity', 0.08);
    this.fillNeg = fill.append('path').attr('clip-path', `url(#${id}n)`).attr('fill', C.neg).attr('fill-opacity', 0.08);
    this.band = fill.append('path').attr('fill', C.neg).attr('fill-opacity', 0.15);
    this.bandDown = fill.append('path');
    this.gMarkers = g.append('g');
    // Marker labels in their own layer, above every marker line: a line never crosses a label.
    this.gMarkerLabels = g.append('g');
    this.gSeries = g.append('g').attr('clip-path', `url(#${id}c)`);
    this.gRanges = g.append('g');
    this.gScatter = g.append('g').attr('clip-path', `url(#${id}c)`);
    this.gLabels = g.append('g');
    this.gDots = g.append('g');
    this.gTicks = g.append('g');
    this.brush = g.append('rect').attr('class', 'brush').style('display', 'none');

    this.gHover = g.append('g').style('display', 'none').attr('pointer-events', 'none');
    this.cross = this.gHover.append('line').attr('class', 'crosshair');
    this.near = this.gHover.append('circle').attr('r', 4.5).attr('fill', 'none').attr('stroke-width', 1.5);
    this.overlay = g.append('rect').attr('fill', 'transparent');
    this.tip = d3.select(this.box).append('div').attr('class', 'tip');
    this.yTitle = d3.select(this.box).append('div').attr('class', 'axis-title');
    this.xTitle = d3.select(this.box).append('div').attr('class', 'axis-title');

    this.overlay
      .on('pointermove pointerdown', (e) => this.hover(e))
      .on('pointerleave', () => this.unhover());
    if (opts.onZoom) {
      this.overlay.style('cursor', 'crosshair')
        .on('pointerdown.zoom', (e) => {
          this.drag = d3.pointer(e, this.g.node())[0];
          this.overlay.node().setPointerCapture?.(e.pointerId);
        })
        .on('pointermove.zoom', (e) => {
          if (this.drag == null) return;
          const px = Math.max(0, Math.min(this.iw, d3.pointer(e, this.g.node())[0]));
          this.brush.style('display', null).attr('x', Math.min(px, this.drag)).attr('y', 0).attr('width', Math.abs(px - this.drag)).attr('height', this.height - this.m.top - this.m.bottom);
        })
        .on('pointerup.zoom', (e) => {
          const a = this.drag;
          this.drag = null;
          this.brush.style('display', 'none');
          if (a == null) return;
          const b = Math.max(0, Math.min(this.iw, d3.pointer(e, this.g.node())[0]));
          if (Math.abs(b - a) > 8) opts.onZoom([this.x.invert(Math.min(a, b)), this.x.invert(Math.max(a, b))]);
        })
        .on('dblclick.zoom', () => opts.onZoom(null));
    }
    // Redraw on the next frame: drawing inside the observer's callback resizes the box again
    // in the same frame, which Safari reports as a ResizeObserver loop error.
    new ResizeObserver(() => requestAnimationFrame(() => this.resize())).observe(this.box);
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
    let [lo, hi] = d.y.domain || d3.extent([...d.series, ...(d.scatter || [])].flatMap((s) => s.points.map((p) => p[1])).filter(Number.isFinite));
    if (!d.y.free) {
      lo = Math.min(lo ?? B, B);
      hi = Math.max(hi ?? B, B);
    }
    if (hi - lo < 1e-15) hi = lo + 1;
    const y = (this.y = d.y.log ? d3.scaleLog().domain([lo, hi]).range([ih, 0]) : d3.scaleLinear().domain([lo, hi]).nice(ih < 200 ? 4 : 5).range([ih, 0]));
    if (this.o.clearLabels) clearLabelBands(y, ih, x, { ...d, markers: placed });

    const t = this.svg.transition('u').duration(animate ? DUR : 0).ease(d3.easeCubicOut);
    const tr = (sel) => sel.transition(t);

    // Axes and horizontal gridlines. Small values switch to scientific-style ticks.
    const yTicks = ih < 200 ? 4 : 5;
    const span = Math.max(Math.abs(y.domain()[0]), Math.abs(y.domain()[1]));
    const yFormat = d.y.format || (span < 1e-3 ? d3.format('.1e') : y.tickFormat(yTicks));
    const yAxis = d3.axisLeft(y).ticks(yTicks).tickSize(-iw).tickPadding(8).tickFormat(yFormat);
    const yVals = d.y.ticks ? d.y.ticks.filter((v) => v >= y.domain()[0] && v <= y.domain()[1]) : y.ticks(yTicks);
    if (d.y.ticks) yAxis.tickValues(yVals);
    tr(this.gY).call(yAxis);
    this.gY.select('.domain').remove();
    const xAxis = d3.axisBottom(x).tickSize(4).tickPadding(6).ticks(W < 800 ? 5 : 7);
    if (d.x.ticks) xAxis.tickValues(d.x.ticks.filter((v) => v >= x.domain()[0] && v <= x.domain()[1]));
    if (d.x.format) xAxis.tickFormat(d.x.format);
    this.gX.attr('transform', `translate(0,${ih})`);
    tr(this.gX).call(xAxis);
    tr(this.zero).attr('x1', 0).attr('x2', iw).attr('y1', y(B)).attr('y2', y(B));
    this.zero.style('display', d.y.free ? 'none' : null);
    // Axis titles: symbol on y, S on x. Units live in the hover readout only.
    // y: left-aligned with the tick labels, bottom 10px above the top tick label.
    // x: right-aligned with the plot area, top 10px below the tick labels.
    // Tick labels are 11px JetBrains Mono (0.6em per character). Their text is set inside
    // a transition, so the width comes from the formatted values, not from the DOM.
    const tickW = d3.max(yVals.map(yFormat), (s) => s.length) * 11 * 0.6;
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
    const between = (pick) => d3.area().x((p) => x(p[0])).y0((p, i) => y(bb.points[i][1])).y1((p, i) => y(pick(p[1], bb.points[i][1])));
    if (ba && bb) {
      const two = d.band.up != null;
      this.band.attr('fill', two ? d.band.up : d.band.color || C.neg).attr('fill-opacity', d.band.opacity ?? 0.15);
      tr(this.band.style('display', null)).attr('d', between(two ? Math.max : (a) => a)(ba.points));
      if (two) {
        this.bandDown.attr('fill', d.band.down).attr('fill-opacity', d.band.opacity ?? 0.15);
        tr(this.bandDown.style('display', null)).attr('d', between(Math.min)(ba.points));
      } else this.bandDown.style('display', 'none');
    } else {
      this.band.style('display', 'none');
      this.bandDown.style('display', 'none');
    }

    // Regions: vertical bands, behind the fills and series.
    const regions = this.gRegions.selectAll('rect').data(d.regions || []);
    regions.exit().remove();
    const rAll = regions.enter().append('rect').merge(regions);
    const inX = (v) => (v === -Infinity ? 0 : v === Infinity ? iw : Math.max(0, Math.min(iw, x(v))));
    const inY = (v) => (v === Infinity ? 0 : v === -Infinity ? ih : Math.max(0, Math.min(ih, y(v))));
    rAll.attr('fill', (q) => q.color).attr('fill-opacity', (q) => q.opacity);
    tr(rAll)
      .attr('x', (q) => (q.axis === 'y' ? 0 : inX(q.from))).attr('width', (q) => (q.axis === 'y' ? iw : inX(q.to) - inX(q.from)))
      .attr('y', (q) => (q.axis === 'y' ? inY(q.to) : 0)).attr('height', (q) => (q.axis === 'y' ? inY(q.from) - inY(q.to) : ih));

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

    // Points: each set one path of zero-length segments with round caps (a dot per point).
    const sets = d.scatter || [];
    const sp = this.gScatter.selectAll('path').data(sets, (q) => q.id);
    sp.exit().remove();
    sp.enter().append('path').merge(sp)
      .attr('fill', 'none').attr('stroke', (q) => q.color).attr('stroke-opacity', (q) => q.opacity ?? 0.7)
      .attr('stroke-width', (q) => 2 * (q.r ?? 2)).attr('stroke-linecap', 'round')
      .attr('d', (q) => q.points.filter((p) => Number.isFinite(p[1])).map((p) => `M${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}h0`).join(''));
    const flat = sets.flatMap((q) => q.points.filter((p) => Number.isFinite(p[1])).map((p) => ({ q, p, px: x(p[0]), py: y(p[1]) })));
    this.flat = flat;
    this.delaunay = flat.length && d.tip.point ? d3.Delaunay.from(flat, (f) => f.px, (f) => f.py) : null;
    // Range bars: a vertical line from lo to hi with 8px caps.
    const rg = this.gRanges.selectAll('g').data(d.ranges || [], (q) => q.id);
    rg.exit().remove();
    const rgIn = rg.enter().append('g');
    rgIn.append('line').attr('class', 'r-bar');
    rgIn.append('line').attr('class', 'r-lo');
    rgIn.append('line').attr('class', 'r-hi');
    const rgAll = rgIn.merge(rg).attr('stroke', (q) => q.color || C.muted).attr('stroke-width', (q) => q.width || 1.25);
    rgAll.select('.r-bar').attr('x1', (q) => x(q.x)).attr('x2', (q) => x(q.x)).attr('y1', (q) => y(q.lo)).attr('y2', (q) => y(q.hi));
    rgAll.select('.r-lo').attr('x1', (q) => x(q.x) - 4).attr('x2', (q) => x(q.x) + 4).attr('y1', (q) => y(q.lo)).attr('y2', (q) => y(q.lo));
    rgAll.select('.r-hi').attr('x1', (q) => x(q.x) - 4).attr('x2', (q) => x(q.x) + 4).attr('y1', (q) => y(q.hi)).attr('y2', (q) => y(q.hi));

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
        ? { x: x(mk.value) + (mk.anchor === 'end' ? -5 : 5), y: mk.pos === 'bottom' ? ih - 6 - LABEL_LINE * mk.line : 10 + LABEL_LINE * mk.line }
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

    // Short vertical marks on a curve (the Trade page's largest moves).
    const [tx0, tx1] = x.domain();
    const marks = this.gTicks.selectAll('line').data((d.ticks || []).filter((q) => q.x >= tx0 && q.x <= tx1), (q) => q.id);
    marks.exit().remove();
    marks.enter().append('line').merge(marks).attr('class', (q) => `tickmark${q.cls ? ` ${q.cls}` : ''}`)
      .attr('x1', (q) => x(q.x)).attr('x2', (q) => x(q.x)).attr('y1', (q) => y(q.y) - 9).attr('y2', (q) => y(q.y) + 9);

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
    // Points: the readout of the point nearest the pointer (within 24px), or none.
    if (this.delaunay) {
      const f = this.flat[this.delaunay.find(px, py)];
      if (!f || Math.hypot(f.px - px, f.py - py) > 24) {
        this.gHover.style('display', 'none');
        this.tip.classed('show', false);
        return;
      }
      this.gHover.style('display', null);
      this.cross.attr('x1', -9999).attr('x2', -9999);
      this.gHover.selectAll('circle.hv').style('display', 'none');
      this.near.attr('cx', f.px).attr('cy', f.py).attr('stroke', f.q.color);
      this.tip.html(d.tip.point(f.p, f.q));
      this.tip.style('max-width', `${Math.round(0.45 * this.width)}px`).style('top', `${this.m.top + 8}px`);
      const w = this.tip.node().offsetWidth;
      const left = f.px < this.iw / 2 ? this.m.left + f.px + 14 : this.m.left + f.px - 14 - w;
      this.tip.style('left', `${Math.max(0, Math.min(left, this.width - w))}px`).classed('show', true);
      return;
    }
    this.near.attr('cx', -9999);
    let xv = this.x.invert(px);
    // Daily data: the readout snaps to the nearest day.
    if (d.x.snap) {
      xv = d.x.snap(xv);
      px = this.x(xv);
    }
    const rows = d.series.filter((s) => !s.noTip).map((s) => ({ s, v: this.valueAt(s, xv) }));
    const drawn = rows.filter((r) => !r.s.tipOnly);
    if (this.o.highlight && drawn.length > 1) {
      let best = null;
      for (const r of drawn) if (Number.isFinite(r.v) && (!best || Math.abs(this.y(r.v) - py) < Math.abs(this.y(best.v) - py))) best = r;
      this.setHi(best ? best.s.id : null);
    }
    this.gHover.style('display', null);
    this.cross.attr('x1', px).attr('x2', px);
    const hd = this.gHover.selectAll('circle.hv').data(drawn, (r) => r.s.id);
    hd.exit().remove();
    hd.enter().append('circle').attr('class', 'hv').attr('r', 3.5).merge(hd)
      .attr('cx', px).attr('cy', (r) => this.y(r.v)).attr('fill', (r) => r.s.color)
      .style('display', (r) => (Number.isFinite(r.v) ? null : 'none'));

    // Readout: symbol and unit once in the header; one 3-column row per series
    // (swatch, label, value). Plain text, no KaTeX inside.
    const fmtY = d.tip.val || fmtValue;
    const order = d.tip.order ? d.tip.order.map((id) => rows.find((r) => r.s.id === id)).filter(Boolean) : rows;
    this.tip.html(
      `<div class="head">${d.tip.head(xv)}</div>` +
        order.map((r) => `<div class="row${r.s.id === this.hi ? ' hi' : ''}"><span class="sw">${swatch(r.s)}</span><span class="lab">${r.s.label}</span><span class="val">${fmtY(r.v)}</span></div>`).join('') +
        (d.tip.extra ? d.tip.extra(xv) : ''),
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
// its line instead. Labels that never collide keep their anchor. A label that still overlaps
// one before it moves one line in (down at the top, up at the bottom), as far as needed.
const LABEL_LINE = 13;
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
      if (row[i].anchor === 'end' || row[i].fixed) continue;
      if (extent(row[i])[1] + 4 <= extent(row[i + 1])[0]) continue;
      const flipped = { ...row[i], anchor: 'end' };
      if (i > 0 && extent(row[i - 1])[1] + 4 > extent(flipped)[0]) continue;
      row[i].anchor = 'end';
    }
    const done = [];
    for (const mk of row) {
      mk.line = 0;
      while (done.some((o) => o.line === mk.line && extent(o)[0] < extent(mk)[1] + 4 && extent(mk)[0] < extent(o)[1] + 4)) mk.line++;
      done.push(mk);
    }
  }
  return out;
}

// Vertical-marker labels sit in a band at the top (baseline 10px) or the bottom (baseline
// ih - 6px) of the plot area, one LABEL_LINE further in per line. Where a curve or a
// horizontal marker would cross a label, the y-domain is widened until it passes under
// (top) or over (bottom) the label's band.
function clearLabelBands(y, ih, x, d) {
  const TOP = 15; // the top band ends 15px below the top of the plot area
  const BOTTOM = 17; // the bottom band starts 17px above its bottom
  const CHAR = 11 * 0.6; // width of one character of an 11px JetBrains Mono label
  const [x0, x1] = x.domain();
  const levels = (d.markers || []).filter((mk) => mk.axis === 'y').map((mk) => mk.value);
  // One constraint per label: the highest (lowest) value under it, and its band in px.
  const bands = [];
  for (const mk of d.markers || []) {
    if (mk.axis !== 'x' || mk.value < x0 || mk.value > x1) continue;
    const w = mk.label.length * CHAR;
    const [p0, p1] = mk.anchor === 'end' ? [x(mk.value) - 5 - w, x(mk.value) - 5] : [x(mk.value) + 5, x(mk.value) + 5 + w];
    const vals = [...d.series.flatMap((s) => s.points.filter((q) => x(q[0]) >= p0 && x(q[0]) <= p1 && Number.isFinite(q[1])).map((q) => q[1])), ...levels];
    if (!vals.length) continue;
    const px = (mk.pos === 'bottom' ? BOTTOM : TOP) + LABEL_LINE * (mk.line || 0);
    bands.push(mk.pos === 'bottom' ? { bottom: Math.min(...vals), px } : { top: Math.max(...vals), px });
  }
  // y(v) = ih (b - v) / (b - a); a few passes, since nice() moves both ends.
  for (let pass = 0; pass < 4; pass++) {
    const [a0, b0] = y.domain();
    let [a, b] = [a0, b0];
    for (const k of bands) {
      if (k.top != null && y(k.top) < k.px) b = Math.max(b, (ih * k.top - k.px * a0) / (ih - k.px));
      if (k.bottom != null && y(k.bottom) > ih - k.px) a = Math.min(a, (ih * k.bottom - k.px * b0) / (ih - k.px));
    }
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
// The parameters (S0, levels, sigma, r, T, days) live in state, which the page may read
// too (its live values); onChange(key) runs after each edit.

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
  // One control row: days passed never exceeds T, levels keep their order.
  const ctl = controlRow(controls, payoffSpecs(lv), state, (key) => {
    if (key === 'T') ctl.set('days', { max: state.T, value: Math.min(state.days, state.T) });
    keepOrder(ctl, state, lv.order, key);
    render();
    onChange?.(key);
  });
  ctl.set('days', { max: state.T });
  const tog = chip(strategy.notional != null ? 'value today' : 'theoretical P&amp;L', true, () => {
    theo = !theo;
    setOn(tog, theo);
    render();
  }, { color: C.accent });
  tog.title = 'show the value today, before expiry';
  chips.appendChild(tog);
  // Barrier pages (from the barrier leg, barrierLayer and barrierCurves): two expiry curves
  // named by legend chips, the strike dotted, the far side of H shaded, a caption under the
  // chart.
  // Structured notes plot values in percent of the notional against the price paid (100),
  // not the P&L; markers are still the P&L's (breakeven where the value is 100).
  const knockIn = lv.barrier?.knock === 'in';
  const note = strategy.notional != null;
  let showExpiry = true;
  let showTouched = true;
  const legend = (label, style, get, set) => {
    const b = chip(label, true, () => {
      set(!get());
      setOn(b, get());
      render();
    }, style);
    b.title = 'show the value at expiry';
    return b;
  };
  if (lv.barrier) {
    chips.prepend(
      legend('expiry', { color: C.ink }, () => showExpiry, (v) => { showExpiry = v; }),
      legend('expiry, if H was touched before', TOUCHED_STYLE, () => showTouched, (v) => { showTouched = v; }),
    );
    fig.appendChild(el('p', 'muted small plot-caption', BARRIER_CAPTION));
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
    // legs priced at their remaining time; with a barrier, by the most direct path.
    const b = barrierLeg(strat);
    const curves = b ? barrierCurves(strat, b, xs, shift) : null;
    const expiry = b ? curves.expiry : xs.map((S) => [S, valueAtFirstExpiry(strat, S, p.sigma, p.r) - shift]);
    // Fixed y-range for given parameters, so the convergence reads clearly.
    const start = xs.map((S) => strategyPrice(strat, S, p.sigma, p.r, 0) - shift);
    // Max loss and max gain are marked when they are reached inside the plotted spot range.
    const loss = maxLoss(strat, premium, p.sigma, p.r);
    const showLoss = Number.isFinite(loss) && Math.abs(d3.min(expiry, (q) => q[1]) - (base - loss)) < 1e-9 * (1 + loss + base);
    const gain = maxGain(strat, premium, p.sigma, p.r);
    const showGain = Number.isFinite(gain) && Math.abs(d3.max(expiry, (q) => q[1]) - (base + gain)) < 1e-9 * (1 + Math.abs(gain) + base);
    const ys = [...expiry.map((q) => q[1]), ...start];
    const series = [];
    if (!b) series.push({ id: 'expiry', label: near ? 'near expiry' : 'expiry', color: C.ink, width: 2, points: expiry });
    else {
      if (showTouched) series.push({ id: 'touched', label: 'touched before', ...TOUCHED_STYLE, points: curves.touched, endLabel: false });
      if (showExpiry) series.push({ id: 'expiry', label: 'expiry', color: C.ink, width: 2, points: expiry, endLabel: false });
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
    const layer = b ? barrierLayer(b, [xs[0], xs.at(-1)]) : null;
    const markers = [
      // Strike labels sit left of their line; with several strikes the highest one's sits
      // right of it, so the labels spread outward and never overlap. A barrier strategy's
      // strike and barrier come from barrierLayer.
      ...(b ? [] : strikes).map((k, i) => ({
        id: `K${i}`, axis: 'x', value: k, label: `${strikeLabel(i, strikes.length)} ${+k.toFixed(2)}`, pos: 'bottom',
        anchor: i > 0 && i === strikes.length - 1 ? 'start' : 'end',
      })),
      ...breakevens(strat, premium, p.sigma, p.r).map((v, i) => ({ id: `be${i}`, axis: 'x', value: v, label: `breakeven ${v.toFixed(2)}${knockIn ? ' if touched' : ''}`, pos: 'top' })),
      ...(showLoss ? [{ id: 'ml', axis: 'y', value: base - loss, label: `max loss ${fmt(-loss, 2)}`, anchor: touchSide(base - loss) }] : []),
      ...(showGain ? [{ id: 'mg', axis: 'y', value: base + gain, label: `max gain ${fmt(gain, 2)}`, anchor: touchSide(base + gain) }] : []),
      ...(layer ? layer.markers : []),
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
          val: note ? (v) => fmt(v, 2) : (v) => fmtSigned(v, 2), order: ['today', 'expiry', 'touched'],
        },
        series,
        fill: 'expiry',
        regions: layer ? layer.regions : [],
        markers,
        dots,
      },
      animate,
    );
  }

  render(false);
}

// ---------------------------------------------------------------------------
// Replication (exotic pages): the product and its replica on top of each other, on a fixed
// market (S0, sigma, r from the page's replica JSON, the product's own maturity): no market
// sliders, those belong to the Plot of section 01. Schema in docs/strategy-template.md.
// A caption line above the chart gives the market and the product's terms. The product is
// drawn in --ink, the replica in --accent, the replica's labelled instruments (components)
// in --grey; the gap between replica and product is green where the replica pays or is
// worth more, red where less. Payoff view: at expiry against S_T; value view: today against
// S. On a barrier product both are drawn on the live side of the barrier. Optional: a
// Payoff | Value switch (when both views are listed), the replica's own sliders (kept in
// increasing order, one step apart) with a readout line, and presets that set sliders or
// the market. Today's values at S0 are shown under the controls when there is a value view.
const REPLICA_STYLE = {
  product: { color: C.ink, width: 2 },
  replica: { color: C.accent, width: 2 },
  component: { color: C.grey, width: 1.5 },
};
const pctOf = (v) => `${+(100 * v).toFixed(2)}%`;
const numOf = (v) => (v < 0 ? '−' : '') + String(+Math.abs(v).toFixed(2));
const maturityText = (T) => {
  const m = Math.round(12 * T);
  return m % 12 === 0 ? `${m / 12} year${m === 12 ? '' : 's'}` : `${m} month${m === 1 ? '' : 's'}`;
};

export function replicationChart(mount, { strategy, replica }) {
  const b = barrierLeg(strategy);
  const { T, mkt, own, levels, scope, apply, isOn } = replicaSetup(replica, strategy);
  const views = replica.views || ['value'];
  let view = views[0];
  const specs = replica.controls || [];
  const presets = replica.presets || [];

  const fig = el('figure', 'chart');
  mount.appendChild(fig);
  const caption = el('p', 'muted small replica-caption');
  const controls = el('div', 'controls');
  const chips = el('div', 'ctl-chips');
  controls.appendChild(chips);
  const readout = el('p', 'small replica-readout');
  fig.append(caption, controls, readout);
  const plot = new Plot(fig, { clearLabels: true, ariaLabel: 'Replication chart' });

  // Chips: the view switch, the presets, then the legend (product, replica, components).
  const group = (c) => c.classList.add('group');
  const viewChips = views.length > 1 ? views.map((v) => chip(v[0].toUpperCase() + v.slice(1), v === view, () => {
    view = v;
    render();
  })) : [];
  const presetChips = presets.map((p) => chip(p.label, false, () => {
    apply(p);
    for (const c of specs) ctl.set(c.key, { value: own[c.key] });
    render();
  }));
  const productLabel = replica.product?.label || strategy.name;
  const legend = [
    { id: 'product', label: productLabel, ...REPLICA_STYLE.product },
    { id: 'replica', label: replica.replica.label, ...REPLICA_STYLE.replica },
    ...replica.replica.instruments.filter((it) => it.label).map((it, i) => ({ id: `c${i}`, label: it.label, ...REPLICA_STYLE.component })),
  ];
  const shown = Object.fromEntries(legend.map((s) => [s.id, true]));
  const legendChips = legend.map((s) => chip(s.label, true, () => {
    shown[s.id] = !shown[s.id];
    render();
  }, s));
  if (viewChips.length && presetChips.length) group(presetChips[0]);
  if (viewChips.length + presetChips.length) group(legendChips[0]);
  chips.append(...viewChips, ...presetChips, ...legendChips);

  // The replica's own sliders, kept in increasing order at least one step apart.
  const ctl = specs.length ? controlRow(controls, specs, own, (key) => {
    const i = specs.findIndex((c) => c.key === key);
    const gap = specs[i].step;
    own[key] = Math.min(specs[i].max - gap * (specs.length - 1 - i), Math.max(specs[i].min + gap * i, own[key]));
    for (let j = i + 1; j < specs.length; j++) own[specs[j].key] = Math.max(own[specs[j].key], own[specs[j - 1].key] + gap);
    for (let j = i - 1; j >= 0; j--) own[specs[j].key] = Math.min(own[specs[j].key], own[specs[j + 1].key] - gap);
    for (const c of specs) ctl.set(c.key, { value: own[c.key] });
    render();
  }) : null;

  function render(animate = true) {
    viewChips.forEach((c, i) => setOn(c, views[i] === view));
    presetChips.forEach((c, i) => setOn(c, isOn(presets[i])));
    legendChips.forEach((c, i) => setOn(c, shown[legend[i].id]));
    const s = scope();
    const insts = instruments(replica.replica.instruments, s);
    const pay = view === 'payoff';
    const tau = pay ? 0 : T;
    const product = pay ? (S) => productPayoff(replica, strategy, s, S) : (S) => strategyPrice(strategy, S, mkt.sigma, mkt.r, 0);
    const rep = (S) => replicaValue(insts, S, tau, mkt.sigma, mkt.r);

    // Grid: the payoff plot's (or replica.x), with every level and the points just beside
    // it, where a digital jumps; on a barrier product, the live side and the barrier.
    const m = replica.x ? (replica.x[0] + replica.x[1]) / 2 : centreOf(strategy);
    const grid = replica.x ? linspace(replica.x[0], replica.x[1], 361) : spotGrid(m, 0.5 * m);
    const marks = [...strikesOf(strategy), ...(b ? [b.H] : []), ...replica.replica.instruments.filter((it) => it.K != null).map((it) => evaluate(it.K, s))];
    let xs = [...new Set([...grid, ...marks.flatMap((k) => [k * (1 - 1e-9), k, k * (1 + 1e-9)]).filter((k) => k > grid[0] && k < grid.at(-1))])].sort((u, v) => u - v);
    if (b) xs = xs.filter((S) => (barrierDir(b) === 'down' ? S >= b.H : S <= b.H));
    const prod = xs.map((S) => [S, product(S)]);
    const repl = xs.map((S) => [S, rep(S)]);
    const parts = insts.map((it, i) => ({ it, i })).filter(({ it }) => it.label).map(({ it }, j) => ({
      ...legend[2 + j], points: xs.map((S) => [S, Math.abs(it.qty) * it.value(S, tau, mkt.sigma, mkt.r)]),
    }));
    const series = [
      ...parts.filter((p) => shown[p.id]),
      ...(shown.product ? [{ ...legend[0], points: prod }] : []),
      ...(shown.replica ? [{ ...legend[1], points: repl }] : []),
      { id: 'difference', label: 'difference', color: 'transparent', points: xs.map((S, i) => [S, repl[i][1] - prod[i][1]]), tipOnly: true },
    ];
    const ys = series.filter((x) => !x.tipOnly).flatMap((x) => x.points.map((q) => q[1]));

    caption.textContent = replica.caption || `${replica.title} fixed: ${[
      ...Object.entries(levels).map(([k, v]) => `${k.replace(/\d/, (d) => SUBS[d])} = ${numOf(v)}`),
      ...(s.Q != null ? [`pays Q = ${numOf(s.Q)}`] : []),
      ...(s.c != null ? [`coupon c = ${numOf(s.c)}`] : []),
    ].join(', ')}, ${maturityText(T)}, σ = ${pctOf(mkt.sigma)}, r = ${pctOf(mkt.r)}.`;
    const lines = [];
    if (replica.readout) lines.push(replica.readout.replace(/\{([^}]+)\}/g, (_, e) => numOf(evaluate(e, s))));
    if (views.includes('value')) {
      const v = strategyPrice(strategy, mkt.S0, mkt.sigma, mkt.r, 0);
      const w = replicaValue(insts, mkt.S0, T, mkt.sigma, mkt.r);
      const d = Math.abs(w - v) < 5e-5 ? 0 : w - v;
      lines.push(`Today at S = ${numOf(mkt.S0)}: ${productLabel} ${fmt(v, 4)}, ${replica.replica.label} ${fmt(w, 4)}, difference <span class="${d > 0 ? 'up' : d < 0 ? 'down' : ''}">${fmtSigned(d, 4)}</span>`);
    }
    readout.innerHTML = lines.join('<br>');
    readout.hidden = !lines.length;

    plot.render(
      {
        x: { domain: [xs[0], xs.at(-1)], tex: pay ? 'S_T' : 'S' },
        y: { domain: [d3.min(ys), d3.max(ys)], label: pay ? 'payoff' : 'value' },
        base: strategy.notional ?? 0,
        tip: { head: (v) => (pay ? `payoff · S<sub>T</sub> = ${v.toFixed(2)}` : `value · S = ${v.toFixed(2)}`), val: fmtValue, order: ['product', 'replica', ...parts.map((p) => p.id), 'difference'] },
        series,
        band: shown.product && shown.replica ? { a: 'replica', b: 'product', up: C.pos, down: C.neg, opacity: 0.28 } : null,
        markers: [
          ...strikesOf(strategy).map((k, i, all) => ({ id: `K${i}`, axis: 'x', value: k, label: `${strikeLabel(i, all.length)} ${+k.toFixed(2)}`, pos: 'bottom', anchor: 'end' })),
          // A barrier at the edge of the grid (live side only) keeps its label inside the plot.
          ...(b ? [{ ...barrierMarker(b, b.H, `barrier ${+b.H.toFixed(2)}`), ...(b.H <= xs[0] ? { anchor: 'start' } : b.H >= xs.at(-1) ? { anchor: 'end' } : {}) }] : []),
        ],
      },
      animate,
    );
  }

  render(false);
}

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

// A small payoff plot of one barrier leg (How barriers work): the payoff at expiry, with the
// barrier drawing of the payoff chart (barrierLayer, barrierCurves).
export function barrierSketch(mount, leg) {
  const plot = new Plot(mount, { height: 200, highlight: false, clearLabels: true, ariaLabel: 'Barrier payoff sketch' });
  const xs = [...new Set([...linspace(50, 150, 401), leg.K, leg.H, leg.H * (barrierDir(leg) === 'down' ? 1 + 1e-9 : 1 - 1e-9)])].sort((a, b) => a - b);
  const { expiry, touched } = barrierCurves({ legs: [leg] }, leg, xs, 0);
  const layer = barrierLayer(leg, [50, 150]);
  plot.render({
    x: { domain: [50, 150], tex: 'S_T' },
    y: { domain: [0, 50], label: 'payoff' },
    tip: { head: (v) => `payoff · S<sub>T</sub> = ${v.toFixed(2)}`, val: (v) => fmt(v, 2), order: ['expiry', 'touched'] },
    series: [
      { id: 'touched', label: 'touched before', ...TOUCHED_STYLE, points: touched },
      { id: 'expiry', label: 'expiry', color: C.ink, width: 2, points: expiry },
    ],
    regions: layer.regions,
    markers: layer.markers,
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
  const group = (g) => `<section class="cat-group" id="${groupId(g.group)}" data-group="${g.group}"><h2>${g.group}</h2>${g.note ? `<p class="cat-note">${g.note}</p>` : ''}` +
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
  // The families are built here, after the browser looked for the URL's anchor: scroll to it now.
  if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
}

// ---------------------------------------------------------------------------
// Catalogue sparkline: P&L at expiry, net of the Black-Scholes premium paid at
// S = REF_SPOT (a note: its notional), on [0.5m, 1.5m] around the centre m of the strikes;
// an autocall: its redemption at maturity, net of 100, on [50, 150].

export function sparkline(strategy, { w = 64, h = 24, sigma = 0.2, r = 0.04 } = {}) {
  const auto = strategy.autocall;
  const m = auto ? 100 : centreOf(strategy);
  const premium = auto ? 100 : strategy.notional ?? strategyPrice(strategy, REF_SPOT, sigma, r, 0);
  // A barrier product: the solid expiry curve of its payoff plot (directPayoff), with the
  // barrier and the point beside it on the grid, so the jump at H is drawn.
  const b = !auto && barrierLeg(strategy);
  const grid = linspace(0.5 * m, 1.5 * m, auto ? 201 : 41);
  const xs = b ? [...new Set([...grid, b.H, b.H * (barrierDir(b) === 'down' ? 1 + 1e-9 : 1 - 1e-9)])].sort((u, v) => u - v) : grid;
  const ys = xs.map((S) => (auto ? maturityValue(auto, S) : b ? directPayoff(strategy, S) : valueAtFirstExpiry(strategy, S, sigma, r)) - premium);
  const x = d3.scaleLinear().domain([xs[0], xs.at(-1)]).range([0, w]);
  const y = d3.scaleLinear().domain(d3.extent([...ys, 0])).range([h - 1, 1]);
  const path = d3.line().x((_, i) => x(xs[i])).y((v) => y(v))(ys);
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"><line x1="0" x2="${w}" y1="${y(0)}" y2="${y(0)}"/><path d="${path}"/></svg>`;
}
