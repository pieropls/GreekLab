// Build a volatility surface from scratch (volatility/surface.html): the page. Loads a day's
// quotes, runs the pipeline of vol.js in a worker (vol-worker.js) from the first stage a
// change affects, and redraws the steps from that stage on. The 3D view is vol-surface3d.js.
// Charts: VChart, the site's chart frame (the Plot class of charts.js: margins, gridlines,
// axis titles, hover readout) with the marks this page needs (bid-ask bars, dots, rings,
// areas, lines), keyed so that a change of day morphs them over 600 ms.

import { injectHeader, renderMath, toc, controlRow } from './ui.js';
import * as V from './vol.js';
import { Surface3D } from './vol-surface3d.js';

const d3 = window.d3;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const GEN = new URL('../../_gen/vol/', import.meta.url);
// Colours from the design tokens (greeklab.css, and vol.css for --call, --put, --removed)
const css = (name) => getComputedStyle($('.vol')).getPropertyValue(name).trim();
const COL = Object.fromEntries(['call', 'put', 'removed', 'ink', 'muted', 'line', 'neg', 'pos', 'accent'].map((k) => [k, css(`--${k}`)]));
const DAY_MS = 600, CHANGE_MS = 300;

// ---------------------------------------------------------------------------
// Formats

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = (iso) => `${+iso.slice(8, 10)} ${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
const minus = (s) => s.replace(/^-/, '−');
const int = (n) => minus(Math.round(n).toLocaleString('en-US'));
const num = (x, dp = 2) => (Number.isFinite(x) ? minus(x.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })) : 'n/a');
const pct = (x, dp = 1) => (Number.isFinite(x) ? minus(`${(100 * x).toFixed(dp)}%`) : 'n/a');
const volPts = (x, dp = 2) => (Number.isFinite(x) ? minus((100 * x).toFixed(dp)) : 'n/a');
const param = (v) => (Math.abs(v) < 5e-5 ? '0.0000' : minus(v.toFixed(4)));
const sg = (x, dp = 3) => minus(x.toFixed(dp));
const daysOf = (tau) => tau * 365;
const plural = (n, one, many) => `${int(n)} ${n === 1 ? one : many}`;
const fmtDays = (tau) => {
  const d = daysOf(tau);
  if (d < 1) return `${Math.round(d * 24 * 60)} minutes`;
  if (d < 2) return `${(d * 24).toFixed(1)} hours`;
  return `${Math.round(d)} days`;
};
// AM: an SPX monthly; PM is said only where an AM expiry shares the date (third Fridays)
const expiryLabel = (x) => `${fmtDate(x.date)} · ${fmtDays(x.tau)}${x.root === 'SPX' ? ' · AM' : S.Q && S.Q.expiries.some((y) => y.date === x.date && y.root === 'SPX') ? ' · PM' : ''}`;

// ---------------------------------------------------------------------------
// VChart: one responsive SVG chart in the site's frame.
// spec = { x: {domain, title, format, ticks}, y: {domain, title, format}, layers, markers, tip }
// layers: {kind: 'line'|'bars'|'dots'|'rings'|'area', id, ...}; line {points, color, width,
// dash, opacity, group}; bars {items: [{key, x, y0, y1, color}], width}; dots / rings
// {items: [{key, x, y, r, color}]}; area {points, base, color, opacity}. Items and points
// may carry `tip` (readout HTML); hovering picks the nearest one. A line layer with group set
// fades the other lines of the chart while hovered.

let uid = 0;
class VChart {
  constructor(mount, o = {}) {
    this.o = { height: 320, left: 64, ...o };
    this.box = document.createElement('div');
    this.box.className = 'plot';
    mount.appendChild(this.box);
    const id = `vc${++uid}`;
    this.svg = d3.select(this.box).append('svg').attr('role', 'img');
    if (o.aria) this.svg.attr('aria-label', o.aria);
    this.clip = this.svg.append('defs').append('clipPath').attr('id', id).append('rect');
    this.g = this.svg.append('g');
    this.gY = this.g.append('g').attr('class', 'axis grid');
    this.gX = this.g.append('g').attr('class', 'axis');
    this.zero = this.g.append('line').attr('stroke', COL.removed).attr('shape-rendering', 'crispEdges');
    this.gL = this.g.append('g').attr('clip-path', `url(#${id})`);
    this.gM = this.g.append('g');
    this.gML = this.g.append('g');
    this.gH = this.g.append('g').attr('pointer-events', 'none');
    this.ring = this.gH.append('circle').attr('r', 5).attr('fill', 'none').attr('stroke', COL.ink).attr('stroke-width', 1.5).style('display', 'none');
    this.overlay = this.g.append('rect').attr('fill', 'transparent');
    this.tip = d3.select(this.box).append('div').attr('class', 'tip');
    this.yTitle = d3.select(this.box).append('div').attr('class', 'axis-title');
    this.xTitle = d3.select(this.box).append('div').attr('class', 'axis-title');
    this.overlay.on('pointermove pointerdown', (e) => this.hover(d3.pointer(e, this.g.node()))).on('pointerleave', () => this.unhover());
    this.width = 0;
    new ResizeObserver(() => requestAnimationFrame(() => this.resize())).observe(this.box); // next frame: no loop error in Safari
  }

  resize() {
    const w = Math.round(this.box.clientWidth);
    if (!w || w === this.width) return;
    this.width = w;
    if (this.spec) this.draw(0);
  }

  render(spec, dur = CHANGE_MS) {
    this.spec = spec;
    this.box.hidden = false;
    if (this.note) this.note.hidden = true;
    if (this.width) this.draw(this.drawn ? dur : 0);
  }

  // Nothing to draw: a plain sentence in the chart's place, at its height (no layout shift).
  message(text) {
    if (!this.note) {
      this.note = document.createElement('p');
      this.note.className = 'plain chart-note';
      this.box.after(this.note);
    }
    this.note.style.minHeight = `${this.o.height}px`;
    this.note.textContent = text;
    this.note.hidden = false;
    this.box.hidden = true;
  }

  draw(dur) {
    this.drawn = true;
    this.dur = dur;
    const s = this.spec, W = this.width, H = this.o.height;
    const m = { top: 40, right: 16, bottom: 56, left: this.o.left };
    const iw = W - m.left - m.right, ih = H - m.top - m.bottom;
    Object.assign(this, { m, iw, ih });
    this.svg.attr('viewBox', `0 0 ${W} ${H}`).attr('width', W).attr('height', H);
    this.g.attr('transform', `translate(${m.left},${m.top})`);
    this.clip.attr('x', -4).attr('y', -6).attr('width', iw + 8).attr('height', ih + 12);
    this.overlay.attr('width', iw).attr('height', ih);
    const x = (this.x = (s.x.log ? d3.scaleLog() : d3.scaleLinear()).domain(s.x.domain).range([0, iw]));
    const y = (this.y = (s.y.log ? d3.scaleLog() : d3.scaleLinear()).domain(s.y.domain).range([ih, 0]));
    if (!s.y.exact && !s.y.log) y.nice(ih < 200 ? 4 : 5);
    this.Y = s.y.log ? (v) => y(Math.max(v, s.y.domain[0])) : y;
    const t = this.svg.transition().duration(dur).ease(d3.easeCubicOut);
    const tr = (sel) => (dur ? sel.transition(t) : sel);
    const yTicks = ih < 200 ? 4 : 5;
    const yFormat = s.y.format || y.tickFormat(yTicks);
    const yAxis = d3.axisLeft(y).ticks(yTicks).tickSize(-iw).tickPadding(8).tickFormat(yFormat);
    const yVals = s.y.ticks ? s.y.ticks.filter((v) => v >= y.domain()[0] && v <= y.domain()[1]) : y.ticks(yTicks);
    if (s.y.ticks) yAxis.tickValues(yVals);
    tr(this.gY).call(yAxis);
    this.gY.select('.domain').remove();
    const xAxis = d3.axisBottom(x).tickSize(4).tickPadding(6).ticks(s.x.count || (W < 700 ? 5 : 8));
    if (s.x.ticks) xAxis.tickValues(s.x.ticks.filter((v) => v >= x.domain()[0] && v <= x.domain()[1]));
    if (s.x.format) xAxis.tickFormat(s.x.format);
    this.gX.attr('transform', `translate(0,${ih})`);
    tr(this.gX).call(xAxis);
    const [y0, y1] = y.domain();
    const showZero = !s.y.log && s.zero !== false && y0 < 0 && y1 > 0;
    this.zero.style('display', showZero ? null : 'none');
    const yz = s.y.log ? ih : y(0);
    // An empty chart has no y domain: its hidden zero line keeps its last position.
    if (Number.isFinite(yz)) tr(this.zero).attr('x1', 0).attr('x2', iw).attr('y1', yz).attr('y2', yz);
    const tickW = d3.max(yVals.map(yFormat), (v) => String(v).length) * 11 * 0.6;
    this.yTitle.text(s.y.title || '').style('left', `${Math.max(0, m.left - 8 - tickW)}px`).style('top', `${m.top - 17}px`).style('transform', 'translateY(-100%)');
    this.xTitle.text(s.x.title || '').style('right', `${m.right}px`).style('top', `${m.top + ih + 33}px`);

    // Layers
    this.hits = [];
    const layers = this.gL.selectAll('g.layer').data(s.layers, (l) => l.id);
    this.fadeOut(layers.exit(), dur);
    const all = layers.enter().append('g').attr('class', 'layer').merge(layers);
    all.order();
    const self = this;
    all.each(function (l) { self.layer(d3.select(this), l, tr, x, self.Y); });

    // Markers: vertical (x) or horizontal (y) reference lines with a label.
    const mk = (s.markers || []).filter((q) => (q.axis === 'y' ? q.value >= y0 && q.value <= y1 : q.value >= x.domain()[0] && q.value <= x.domain()[1]));
    const lines = this.gM.selectAll('line').data(mk, (q) => q.id);
    lines.exit().remove();
    const le = lines.enter().append('line').attr('class', (q) => `marker ${q.cls || ''}`);
    const pos = (q) => (q.axis === 'y' ? { x1: 0, x2: iw, y1: y(q.value), y2: y(q.value) } : { x1: x(q.value), x2: x(q.value), y1: 0, y2: ih });
    le.each(function (q) { const p = pos(q); for (const k in p) d3.select(this).attr(k, p[k]); });
    tr(le.merge(lines).attr('class', (q) => `marker ${q.cls || ''}`).style('stroke', (q) => q.color || null)).attr('x1', (q) => pos(q).x1).attr('x2', (q) => pos(q).x2).attr('y1', (q) => pos(q).y1).attr('y2', (q) => pos(q).y2);
    const labs = this.gML.selectAll('text').data(mk, (q) => q.id);
    labs.exit().remove();
    const lpos = (q) => (q.axis === 'y' ? { x: q.anchor === 'start' ? 4 : iw - 4, y: y(q.value) + (q.below ? 14 : -6) } : { x: x(q.value) + (q.anchor === 'end' ? -5 : 5), y: q.pos === 'bottom' ? ih - 6 : 10 });
    const lt = labs.enter().append('text').attr('class', 'marker-label').attr('x', (q) => lpos(q).x).attr('y', (q) => lpos(q).y).merge(labs)
      .text((q) => q.label).style('fill', (q) => q.color || null)
      .attr('text-anchor', (q) => (q.axis === 'y' ? (q.anchor === 'start' ? 'start' : 'end') : q.anchor === 'end' ? 'end' : 'start'));
    tr(lt).attr('x', (q) => lpos(q).x).attr('y', (q) => lpos(q).y);
    if (this.last) this.hover(this.last);
  }

  // Marks that leave fade out over the change (a new day, a new expiry) instead of vanishing.
  fadeOut(sel, dur) {
    if (!dur) { sel.remove(); return; }
    sel.interrupt().transition().duration(Math.min(dur, 300)).attr('opacity', 0).remove();
  }

  layer(g, l, tr, x, y) {
    const keyed = (sel, data) => sel.data(data, (d) => d.key);
    if (l.kind === 'line' || l.kind === 'area') {
      const pts = l.points.filter((p) => Number.isFinite(p[1]) && Number.isFinite(p[0]));
      const gen = l.kind === 'line'
        ? d3.line().defined((p) => Number.isFinite(p[1])).x((p) => x(p[0])).y((p) => y(p[1]))
        : d3.area().defined((p) => Number.isFinite(p[1])).x((p) => x(p[0])).y0(y(l.base ?? 0)).y1((p) => y(p[1]));
      const dOf = (q) => gen(q) || '';
      let path = g.select('path');
      if (path.empty()) path = g.append('path').attr('d', dOf(l.points)).attr('opacity', 0);
      path.attr('class', l.kind === 'line' ? 'series' : null)
        .attr('fill', l.kind === 'area' ? l.color : 'none')
        .attr('stroke', l.kind === 'line' ? l.color : 'none')
        .attr('stroke-width', l.width || 2).attr('stroke-dasharray', l.dash || null);
      // an empty path is set at once (no interpolation from or to nothing)
      if (!pts.length || path.attr('d') === '') path.interrupt().attr('d', dOf(l.points));
      tr(path).attr('d', dOf(l.points)).attr('opacity', pts.length ? l.opacity ?? 1 : 0).attr('fill-opacity', l.kind === 'area' ? l.fillOpacity ?? 0.25 : null);
      g.attr('data-group', l.group ?? null);
      if (l.tip || l.group != null) for (const p of pts) this.hits.push({ px: x(p[0]), py: y(p[1]), tip: l.tip ? l.tip(p) : null, group: l.group, color: l.color });
      return;
    }
    if (l.kind === 'bars') {
      const items = l.items.filter((d) => Number.isFinite(d.y0) && Number.isFinite(d.y1));
      const sel = keyed(g.selectAll('line'), items);
      this.fadeOut(sel.exit(), this.dur);
      const span = (d) => { let a = y(d.y0), b = y(d.y1); if (Math.abs(a - b) < 2) { const c = (a + b) / 2; a = c + 1; b = c - 1; } return [a, b]; };
      const en = sel.enter().append('line').attr('x1', (d) => x(d.x)).attr('x2', (d) => x(d.x)).attr('y1', (d) => span(d)[0]).attr('y2', (d) => span(d)[1]).attr('opacity', 0);
      tr(en.merge(sel).attr('stroke-width', l.width || 2).attr('stroke-linecap', 'butt')).attr('stroke', (d) => d.color)
        .attr('x1', (d) => x(d.x)).attr('x2', (d) => x(d.x)).attr('y1', (d) => span(d)[0]).attr('y2', (d) => span(d)[1]).attr('opacity', (d) => d.opacity ?? 1);
      for (const d of items) if (d.tip) this.hits.push({ px: x(d.x), py: (y(d.y0) + y(d.y1)) / 2, tip: d.tip, color: d.color });
      return;
    }
    // dots and rings
    const items = l.items.filter((d) => Number.isFinite(d.y) && Number.isFinite(d.x));
    const sel = keyed(g.selectAll('circle'), items);
    this.fadeOut(sel.exit(), this.dur);
    const en = sel.enter().append('circle').attr('cx', (d) => x(d.x)).attr('cy', (d) => y(d.y)).attr('r', (d) => d.r || l.r || 3).attr('opacity', 0);
    const ring = l.kind === 'rings';
    tr(en.merge(sel)
      .attr('fill', (d) => (ring ? 'none' : d.color || l.color))
      .attr('stroke', (d) => (ring ? d.color || l.color : l.stroke || 'none'))
      .attr('stroke-width', ring ? 1.5 : l.strokeWidth || 0))
      .attr('cx', (d) => x(d.x)).attr('cy', (d) => y(d.y)).attr('r', (d) => d.r || l.r || 3).attr('opacity', (d) => d.opacity ?? 1);
    for (const d of items) if (d.tip) this.hits.push({ px: x(d.x), py: y(d.y), tip: d.tip, color: d.color || l.color });
  }

  hover(p) {
    if (!this.hits || !this.hits.length) return;
    this.last = p;
    const [px, py] = p;
    let best = null, bd = Infinity;
    for (const h of this.hits) {
      const dx = (h.px - px) * (this.spec.hoverX ?? 1), dy = h.py - py;
      const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = h; }
    }
    if (!best || bd > 40 * 40) return this.unhover(false);
    const grouped = this.spec.layers.some((l) => l.group != null);
    if (grouped) this.gL.selectAll('g.layer').attr('opacity', function () { const gr = this.getAttribute('data-group'); return gr == null || best.group == null || gr === String(best.group) ? 1 : 0.15; });
    this.ring.style('display', null).attr('cx', best.px).attr('cy', best.py).attr('stroke', best.color || COL.ink);
    if (!best.tip) { this.tip.classed('show', false); return; }
    this.tip.html(best.tip).style('max-width', `${Math.round(0.4 * this.width)}px`).style('top', `${this.m.top + 8}px`);
    const tw = this.tip.node().offsetWidth;
    const left = best.px < this.iw / 2 ? this.m.left + best.px + 14 : this.m.left + best.px - 14 - tw;
    this.tip.style('left', `${Math.max(0, Math.min(left, this.width - tw))}px`).classed('show', true);
  }

  unhover(forget = true) {
    if (forget) this.last = null;
    this.ring.style('display', 'none');
    this.tip.classed('show', false);
    this.gL.selectAll('g.layer').attr('opacity', 1);
  }
}

// A readout: header, then rows [swatch colour, label, value].
const tipHTML = (head, rows) => `<div class="head">${head}</div>` + rows.map(([c, lab, val]) => `<div class="row"><span class="sw">${c ? `<svg width="18" height="10"><rect y="2" width="18" height="6" fill="${c}"/></svg>` : ''}</span><span class="lab">${lab}</span><span class="val">${val}</span></div>`).join('');

// ---------------------------------------------------------------------------
// State

const S = {
  days: null,            // _gen/vol/days.json
  dayKey: 'calm',
  cache: {},             // date -> day file
  day: null, Q: null, R: null,
  st: { ...V.DEFAULTS },
  sel: null,             // selected expiry index
  ready: -1,             // last stage whose result is on the page
  req: 0,
  ui: { itm: false, arb: 'af', view: '3d', quotes: false, grid: true, local: 'local', vixRule: 'cboe', foldQuotes: false },
};
const STEP_NAMES = ['The raw quotes', 'Clean the quotes', 'Forward and discount', 'Implied volatility', 'Smile, skew and term structure', 'A smooth smile: SVI', 'No free lunch: arbitrage checks', 'The surface', 'Local volatility', 'Your VIX'];
const SECTION_IDS = ['raw', 'clean', 'parity', 'iv', 'smile', 'svi', 'arbitrage', 'surface', 'local', 'vix'];

// The pipeline runs in a worker; if the browser cannot start it, on the main thread instead.
let worker = null, mainR = null, pending = null;
try {
  worker = new Worker(new URL('./vol-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => (data.stage !== undefined ? data.id === S.req && markDot(data.stage) : deliver(data));
  worker.onerror = (e) => { e.preventDefault(); worker = null; const d = (pending && pending.day) || S.day; pending = null; if (d) compute(0, d); };
} catch (err) { worker = null; }

// Rebuild from stage `from`, or everything for a new day. The page keeps showing the day it has
// (S.day, S.Q, S.R stay together) until the new day's results arrive; a change made meanwhile
// waits and is applied to the new day after.
function compute(from, day = null) {
  if (pending && pending.day && !day) { pending.again = Math.min(pending.again ?? 9, from); return; }
  const id = ++S.req;
  pending = { id, from, day };
  setDots(day ? 0 : from, true);
  $$('.vol .fig').forEach((f) => { const i = +(f.closest('section')?.dataset.stage ?? -1); if (day || i >= from) f.classList.add('stale'); });
  if (worker) {
    const msg = { id, settings: S.st, from: day ? 0 : from };
    if (day) msg.day = day;
    worker.postMessage(msg);
    return;
  }
  setTimeout(() => {
    const start = day ? 0 : from, t0 = performance.now();
    mainR = V.run(day || S.day, S.st, start ? mainR : null, start, (stage) => markDot(stage));
    deliver({ id, from: start, result: mainR, ms: performance.now() - t0 });
  }, 0);
}

function deliver(data) {
  if (data.id !== S.req) return;
  const p = pending;
  const fresh = !S.R;
  if (p.day) { S.day = p.day; S.Q = V.quotes(S.day); S.sel = null; }
  S.R = { ...data.result, quotes: S.Q };
  S.lastMs = data.ms;
  $('.plabel', bar).textContent = `pipeline · built in ${(data.ms / 1000).toFixed(2)} s`;
  $('.plabel', bar).title = 'Time the worker took to rebuild the steps from the first one your change affects';
  render(data.from, fresh ? 0 : p.day ? DAY_MS : CHANGE_MS);
  pending = null;
  if (p.again !== undefined) compute(p.again);
}

// ---------------------------------------------------------------------------
// The control bar: day, expiries shown, the selected expiry, the pipeline dots.

const bar = $('[data-mount="bar"]');
function buildBar() {
  const d = S.days;
  bar.innerHTML = `<div class="bar-row">
    <div class="bar-group" role="group" aria-label="Day"><span class="blabel">Day</span>
      <button type="button" class="chip" data-day="calm">A calm day · ${fmtDate(d.calm.date)}</button>
      <button type="button" class="chip" data-day="stress">${fmtDate(d.stress.date)} · Covid crash</button></div>
    <div class="pipe" aria-label="Pipeline"><span class="plabel">pipeline</span>${STEP_NAMES.map((n, i) => `<button type="button" data-i="${i}" aria-label="Step ${i + 1}: ${n}"></button>`).join('')}<div class="ptip"></div></div>
  </div>
  <div class="bar-row">
    <div class="bar-group" role="group" aria-label="Expiries shown"><span class="blabel">Expiries shown</span>
      <button type="button" class="chip" data-exp="monthlies" title="The SPX monthlies: third Fridays, settled at the open">monthlies</button>
      <button type="button" class="chip" data-exp="all" title="Weeklies and dailies too">all</button>
      <span class="blabel sel-label">expiry</span><span class="sel"><select aria-label="The expiry shown in steps 1 to 4, 6, 7 and 9" title="The expiry shown in steps 1 to 4, 6, 7 and 9"></select></span></div>
  </div>`;
  $$('[data-day]', bar).forEach((b) => b.addEventListener('click', () => switchDay(b.dataset.day)));
  $$('[data-exp]', bar).forEach((b) => b.addEventListener('click', () => {
    if (S.st.expiries === b.dataset.exp) return;
    S.st.expiries = b.dataset.exp;
    syncBar();
    compute(4);
  }));
  $('select', bar).addEventListener('change', (e) => selectExpiry(+e.target.value));
  const tip = $('.ptip', bar);
  $$('.pipe button', bar).forEach((b) => {
    const show = () => { tip.textContent = dotText(+b.dataset.i); tip.classList.add('show'); };
    b.addEventListener('pointerenter', show);
    b.addEventListener('focus', show);
    b.addEventListener('pointerleave', () => tip.classList.remove('show'));
    b.addEventListener('blur', () => tip.classList.remove('show'));
    b.addEventListener('click', () => document.getElementById(SECTION_IDS[+b.dataset.i]).scrollIntoView({ behavior: 'smooth' }));
  });
  syncBar();
}

function syncBar() {
  $$('[data-day]', bar).forEach((b) => b.classList.toggle('on', b.dataset.day === S.dayKey));
  $$('[data-exp]', bar).forEach((b) => b.classList.toggle('on', b.dataset.exp === S.st.expiries));
  $$('[data-day]', bar).forEach((b) => b.setAttribute('aria-pressed', b.dataset.day === S.dayKey));
  $$('[data-exp]', bar).forEach((b) => b.setAttribute('aria-pressed', b.dataset.exp === S.st.expiries));
}

// The expiry selector: the expiries shown, grouped by month.
function fillSelect() {
  const sel = $('select', bar);
  const R = S.R;
  const shown = R ? R.smiles.list.map((r) => S.Q.expiries[r.e]) : V.shownExpiries(S.Q, S.st);
  const groups = d3.groups(shown, (x) => x.date.slice(0, 7));
  sel.innerHTML = groups.map(([m, xs]) => `<optgroup label="${MONTHS[+m.slice(5) - 1]} ${m.slice(0, 4)}">${xs.map((x) => `<option value="${x.i}">${expiryLabel(x)}</option>`).join('')}</optgroup>`).join('');
  if (S.sel !== null && shown.some((x) => x.i === S.sel)) sel.value = S.sel;
}

function dotText(i) {
  const R = S.R;
  const n = `${i + 1} · `;
  if (!R || i > S.ready) return `${n}${STEP_NAMES[i]}: computing`;
  const k = keyNumber(i);
  return `${n}${k}`;
}

function keyNumber(i) {
  const R = S.R;
  switch (i) {
    case 0: return `${int(S.Q.n)} quotes`;
    case 1: return `${int(R.clean.kept.length)} quotes kept`;
    case 2: return `${plural([...R.parity.values()].filter((p) => p.D !== undefined).length, 'forward', 'forwards')}`;
    case 3: return `${int(R.iv.otmCount)} implied vols`;
    case 4: return `${plural(R.smiles.list.length, 'smile', 'smiles')}`;
    case 5: return `${plural(R.svi.filter((r) => r.p).length, 'SVI fit', 'SVI fits')}`;
    case 6: { const a = R.arbitrage; const n0 = a.raw.butterfly.length + a.raw.calendar.length, n1 = a.af.butterfly.length + a.af.calendar.length; return `${plural(n0, 'violation', 'violations')} in the raw fits, ${int(n1)} after`; }
    case 7: return R.surface ? `${int(R.surface.length * R.surface[0].length)} points on the surface` : 'no surface';
    case 8: { if (!R.localVol) return 'no local vol'; const all = R.localVol.flat(); return `local vol defined at ${int(all.filter(Number.isFinite).length)} of ${int(all.length)} points`; }
    case 9: return R.vix.cboe ? `VIX ${R.vix.cboe.vix.toFixed(2)}` : 'no VIX';
    default: return '';
  }
}

function setDots(from, busy) {
  $$('.pipe button', bar).forEach((b, i) => { if (i >= from) { b.classList.remove('done'); b.classList.toggle('busy', busy); } });
  S.ready = Math.min(S.ready, from - 1);
}
function markDot(i) {
  const b = $$('.pipe button', bar)[i];
  if (b) { b.classList.remove('busy'); b.classList.add('done'); }
}

// ---------------------------------------------------------------------------
// Loading states: every figure says what it waits for, at its final height.

// Each figure's height once drawn (1440px, the calm day): the placeholder takes it, so that
// nothing moves when the figures arrive.
const FIG_H = { quotes: 429, 'quote-table': 40, clean: 483, parity: 556, rates: 330, solve: 489, ivs: 418, smiles: 408, term: 352, skew: 352, svi: 599, 'svi-table': 777, 'arb-switch': 90, density: 431, g: 200, calendar: 408, surface: 699, local: 771, 'local-slice': 328, vix: 761 };
// The captions above the callouts (what their numbers are computed on): their heights too
const ASIDE_H = { raw: 28, clean: 28, parity: 28, iv: 28, svi: 28, arbitrage: 28, surface: 28, local: 28, vix: 50 };
function loading() {
  const name = S.days ? fmtDate(S.days[S.dayKey].date) : 'the day';
  $$('.vol .fig').forEach((f) => {
    if (f.dataset.drawn) return;
    f.classList.add('loading');
    f.style.minHeight = `${FIG_H[f.dataset.fig] || 320}px`;
    f.innerHTML = `<div class="loading-note">Loading ${name}'s quotes…</div>`;
  });
  $$('.vol .notice').forEach((n) => {
    if (n.dataset.drawn) return;
    n.classList.add('loading');
    n.style.minHeight = '81px';
    n.innerHTML = '<p class="nh">What to notice</p><p class="muted">…</p>';
    const h = ASIDE_H[n.dataset.notice];
    if (h && !(n.previousElementSibling && n.previousElementSibling.classList.contains('notice-aside'))) {
      const c = document.createElement('p');
      c.className = 'fig-caption notice-aside';
      c.style.minHeight = `${h - 6}px`;
      n.before(c);
    }
  });
}

function figure(name) {
  const f = $(`[data-fig="${name}"]`);
  if (!f.dataset.drawn) { f.dataset.drawn = '1'; f.classList.remove('loading'); f.style.minHeight = ''; f.innerHTML = ''; }
  f.classList.remove('stale');
  return f;
}

// The callout keeps the spec's one or two sentences; a closing muted aside "(…)" in the html
// (what a number is computed on) becomes a caption just above the callout.
function notice(name, html) {
  const n = $(`[data-notice="${name}"]`);
  n.dataset.drawn = '1';
  n.classList.remove('loading');
  n.style.minHeight = '';
  const m = html.match(/<span class="muted"> \(([\s\S]*)\)<\/span>$/);
  n.innerHTML = `<p class="nh">What to notice</p><p>${m ? html.slice(0, m.index) : html}</p>`;
  let c = n.previousElementSibling;
  if (!c || !c.classList.contains('notice-aside')) { c = document.createElement('p'); c.className = 'fig-caption notice-aside'; n.before(c); }
  c.style.minHeight = '';
  c.innerHTML = m ? m[1] : '';
  c.hidden = !m;
}

const setV = (key, html) => $$(`[data-v="${key}"]`).forEach((e) => { e.innerHTML = html; });

// ---------------------------------------------------------------------------
// Rendering: every step from `from` on. Steps register themselves in STEPS.

const STEPS = [];
function render(from, dur) {
  if (from <= 4 || !$('select', bar).options.length) fillSelect();
  if (S.sel === null || !S.R.smiles.list.some((r) => r.e === S.sel)) S.sel = V.selectedDefault(S.Q, S.R.smiles) ?? S.R.smiles.list[0]?.e ?? null;
  $('select', bar).value = S.sel;
  S.ready = 9;
  for (let i = 0; i < STEPS.length; i++) if (STEPS[i] && i >= Math.min(from, 9)) STEPS[i](dur);
  if (STEPS.closing) STEPS.closing();
}

// The selected expiry changed: redraw the steps that show one expiry.
const SELECTED = new Set();
function renderSelected() {
  for (const i of SELECTED) STEPS[i](CHANGE_MS);
}

// A pick from the selector or the SVI table: only an expiry shown on the day whose results
// are on the page (a pick made while a new day loads is undone; its results bring their own).
function selectExpiry(e) {
  if (!S.R || !S.R.smiles.list.some((r) => r.e === e)) { $('select', bar).value = S.sel; return; }
  S.sel = e;
  $('select', bar).value = e;
  renderSelected();
}

// ---------------------------------------------------------------------------
// Days

async function loadDay(key) {
  const date = S.days[key].date;
  if (!S.cache[date]) {
    const r = await fetch(new URL(`spx-${date}.json`, GEN));
    if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
    S.cache[date] = await r.json();
  }
  return S.cache[date];
}

// A day that cannot be loaded: every figure says so, plainly.
function failed(err) {
  const name = S.days ? fmtDate(S.days[S.dayKey].date) : 'the day';
  bar.querySelector('[data-loading]')?.remove(); // the figures say what failed
  // Notices still waiting for their first draw have nothing to say: hidden, with their caption slot.
  $$('.vol .notice').forEach((n) => {
    if (n.dataset.drawn) return;
    n.hidden = true;
    if (n.previousElementSibling?.classList.contains('notice-aside')) n.previousElementSibling.hidden = true;
  });
  $$('.vol .fig').forEach((f) => { f.classList.remove('stale'); const n = f.querySelector('.loading-note'); if (n) n.textContent = `Could not load ${name}'s quotes (${err.message}). Reload the page to try again.`; });
}

async function switchDay(key) {
  if (key === S.dayKey) return;
  const prev = S.dayKey;
  S.dayKey = key;
  syncBar();
  let day;
  try { day = await loadDay(key); } catch (err) {
    if (!S.R) return failed(err); // nothing drawn yet: every figure says so
    if (S.dayKey !== key) return;
    // The other day stays on screen, and the bar says why the switch did not happen.
    S.dayKey = prev;
    syncBar();
    $('.plabel', bar).textContent = `could not load ${fmtDate(S.days[key].date)} (${err.message}): reload the page to try again`;
    return;
  }
  if (S.dayKey !== key) return; // switched again while this one loaded
  compute(0, day); // its results bring the day in, with its default expiry
}

async function init() {
  injectHeader();
  toc($('.toc'), SECTION_IDS.map((id, i) => ({ id, n: String(i + 1).padStart(2, '0'), label: STEP_NAMES[i] })));
  SECTION_IDS.forEach((id, i) => { document.getElementById(id).dataset.stage = i; });
  loading();
  try {
    const r = await fetch(new URL('days.json', GEN));
    if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
    S.days = Object.fromEntries((await r.json()).days.map((d) => [d.label, d]));
    buildBar();
    loading();
    compute(0, await loadDay(S.dayKey));
  } catch (err) { failed(err); return; }
  if (window.renderMathInElement) renderMath();
  else addEventListener('load', () => renderMath());
}

// ---------------------------------------------------------------------------
// Shared helpers of the steps

const sel = () => S.Q.expiries[S.sel];
const quotesOf = (e) => { const out = []; for (let i = S.Q.start[e]; i < S.Q.start[e + 1]; i++) out.push(i); return out; };
const forwardOf = (e) => S.R.parity.get(e)?.F ?? S.day.spot;
const median = (a) => { const b = a.filter(Number.isFinite).sort((x, y) => x - y); return b.length ? (b.length % 2 ? b[(b.length - 1) / 2] : 0.5 * (b[b.length / 2 - 1] + b[b.length / 2])) : NaN; };
const midOf = (i) => 0.5 * (S.Q.bid[i] + S.Q.ask[i]);
const typeName = (i) => (S.Q.call[i] ? 'call' : 'put');
const colorOf = (i) => (S.Q.call[i] ? COL.call : COL.put);
const pts = (x, dp = 2) => num(x, dp);

// At-the-money vol of an expiry (out-of-the-money mids within 3% of the forward), for ranges.
function atmOf(e) {
  const v = [];
  for (const i of quotesOf(e)) if (S.R.iv.has[i] && S.R.iv.otm[i] && Math.abs(S.R.iv.k[i]) < 0.03) v.push(S.R.iv.mid[i]);
  const m = median(v);
  return Number.isFinite(m) ? m : 0.25;
}
// Strikes shown for an expiry: about 4.5 standard deviations below the forward, 3 above.
function strikeRange(e) {
  const x = S.Q.expiries[e], F = forwardOf(e);
  const sd = Math.max(atmOf(e), 0.08) * Math.sqrt(Math.max(x.tau, 3 / 365));
  const ks = quotesOf(e).map((i) => S.Q.K[i]);
  return [Math.max(d3.min(ks), F * Math.exp(-4.5 * sd)), Math.min(d3.max(ks), F * Math.exp(3 * sd))];
}
// Quotes charts (steps 1 and 2): wider, on a log price axis, so that the cheap wings show.
// Step 2 goes further out (10 and 6 standard deviations), where most removals are.
function quoteRange(e, wide = false) {
  const x = S.Q.expiries[e], F = forwardOf(e);
  const sd = Math.max(atmOf(e), 0.08) * Math.sqrt(Math.max(x.tau, 3 / 365));
  const ks = quotesOf(e).map((i) => S.Q.K[i]);
  return [Math.max(d3.min(ks), F * Math.exp((wide ? -10 : -7) * sd)), Math.min(d3.max(ks), F * Math.exp((wide ? 6 : 4.5) * sd))];
}
const PRICE_FLOOR = 0.02;
const PRICE_TICKS = [0.1, 1, 10, 100, 1000, 10000];
const priceFmt = (v) => (v < 1 ? String(v) : d3.format(',')(v));
function priceAxis(items) {
  return { domain: [PRICE_FLOOR, Math.max(1, d3.max(items, (d) => d.y1)) * 1.3], log: true, ticks: PRICE_TICKS, format: priceFmt, title: 'option price, index points (log scale)' };
}
const kFmt = (v) => d3.format(',')(v);
const pctAxis = (v) => `${Math.round(100 * v)}`;
const quoteTip = (i, extra = []) => {
  const x = S.Q.expiries[S.Q.e[i]];
  return tipHTML(`${S.Q.call[i] ? 'Call' : 'Put'} ${kFmt(S.Q.K[i])} · ${fmtDate(x.date)} ${x.root === 'SPX' ? 'AM' : 'PM'}`, [
    [colorOf(i), 'bid', pts(S.Q.bid[i])], [colorOf(i), 'ask', pts(S.Q.ask[i])], [null, 'sizes', `${int(S.Q.bidSize[i])} × ${int(S.Q.askSize[i])}`], ...extra]);
};
function chips(mount, items, onClick) {
  const g = document.createElement('div');
  g.className = 'ctl-chips';
  g.innerHTML = items.map((c) => `<button type="button" class="chip${c.on ? ' on' : ''}" data-k="${c.k}" aria-pressed="${!!c.on}">${c.label}</button>`).join('');
  $$('button', g).forEach((b) => b.addEventListener('click', () => onClick(b.dataset.k, b)));
  mount.appendChild(g);
  return g;
}
const setChip = (b, on) => { b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); };
const legendHTML = (rows) => `<div class="legend-row">${rows.map(([cls, lab]) => `<span><i class="${cls}"></i>${lab}</span>`).join('')}</div>`;
const plain = (f, text) => { f.innerHTML = `<p class="plain">${text}</p>`; };
// The expiry a figure shows, at its top: the reader always knows which one it is.
function expiryNote(f, extra = '') {
  let n = f.querySelector(':scope > .fig-expiry');
  if (!n) { n = document.createElement('p'); n.className = 'fig-expiry'; f.prepend(n); }
  n.innerHTML = `${expiryLabel(sel())}<span class="muted"> · the expiry set in the bar above${extra}</span>`;
}

// Maturity colours: viridis on log days (the yellow end left out: it would not read on the page).
const matColor = (days, lo, hi) => d3.interpolateViridis(0.85 * (Math.log(days) - Math.log(lo)) / Math.max(1e-9, Math.log(hi) - Math.log(lo)));
function colorBar(lo, hi, label, ticks, scaleFn) {
  const c = document.createElement('canvas');
  c.width = 160; c.height = 10;
  const ctx = c.getContext('2d');
  for (let i = 0; i < 160; i++) { ctx.fillStyle = scaleFn(i / 159); ctx.fillRect(i, 0, 1, 10); }
  const w = document.createElement('span');
  w.className = 'cbar';
  w.append(`${label} ${ticks[0]}`, c, ticks[1]);
  return w;
}
const DAY_TICKS = [1, 7, 30, 91, 182, 365, 730, 1825];
const dayFmt = (d) => (d < 30 ? `${d}d` : d < 365 ? `${Math.round(d / 30.4)}m` : `${Math.round(d / 365)}y`);

// ---------------------------------------------------------------------------
// Step 1: the raw quotes

let quoteChart;
STEPS[0] = (dur) => {
  const Q = S.Q, ex = Q.expiries;
  setV('day', fmtDate(S.day.date));
  setV('contracts', int(Q.n));
  setV('expiries', int(ex.length));
  setV('shortest', fmtDate(ex[0].date));
  setV('longest', fmtDate(ex[ex.length - 1].date));
  const f = figure('quotes');
  if (!quoteChart) {
    f.insertAdjacentHTML('afterbegin', legendHTML([['sw-call', 'call: a bar from bid to ask'], ['sw-put', 'put']]));
    quoteChart = new VChart(f, { aria: 'Bid and ask of every call and put of the selected expiry, by strike' });
    f.insertAdjacentHTML('beforeend', '<p class="fig-caption">Prices on a log scale, from thousands of points down to a few cents, so that the cheap options far from the money show. AM: an SPX monthly, settled on the opening print of its expiry day; the others (SPXW) settle at the close.</p>');
  }
  expiryNote(f);
  const e = S.sel, F = forwardOf(e), [lo, hi] = quoteRange(e);
  const items = quotesOf(e).filter((i) => Q.K[i] >= lo && Q.K[i] <= hi).map((i) => ({ key: i, x: Q.K[i], y0: Q.bid[i], y1: Q.ask[i], color: colorOf(i), tip: quoteTip(i) }));
  quoteChart.render({
    x: { domain: [lo, hi], title: 'strike', format: kFmt },
    y: priceAxis(items),
    layers: [{ kind: 'bars', id: 'q', items, width: 2 }],
    markers: [{ id: 'spot', axis: 'x', value: S.day.spot, label: 'spot', cls: 'strike' }],
  }, dur);
  quoteTable(e, F);
  // Callout: spreads near the money and far out of it
  const near = quotesOf(e).sort((a, b) => Math.abs(Q.K[a] - F) - Math.abs(Q.K[b] - F)).slice(0, 8);
  const otm = quotesOf(e).filter((i) => Q.bid[i] > 0 && (Q.call[i] ? Q.K[i] > F : Q.K[i] < F)).sort((a, b) => Math.abs(Q.K[b] - F) - Math.abs(Q.K[a] - F));
  const wing = [...otm.filter((i) => Q.call[i]).slice(0, 10), ...otm.filter((i) => !Q.call[i]).slice(0, 10)];
  const atmSpread = median(near.map((i) => Q.ask[i] - Q.bid[i]));
  const wingSpread = median(wing.map((i) => Q.ask[i] - Q.bid[i]));
  const wingShare = median(wing.map((i) => (Q.ask[i] - Q.bid[i]) / midOf(i)));
  notice('raw', `Calls get cheaper as the strike rises and puts get dearer. Near the money the bid–ask gap is ${pts(atmSpread)} points; far out of the money it is ${pts(wingSpread)} points, most of the option's price.<span class="muted"> (Far out of the money: the ten cheapest calls and the ten cheapest puts with a bid; there the gap is ${Math.round(100 * wingShare)}% of the mid.)</span>`);
};
SELECTED.add(0);

function quoteTable(e, F) {
  const f = figure('quote-table');
  const Q = S.Q;
  const by = new Map();
  for (const i of quotesOf(e)) { const r = by.get(Q.K[i]) || {}; r[Q.call[i] ? 'c' : 'p'] = i; by.set(Q.K[i], r); }
  const ks = [...by.keys()].sort((a, b) => a - b);
  const j = d3.minIndex(ks, (k) => Math.abs(k - F));
  const rows = ks.slice(Math.max(0, j - 10), Math.max(0, j - 10) + 20);
  const cell = (i, f2) => (i === undefined ? '<td class="muted" title="not quoted at this strike">n/a</td>' : `<td>${f2(i)}</td>`);
  const html = `<button type="button" class="fold-toggle" aria-expanded="${S.ui.foldQuotes}">See the quotes ${S.ui.foldQuotes ? '↑' : '↓'}</button>
  <div class="table-wrap" ${S.ui.foldQuotes ? '' : 'hidden'}><table class="quotes"><colgroup><col style="width:13%"><col span="6" style="width:14.5%"></colgroup>
  <thead><tr><th>strike</th><th>call bid</th><th>call ask</th><th>call sizes</th><th>put bid</th><th>put ask</th><th>put sizes</th></tr></thead><tbody>
  ${rows.map((k) => { const r = by.get(k); return `<tr${k === ks[j] ? ' class="atm" title="closest to the forward"' : ''}><td>${kFmt(k)}</td>${cell(r.c, (i) => pts(Q.bid[i]))}${cell(r.c, (i) => pts(Q.ask[i]))}${cell(r.c, (i) => `${int(Q.bidSize[i])} × ${int(Q.askSize[i])}`)}${cell(r.p, (i) => pts(Q.bid[i]))}${cell(r.p, (i) => pts(Q.ask[i]))}${cell(r.p, (i) => `${int(Q.bidSize[i])} × ${int(Q.askSize[i])}`)}</tr>`; }).join('')}
  </tbody></table><p class="fig-caption">The 20 strikes around the forward of ${expiryLabel(sel())}; sizes: contracts on the bid × on the ask.</p></div>`;
  f.innerHTML = html;
  $('.fold-toggle', f).addEventListener('click', () => { S.ui.foldQuotes = !S.ui.foldQuotes; quoteTable(e, F); });
}

// ---------------------------------------------------------------------------
// Step 2: clean the quotes

let cleanChart, cleanCtl;
let recleanTimer = null;
function setFilter(changes) {
  Object.assign(S.st, changes);
  drawClean(V.clean(S.Q, S.st), CHANGE_MS);
  clearTimeout(recleanTimer);
  recleanTimer = setTimeout(() => compute(1), 120);
}
function buildCleanControls(f) {
  cleanCtl = document.createElement('div');
  cleanCtl.className = 'filters';
  cleanCtl.innerHTML = `
    <button type="button" class="chip" data-f="zeroBid">zero bids<b></b></button>
    <button type="button" class="chip" data-f="crossed">crossed or locked quotes<b></b></button>
    <button type="button" class="chip" data-f="wide">spread wider than <span data-n="wide"></span> of mid<b></b></button>
    <label class="filter-num"><input type="range" min="10" max="100" step="5" data-r="wideMax" aria-label="Widest spread kept, % of mid"></label>
    <button type="button" class="chip" data-f="short">less than <span data-n="short"></span> to expiry<b></b></button>
    <label class="filter-num"><input type="range" min="1" max="7" step="1" data-r="minDays" aria-label="Fewest days to expiry kept"></label>`;
  f.appendChild(cleanCtl);
  $$('[data-f]', cleanCtl).forEach((b) => b.addEventListener('click', () => setFilter({ [b.dataset.f]: !S.st[b.dataset.f] })));
  $('[data-r="wideMax"]', cleanCtl).addEventListener('input', (e) => setFilter({ wideMax: +e.target.value / 100, wide: true }));
  $('[data-r="minDays"]', cleanCtl).addEventListener('input', (e) => setFilter({ minDays: +e.target.value, short: true }));
  const c = document.createElement('p');
  c.className = 'counter';
  f.appendChild(c);
  f.insertAdjacentHTML('beforeend', legendHTML([['sw-call', 'call kept'], ['sw-put', 'put kept'], ['sw-removed', 'removed']]));
  cleanChart = new VChart(f, { aria: 'The quotes of the selected expiry, the removed ones in grey' });
}
function drawClean(C, dur) {
  const Q = S.Q, st = S.st;
  $$('[data-f]', cleanCtl).forEach((b) => { setChip(b, st[b.dataset.f]); $('b', b).textContent = ` · ${int(C.removed[b.dataset.f])}`; });
  $('[data-n="wide"]', cleanCtl).textContent = `${Math.round(100 * st.wideMax)}%`;
  $('[data-n="short"]', cleanCtl).textContent = plural(st.minDays, 'day', 'days');
  $('[data-r="wideMax"]', cleanCtl).value = Math.round(100 * st.wideMax);
  $('[data-r="minDays"]', cleanCtl).value = st.minDays;
  $('.counter', cleanCtl.parentNode).innerHTML = `<b>${int(C.kept.length)}</b> of ${int(Q.n)} quotes kept`;
  const e = S.sel, [lo, hi] = quoteRange(e, true);
  const REASON = ['', 'zero bid', 'crossed or locked', 'spread too wide', 'expires too soon'];
  const items = quotesOf(e).filter((i) => Q.K[i] >= lo && Q.K[i] <= hi).map((i) => {
    const r = C.reason[i];
    return { key: i, x: Q.K[i], y0: Q.bid[i], y1: Q.ask[i], color: r ? COL.removed : colorOf(i), tip: quoteTip(i, [[null, 'status', r ? `removed: ${REASON[r]}` : 'kept']]) };
  }).sort((a, b) => (a.color === COL.removed) - (b.color === COL.removed));
  const dropped = items.filter((d) => d.color === COL.removed).length;
  cleanChart.render({
    x: { domain: [lo, hi], title: 'strike', format: kFmt },
    y: priceAxis(items),
    layers: [{ kind: 'bars', id: 'q', items: [...items.filter((d) => d.color === COL.removed), ...items.filter((d) => d.color !== COL.removed)], width: 2 }],
    markers: [{ id: 'spot', axis: 'x', value: S.day.spot, label: 'spot', cls: 'strike' }],
  }, dur);
  return dropped;
}
STEPS[1] = (dur) => {
  const f = figure('clean');
  if (!cleanCtl) buildCleanControls(f);
  expiryNote(f, '; the counts are over every expiry');
  const C = S.R.clean;
  drawClean(C, dur);
  const Q = S.Q;
  const removed = Q.n - C.kept.length;
  let nearAll = 0, nearGone = 0;
  for (let i = 0; i < Q.n; i++) {
    const F = forwardOf(Q.e[i]);
    if (Math.abs(Math.log(Q.K[i] / F)) < 0.05 && Q.expiries[Q.e[i]].tau * 365 >= 1) { nearAll++; if (C.reason[i]) nearGone++; }
  }
  notice('clean', `Most removed quotes are far out of the money, where an option is worth a few cents and the spread is most of the price. ${(100 * removed / Q.n).toFixed(1)}% of the quotes are gone; almost none near the money.<span class="muted"> (Within 5% of the forward, on expiries at least a day away: ${(100 * nearGone / Math.max(1, nearAll)).toFixed(1)}% removed.)</span>`);
};
SELECTED.add(1);

// ---------------------------------------------------------------------------
// Step 3: forward and discount

let parityChart, residChart, ratesChart;
const RATE_MIN_DAYS = 21;
STEPS[2] = (dur) => {
  const f = figure('parity');
  const e = S.sel, x = sel(), p = S.R.parity.get(e);
  if (!parityChart) {
    f.innerHTML = '<div class="readouts"></div>';
    parityChart = new VChart(f, { aria: 'Call minus put against the strike, and the parity line' });
    residChart = new VChart(f, { height: 170, aria: 'Residuals of the parity line' });
  }
  expiryNote(f);
  const ro = $('.readouts', f);
  if (!p || p.D === undefined) {
    const why = p ? p.reason : 'step 2 removed every one of its quotes';
    ro.innerHTML = '<span>no forward</span>';
    parityChart.message(`No line to fit for ${expiryLabel(x)}: ${why}. The steps after this one leave it out.`);
    residChart.message('');
    residChart.note.style.minHeight = '0px';
  } else {
    const kept = S.R.clean.kept.filter((i) => S.Q.e[i] === e);
    const pr = V.pairs(S.Q, kept);
    const inBand = (K) => Math.abs(K / p.F - 1) <= 0.1;
    const shown = pr.filter((q) => Math.abs(q.K / p.F - 1) <= 0.25);
    const [lo, hi] = d3.extent(shown, (q) => q.K);
    const yOf = (q) => midOf(q.c) - midOf(q.p);
    const dots = shown.map((q) => ({ key: q.K, x: q.K, y: yOf(q), color: inBand(q.K) ? COL.ink : COL.removed, r: 2.5,
      tip: tipHTML(`Strike ${kFmt(q.K)}`, [[COL.call, 'call mid', pts(midOf(q.c))], [COL.put, 'put mid', pts(midOf(q.p))], [null, 'C − P', pts(yOf(q))], [null, 'the line', pts(p.a + p.b * q.K)], [null, 'in the fit', inBand(q.K) ? 'yes, within 10% of F' : 'no']]) }));
    ro.innerHTML = `<span>D <b>${p.D.toFixed(5)}</b></span><span>F <b>${pts(p.F)}</b></span><span>r = −ln D / τ <b>${pct(p.r, 2)}</b></span><span>carry ln(F/S) / τ <b>${pct(p.carry, 2)}</b></span><span>fitted on <b>${int(p.band)}</b> strikes</span>`;
    parityChart.render({
      x: { domain: [lo, hi], title: 'strike', format: kFmt },
      y: { domain: d3.extent(dots, (d) => d.y), title: 'call minus put, index points' },
      layers: [
        { kind: 'line', id: 'line', points: [[lo, p.a + p.b * lo], [hi, p.a + p.b * hi]], color: COL.accent, width: 1.5 },
        { kind: 'dots', id: 'pts', items: dots },
      ],
      markers: [{ id: 'F', axis: 'x', value: p.F, label: `F ${pts(p.F)}`, cls: 'strike', color: COL.accent }],
    }, dur);
    const res = shown.filter((q) => inBand(q.K)).map((q) => ({ key: q.K, x: q.K, y: yOf(q) - (p.a + p.b * q.K), color: COL.ink, r: 2.5, tip: tipHTML(`Strike ${kFmt(q.K)}`, [[null, 'residual', `${pts(yOf(q) - (p.a + p.b * q.K))} points`]]) }));
    const m = Math.max(0.5, d3.max(res, (d) => Math.abs(d.y)) * 1.1);
    residChart.render({ x: { domain: [lo, hi], title: 'strike', format: kFmt }, y: { domain: [-m, m], title: 'residual, points' }, layers: [{ kind: 'dots', id: 'res', items: res }] }, dur);
  }
  // Rates read from every expiry, against the 3-month T-bill
  const g = figure('rates');
  if (!ratesChart) {
    ratesChart = new VChart(g, { height: 280, aria: 'The rate implied by each expiry, against the 3-month Treasury bill' });
    g.insertAdjacentHTML('beforeend', `<p class="fig-caption">The rate each expiry implies, r = −ln D / τ, for expiries at least ${RATE_MIN_DAYS} days away: closer ones pin it down poorly (an error of 0.0001 in D moves the rate by 0.5 points at one week).</p>`);
  }
  const rows = [...S.R.parity.values()].filter((q) => q.D !== undefined && S.Q.expiries[q.e].tau * 365 >= RATE_MIN_DAYS);
  const rp = rows.map((q) => { const xx = S.Q.expiries[q.e]; return { key: q.e, x: xx.tau * 365, y: q.r, r: q.e === e ? 4.5 : 3, color: q.e === e ? COL.accent : COL.ink, tip: tipHTML(expiryLabel(xx), [[null, 'implied rate', pct(q.r, 2)], [null, '3-month T-bill', pct(S.day.tbill_3m, 2)]]) }; });
  const ys = [...rp.map((d) => d.y), S.day.tbill_3m];
  ratesChart.render({
    x: { domain: [RATE_MIN_DAYS * 0.9, d3.max(rp, (d) => d.x) * 1.1], log: true, title: 'days to expiry', ticks: DAY_TICKS, format: dayFmt },
    y: { domain: [Math.min(0, d3.min(ys)), d3.max(ys) * 1.15], title: 'rate implied by parity, %', format: (v) => (100 * v).toFixed(1) },
    layers: [{ kind: 'line', id: 'curve', points: rp.map((d) => [d.x, d.y]).sort((a, b) => a[0] - b[0]), color: COL.ink, width: 1, opacity: 0.4 }, { kind: 'dots', id: 'r', items: rp }],
    markers: [{ id: 'tbill', axis: 'y', value: S.day.tbill_3m, label: `3-month T-bill ${pct(S.day.tbill_3m, 2)}`, cls: '', anchor: 'end', below: true }],
  }, dur);
  if (p && p.D !== undefined) {
    const gap = Math.abs(p.r - S.day.tbill_3m) * 1e4;
    notice('parity', `The points sit on the line to within ${pts(p.maxres)} points. The rate the options imply for ${fmtDate(x.date)}, ${(100 * p.r).toFixed(2)}%, is within ${Math.ceil(gap)} bp of Treasury bills.<span class="muted"> (At this maturity, 0.0001 in D is ${(1 / x.tau).toFixed(1)} bp of rate: the slope of the line has to be read very finely.)</span>`);
  } else notice('parity', `${expiryLabel(x)} has no forward: ${p ? p.reason : 'step 2 removed every one of its quotes'}. Pick another expiry above.`);
};
SELECTED.add(2);

// ---------------------------------------------------------------------------
// Step 4: implied volatility

let solveChart, solveCtl, solveState, ivChart, ivChips;
function solveCandidates(e) {
  const V2 = S.R.iv;
  return quotesOf(e).filter((i) => V2.has[i] && V2.otm[i] && Number.isFinite(V2.mid[i])).sort((a, b) => S.Q.K[a] - S.Q.K[b]);
}
function drawSolve(dur) {
  const f = figure('solve');
  const e = S.sel, p = S.R.parity.get(e);
  const cands = p && p.D !== undefined ? solveCandidates(e) : [];
  if (!cands.length) { solveChart = null; solveCtl = null; f.innerHTML = ''; f.style.minHeight = ''; plain(f, `${expiryLabel(sel())} has no implied vols to solve: ${p && p.reason ? `no forward (${p.reason})` : 'step 2 removed every one of its quotes'}. Pick another expiry above.`); return; }
  if (!solveState || solveState.e !== e) {
    const F = p.F;
    const j0 = d3.minIndex(cands, (i) => Math.abs(S.Q.K[i] - 0.97 * F));
    solveState = { e, j: j0, sigma: 30 };
  }
  // A filter can leave fewer options on the same expiry: the index stays inside the list.
  solveState.j = Math.min(solveState.j, cands.length - 1);
  if (!solveChart) {
    f.innerHTML = '';
    const ctl = document.createElement('div');
    ctl.className = 'controls';
    f.appendChild(ctl);
    solveCtl = { mount: ctl };
    f.insertAdjacentHTML('afterbegin', `<p class="fig-caption solve-how">Pick an out-of-the-money option of the expiry, then move σ until Black's price (the curve) meets the market's mid: the dot locks on the implied vol and shows the solver's steps.</p>`);
    f.insertAdjacentHTML('beforeend', '<div class="readouts solve-read"></div>');
    solveChart = new VChart(f, { height: 300, aria: "Black's price against volatility, and the market's bid, mid and ask" });
  }
  // Controls: the option (by strike) and sigma
  const st = { strike: solveState.j, sigma: solveState.sigma };
  solveCtl.mount.innerHTML = '';
  const maxVol = volRange(cands[solveState.j]);
  if (solveState.sigma > maxVol || solveState.fresh !== e) { solveState.sigma = Math.round(maxVol * 0.75); solveState.fresh = e; }
  st.sigma = solveState.sigma;
  const row = controlRow(solveCtl.mount, [
    { key: 'strike', label: 'option', title: 'The out-of-the-money option solved: its strike', min: 0, max: cands.length - 1, step: 1, unit: '' },
    { key: 'sigma', label: 'σ', title: 'The volatility put into Black', min: 1, max: maxVol, step: 0.1, unit: '%' },
  ], st, (k) => {
    if (k === 'strike') {
      solveState.j = st.strike;
      const mv = volRange(cands[Math.round(st.strike)]);
      solveCtl.maxVol = mv;
      row.set('sigma', { max: mv, value: Math.min(st.sigma, mv) });
    }
    solveState.sigma = st.sigma;
    paintSolve();
  });
  solveCtl.row = row;
  solveCtl.st = st;
  solveCtl.cands = cands;
  solveCtl.maxVol = maxVol;
  paintSolve(dur);
}
// The iterates, each with the digits it has right (Newton doubles them at every step).
function newtonTrail(path) {
  const last = path[path.length - 1];
  const shown = path.length > 6 ? [...path.slice(0, 3), null, ...path.slice(-2)] : path;
  const out = shown.map((x) => {
    if (x === null) return '…';
    const err = Math.abs(x - last);
    const dp = Math.min(8, Math.max(1, err > 0 ? Math.ceil(-Math.log10(err * 100)) : 8));
    return `${(100 * x).toFixed(dp)}%`;
  });
  if (out.length > 1 && out[out.length - 1] === out[out.length - 2]) out.pop();
  return out.join(' → ');
}
// The sigma slider of one option: up to about 2.5 times its implied vol, at least 20%.
const volRange = (i) => Math.max(20, Math.min(400, Math.ceil(250 * (S.R.iv.mid[i] || 0.2) / 5) * 5));
function paintSolve(dur = 0) {
  const { cands, st, row } = solveCtl;
  const maxVol = solveCtl.maxVol;
  const i = cands[Math.round(st.strike)];
  const Q = S.Q, e = S.sel, p = S.R.parity.get(e), x = sel();
  const K = Q.K[i], call = !!Q.call[i], tau = x.tau;
  // The option control reads the option, not its index: its box is display only.
  const strikeBox = row.row.querySelector('.ctl input[type=text]');
  if (strikeBox) { strikeBox.readOnly = true; strikeBox.tabIndex = -1; strikeBox.style.width = '11ch'; strikeBox.value = `${call ? 'call' : 'put'} ${kFmt(K)}`; }
  const sol = V.impliedVol(midOf(i), p.F, K, tau, p.D, call, true);
  let sigma = st.sigma / 100;
  const locked = Number.isFinite(sol.vol) && Math.abs(sigma - sol.vol) < 0.003;
  if (locked) sigma = sol.vol;
  const price = (s) => p.D * V.black(p.F, K, tau, s, call);
  const grid = d3.range(0.005, maxVol / 100 + 1e-9, maxVol / 100 / 240);
  const curve = grid.map((s) => [100 * s, price(s)]);
  const yMax = Math.max(Q.ask[i] * 1.5, price(maxVol / 100) * 1.02);
  const path = locked ? sol.path.map((s, n) => ({ key: `n${n}`, x: 100 * s, y: price(s), r: 3, color: COL.muted, tip: tipHTML(`Newton step ${n}`, [[null, 'σ', pct(s, 3)], [null, 'Black price', pts(price(s))]]) })) : [];
  solveChart.render({
    x: { domain: [0, maxVol], title: 'σ, %' },
    y: { domain: [0, yMax], title: `${call ? 'call' : 'put'} price, index points` },
    layers: [
      { kind: 'line', id: 'black', points: curve, color: COL.ink, width: 2 },
      { kind: 'dots', id: 'path', items: path },
      { kind: 'dots', id: 'now', items: [{ key: 'now', x: 100 * sigma, y: price(sigma), r: locked ? 6 : 5, color: locked ? COL.accent : colorOf(i), tip: tipHTML(`σ ${pct(sigma, 2)}`, [[null, 'Black price', pts(price(sigma))], [null, 'market mid', pts(midOf(i))]]) }], stroke: '#FAFAF8', strokeWidth: 1.5 },
    ],
    markers: [
      { id: 'ask', axis: 'y', value: Q.ask[i], label: `ask ${pts(Q.ask[i])}`, anchor: 'start' },
      { id: 'mid', axis: 'y', value: midOf(i), label: `mid ${pts(midOf(i))}`, anchor: 'end', color: COL.ink },
      { id: 'bid', axis: 'y', value: Q.bid[i], label: `bid ${pts(Q.bid[i])}`, anchor: 'start', below: true },
    ],
  }, dur);
  $('.solve-read', solveChart.box.parentNode).innerHTML = locked
    ? `<span>${call ? 'call' : 'put'} ${kFmt(K)}</span><span>implied vol <b>${pct(sol.vol, 2)}</b></span><span>Newton found it in <b>${plural(sol.steps, 'step', 'steps')}</b> (grey dots): ${newtonTrail(sol.path)}</span>`
    : `<span>${call ? 'call' : 'put'} ${kFmt(K)}</span><span>Black at σ ${pct(sigma, 1)}: <b>${pts(price(sigma))}</b></span><span>market mid <b>${pts(midOf(i))}</b></span><span>${price(sigma) > midOf(i) ? 'too high: lower σ' : 'too low: raise σ'}</span>`;
}
STEPS[3] = (dur) => {
  drawSolve(dur);
  if (solveChart) expiryNote(figure('solve'));
  const f = figure('ivs');
  expiryNote(f);
  if (!ivChart) {
    ivChips = chips(f, [{ k: 'itm', label: 'show in-the-money options too', on: S.ui.itm }], (k, b) => { S.ui.itm = !S.ui.itm; setChip(b, S.ui.itm); STEPS[3](CHANGE_MS); });
    f.insertAdjacentHTML('beforeend', legendHTML([['sw-put', 'put: bid vol to ask vol, dot at the mid'], ['sw-call', 'call']]));
    ivChart = new VChart(f, { aria: 'Implied vols of the selected expiry by strike: bid to ask, mid as a dot' });
  }
  const e = S.sel, Q = S.Q, IV = S.R.iv, p = S.R.parity.get(e);
  const idx = quotesOf(e).filter((i) => IV.has[i] && Number.isFinite(IV.mid[i]) && (IV.otm[i] || S.ui.itm));
  if (!idx.length) {
    const why = p && p.reason ? `no forward (${p.reason})` : 'step 2 removed every one of its quotes';
    ivChart.message(`No implied vols for ${expiryLabel(sel())}: ${why}.`);
    notice('iv', `${expiryLabel(sel())} has no implied vols: ${why}. Pick another expiry above.`);
    return;
  }
  const [lo, hi] = strikeRange(e);
  const show = idx.filter((i) => Q.K[i] >= lo && Q.K[i] <= hi);
  const tipOf = (i) => tipHTML(`${typeName(i)} ${kFmt(Q.K[i])}${IV.otm[i] ? '' : ' (in the money)'}`, [[colorOf(i), 'ask vol', pct(IV.ask[i], 2)], [colorOf(i), 'mid vol', pct(IV.mid[i], 2)], [colorOf(i), 'bid vol', Number.isFinite(IV.bid[i]) ? pct(IV.bid[i], 2) : 'n/a']]);
  const bars = show.map((i) => ({ key: i, x: Q.K[i], y0: Number.isFinite(IV.bid[i]) ? IV.bid[i] : IV.mid[i], y1: Number.isFinite(IV.ask[i]) ? IV.ask[i] : IV.mid[i], color: colorOf(i), opacity: IV.otm[i] ? 0.55 : 0.3 }));
  const dots = show.map((i) => ({ key: i, x: Q.K[i], y: IV.mid[i], r: IV.otm[i] ? 2.5 : 2, color: colorOf(i), opacity: IV.otm[i] ? 1 : 0.55, tip: tipOf(i) }));
  const otmMid = show.filter((i) => IV.otm[i]).map((i) => IV.mid[i]);
  const yHi = Math.min(d3.quantile(show.map((i) => IV.ask[i]).filter(Number.isFinite).sort(d3.ascending), 0.98) * 1.1, 3);
  ivChart.render({
    x: { domain: [lo, hi], title: 'strike', format: kFmt },
    y: { domain: [0, yHi], title: 'implied vol, %', format: pctAxis },
    layers: [{ kind: 'bars', id: 'ba', items: bars, width: 2 }, { kind: 'dots', id: 'mid', items: dots }],
    markers: [{ id: 'F', axis: 'x', value: p.F, label: 'F', cls: 'strike' }],
  }, dur);
  const otm = quotesOf(e).filter((i) => IV.has[i] && IV.otm[i] && Number.isFinite(IV.bid[i]) && Number.isFinite(IV.ask[i]));
  const nearW = median(otm.filter((i) => Math.abs(IV.k[i]) < 0.02).map((i) => IV.ask[i] - IV.bid[i]));
  const byDist = otm.slice().sort((a, b) => Math.abs(IV.k[b]) - Math.abs(IV.k[a]));
  const wingW = median([...byDist.filter((i) => Q.call[i]).slice(0, 10), ...byDist.filter((i) => !Q.call[i]).slice(0, 10)].map((i) => IV.ask[i] - IV.bid[i]));
  notice('iv', `Near the money the bid–ask is ${volPts(nearW)} vol points wide; in the wings it is ${volPts(wingW)}. Volatility is not one number: on this expiry it runs from ${(100 * d3.min(otmMid)).toFixed(1)}% to ${(100 * d3.max(otmMid)).toFixed(1)}%.<span class="muted"> (Out-of-the-money mids, between the strikes shown.)</span>`);
};
SELECTED.add(3);

// ---------------------------------------------------------------------------
// Step 5: smile, skew and term structure

let smileChart, termChart, skewChart;
STEPS[4] = (dur) => {
  const f = figure('smiles');
  const L = S.R.smiles.list.filter((r) => r.n >= 2);
  const IV = S.R.iv;
  const days = L.map((r) => r.tau * 365);
  const [dlo, dhi] = [Math.max(0.5, d3.min(days)), d3.max(days)];
  if (!smileChart) {
    f.innerHTML = '<div class="legend-row smile-legend"></div>';
    smileChart = new VChart(f, { height: 380, aria: "Every shown expiry's smile against log-moneyness, coloured by maturity" });
  }
  const leg = $('.smile-legend', f);
  leg.replaceChildren(colorBar(dlo, dhi, 'maturity', [dayFmt(Math.round(dlo)), dayFmt(Math.round(dhi))], (t) => d3.interpolateViridis(0.85 * t)));
  leg.insertAdjacentHTML('beforeend', '<span>hover a smile to pick it out</span>');
  const kLo = Math.max(-0.8, d3.min(L, (r) => IV.k[r.idx[0]])), kHi = Math.min(0.4, d3.max(L, (r) => IV.k[r.idx[r.idx.length - 1]]));
  const layers = L.map((r) => {
    const x = S.Q.expiries[r.e], c = matColor(r.tau * 365, dlo, dhi);
    return { kind: 'line', id: `s${x.date}${x.root}`, group: r.e, color: c, width: r.e === S.sel ? 2.5 : 1.5,
      points: r.idx.filter((i) => IV.k[i] >= kLo && IV.k[i] <= kHi).map((i) => [IV.k[i], IV.mid[i]]),
      tip: (pt) => tipHTML(expiryLabel(x), [[c, 'k = ln(K/F)', sg(pt[0])], [c, 'implied vol', pct(pt[1], 2)], [null, 'at the money', pct(r.atm, 2)]]) };
  });
  const allV = L.flatMap((r) => r.idx.filter((i) => IV.k[i] >= kLo && IV.k[i] <= kHi).map((i) => IV.mid[i]));
  smileChart.render({
    x: { domain: [kLo, kHi], title: 'log-moneyness k = ln(K/F)', format: d3.format('.1f') },
    y: { domain: [0, Math.min(d3.max(allV) * 1.05, 3)], title: 'implied vol, %', format: pctAxis },
    layers, markers: [{ id: 'atm', axis: 'x', value: 0, label: 'at the money', cls: 'strike' }], hoverX: 1,
  }, dur);
  // Term structure and skew
  const g = figure('term'), h = figure('skew');
  if (!termChart) {
    termChart = new VChart(g, { height: 280, aria: 'At-the-money vol against expiry' });
    skewChart = new VChart(h, { height: 280, aria: '25-delta risk reversal against expiry' });
    g.insertAdjacentHTML('beforeend', '<p class="fig-caption">The term structure: each expiry\'s vol at the money.</p>');
    h.insertAdjacentHTML('beforeend', '<p class="fig-caption">The skew: the 25-delta risk reversal, the vol of the put with delta −0.25 minus that of the call with delta 0.25 (each about one chance in four of ending in the money).</p>');
  }
  const xs = { domain: [Math.max(0.5, dlo * 0.9), dhi * 1.1], log: true, title: 'days to expiry', ticks: DAY_TICKS, format: dayFmt };
  const tp = L.filter((r) => Number.isFinite(r.atm)).map((r) => ({ key: r.e, x: r.tau * 365, y: r.atm, r: r.e === S.sel ? 4.5 : 3, color: matColor(r.tau * 365, dlo, dhi), tip: tipHTML(expiryLabel(S.Q.expiries[r.e]), [[null, 'at-the-money vol', pct(r.atm, 2)]]) }));
  termChart.render({ x: xs, y: { domain: [0, d3.max(tp, (d) => d.y) * 1.15], title: 'at-the-money vol, %', format: pctAxis },
    layers: [{ kind: 'line', id: 'l', points: tp.map((d) => [d.x, d.y]), color: COL.ink, width: 1, opacity: 0.4 }, { kind: 'dots', id: 'd', items: tp }] }, dur);
  const sp = L.filter((r) => Number.isFinite(r.rr25)).map((r) => ({ key: r.e, x: r.tau * 365, y: r.rr25, r: r.e === S.sel ? 4.5 : 3, color: matColor(r.tau * 365, dlo, dhi), tip: tipHTML(expiryLabel(S.Q.expiries[r.e]), [[COL.put, '25-delta put vol', pct(r.p25, 2)], [COL.call, '25-delta call vol', pct(r.c25, 2)], [null, 'risk reversal', `${volPts(r.rr25)} vol pts`]]) }));
  skewChart.render({ x: xs, y: { domain: [Math.min(0, d3.min(sp, (d) => d.y) || 0), (d3.max(sp, (d) => d.y) || 0.01) * 1.15], title: '25-delta put minus call vol, vol pts', format: (v) => (100 * v).toFixed(0) },
    layers: [{ kind: 'line', id: 'l', points: sp.map((d) => [d.x, d.y]), color: COL.ink, width: 1, opacity: 0.4 }, { kind: 'dots', id: 'd', items: sp }] }, dur);
  const Sm = S.R.smiles;
  const up = Sm.v1y > Sm.v1m;
  notice('smile', Number.isFinite(Sm.v1m) && Number.isFinite(Sm.v1y)
    ? `One-month at-the-money volatility is ${(100 * Sm.v1m).toFixed(1)}% and one-year is ${(100 * Sm.v1y).toFixed(1)}%: the term structure slopes ${up ? 'up, as it does in calm markets' : 'down, the inversion of a market in stress'}. At one month, a 25-delta put costs ${volPts(Sm.rr1m, 1)} vol points more than a 25-delta call.`
    : 'Too few expiries are shown to read one month and one year: switch Expiries shown to all, or keep more quotes in step 2.');
};

// ---------------------------------------------------------------------------
// Step 6: SVI

let sviChart, sviCtl;
const PARAMS = [
  { key: 'a', label: 'a', title: 'a: the level (valid as long as a + bσ√(1 − ρ²) ≥ 0: no negative variance)' },
  { key: 'b', label: 'b', title: 'b: the steepness of the wings (valid: b ≥ 0)' },
  { key: 'rho', label: 'ρ', title: 'ρ: the tilt, the skew (valid: −1 ≤ ρ ≤ 1)' },
  { key: 'm', label: 'm', title: 'm: slides the smile sideways (any value)' },
  { key: 'sigma', label: 'σ', title: 'σ: rounds the bottom (valid: σ > 0)' },
];
const fitOf = (e) => S.R.svi.find((r) => r.e === e);
// A first guess the reader starts from: flat at the at-the-money variance, gently curved.
function firstGuess(r) {
  const W0 = V.interp(0, r.F.k, r.F.W);
  return [0.8 * W0, 0.05, 0, 0, 0.1];
}
function sviRanges(r) {
  const wmax = d3.max(r.F.W), p = r.p;
  const bmax = Math.max(0.5, Math.ceil(2 * p[1] * 10) / 10), smax = Math.max(0.5, Math.ceil(2 * p[4] * 10) / 10);
  const am = Math.ceil(Math.max(wmax, Math.abs(p[0]) * 1.5) * 1000) / 1000;
  return { a: [-am, am, am / 500], b: [0, bmax, bmax / 500], rho: [-1, 1, 0.001], m: [-1.5, 1.5, 0.001], sigma: [0.001, smax, smax / 500] };
}
const roundTo = (v, step) => +(Math.round(v / step) * step).toPrecision(6);
function buildSvi(f, r) {
  f.innerHTML = '';
  const actions = document.createElement('div');
  actions.className = 'svi-actions';
  actions.innerHTML = '<button type="button" class="chip go" data-act="fit">Fit</button><button type="button" class="chip" data-act="reset">Reset to fit</button><button type="button" class="chip" data-act="guess">Start again</button><span class="muted small svi-valid">valid: b ≥ 0, −1 ≤ ρ ≤ 1, σ > 0, and a + bσ√(1 − ρ²) ≥ 0 (no negative variance)</span>';
  f.appendChild(actions);
  f.insertAdjacentHTML('beforeend', '<p class="fig-caption svi-how">Fit searches from where you left m and σ (Nelder–Mead), and for each pair solves a, b and ρ exactly by weighted least squares on total variance (weights: 1 / the bid–ask width in vol).</p>');
  const ctl = document.createElement('div');
  ctl.className = 'controls';
  f.appendChild(ctl);
  f.insertAdjacentHTML('beforeend', '<div class="readouts svi-read"></div>');
  sviChart = new VChart(f, { aria: 'Bid-ask implied vols of the selected expiry and the SVI curve' });
  sviCtl = { mount: ctl, actions, e: null };
  $$('[data-act]', actions).forEach((btn) => btn.addEventListener('click', () => {
    const r2 = fitOf(S.sel);
    if (!r2 || !r2.p) return;
    sviCtl.note = '';
    if (btn.dataset.act === 'fit') searchSvi(r2);
    else if (btn.dataset.act === 'reset') animateSvi(r2.p, 0);
    else animateSvi(firstGuess(r2), CHANGE_MS);
  }));
}
function setSviControls(r, p) {
  const R = sviRanges(r);
  sviCtl.st = { a: p[0], b: p[1], rho: p[2], m: p[3], sigma: p[4] };
  sviCtl.mount.innerHTML = '';
  sviCtl.row = controlRow(sviCtl.mount, PARAMS.map((q) => ({ ...q, min: R[q.key][0], max: R[q.key][1], step: R[q.key][2], unit: '' })), sviCtl.st, () => { sviCtl.note = ''; paintSvi(0); });
  for (const q of PARAMS) sviCtl.row.set(q.key, { value: roundTo(sviCtl.st[q.key], R[q.key][2] / 10) });
}
// Fit, live: Nelder-Mead from the reader's m and sigma, each iteration's best shown in turn
// (a, b and rho are exact for each m and sigma); if this one search ends above the four-start
// fit (another local minimum), the sliders then move on to the fit.
function searchSvi(r) {
  const st = sviCtl.st;
  const { path, f, best } = V.sviSearch(r.F, st.m, st.sigma);
  const worse = f > best([r.p[3], Math.sqrt(r.p[4])]) * (1 + 1e-9) + 1e-15;
  const frames = path.length <= 45 ? path : d3.range(45).map((j) => path[Math.round(j * (path.length - 1) / 44)]);
  const R = sviRanges(r);
  cancelAnimationFrame(sviCtl.raf);
  const t0 = performance.now(), ms = 1200;
  const stepFn = (now) => {
    const t = Math.min(1, Math.max(0, now - t0) / ms); // a frame can start before t0
    const q = frames[Math.min(frames.length - 1, Math.floor(d3.easeCubicOut(t) * frames.length))];
    PARAMS.forEach((p, j) => { sviCtl.st[p.key] = q[j]; sviCtl.row.set(p.key, { value: roundTo(q[j], R[p.key][2] / 10) }); });
    const end = path[path.length - 1];
    const apart = end.some((v, j) => Math.abs(v - r.p[j]) > 1e-6 * (1 + Math.abs(r.p[j])));
    const steps = `Nelder–Mead: ${plural(path.length, 'step', 'steps')} from your m and σ`;
    if (t < 1) { sviCtl.note = steps; paintSvi(0); sviCtl.raf = requestAnimationFrame(stepFn); return; }
    sviCtl.note = `${steps}; ${!apart ? 'the same minimum as the fit' : worse ? 'it stopped in a shallower minimum, so the fit (four starting points) takes over' : 'as deep as the fit, a hair away along a flat valley: the sliders settle on the fit'}`;
    if (apart) { paintSvi(0); sviCtl.wait = setTimeout(() => { if (sviCtl.e === r.e) animateSvi(r.p, CHANGE_MS); }, 250); } else animateSvi(r.p, 0);
  };
  sviCtl.raf = requestAnimationFrame(stepFn);
}
function animateSvi(target, ms) {
  const r0 = fitOf(S.sel);
  if (!r0 || !r0.p) return;
  const from = PARAMS.map((q) => sviCtl.st[q.key]);
  const R = sviRanges(r0);
  cancelAnimationFrame(sviCtl.raf);
  const t0 = performance.now();
  const stepFn = (now) => {
    const t = ms ? Math.min(1, Math.max(0, now - t0) / ms) : 1;
    const e = d3.easeCubicOut(t);
    PARAMS.forEach((q, j) => { const v = from[j] + e * (target[j] - from[j]); sviCtl.row.set(q.key, { value: t === 1 ? roundTo(target[j], R[q.key][2] / 10) : +v.toPrecision(5) }); sviCtl.st[q.key] = t === 1 ? target[j] : v; });
    paintSvi(0);
    if (t < 1) sviCtl.raf = requestAnimationFrame(stepFn);
  };
  sviCtl.raf = requestAnimationFrame(stepFn);
}
function paintSvi(dur) {
  const r = fitOf(S.sel);
  if (!r || !r.p || r.e !== sviCtl.e) return; // the expiry changed under an animation
  const F = r.F, tau = r.tau;
  const p = PARAMS.map((q) => sviCtl.st[q.key]);
  // Shown: about 4.5 standard deviations below the money, 3 above (the fit uses every quote)
  const sd = Math.max(atmOf(r.e), 0.08) * Math.sqrt(Math.max(tau, 3 / 365));
  const kl = Math.max(F.k[0], -4.5 * sd), kh = Math.min(F.k[F.k.length - 1], 3 * sd);
  const ks = d3.range(kl, kh + 1e-12, (kh - kl) / 300);
  const curve = ks.map((k) => { const w = V.sviW(p, k); return [k, w > 0 ? Math.sqrt(w / tau) : NaN]; });
  const fitted = ks.map((k) => [k, Math.sqrt(Math.max(V.sviW(r.p, k), 0) / tau)]);
  const st = V.fitStats(p, F);
  const minvar = p[0] + p[1] * p[4] * Math.sqrt(Math.max(0, 1 - p[2] * p[2]));
  const bars = F.idx.map((i, j) => (F.k[j] < kl || F.k[j] > kh ? null : { key: i, j, x: F.k[j], y0: F.bid[j], y1: F.ask[j], color: colorOf(i), opacity: 0.55,
    tip: tipHTML(`${typeName(i)} ${kFmt(S.Q.K[i])} · k ${sg(F.k[j])}`, [[colorOf(i), 'ask vol', pct(F.ask[j], 2)], [colorOf(i), 'mid vol', pct(F.mid[j], 2)], [colorOf(i), 'bid vol', pct(F.bid[j], 2)], [COL.accent, 'SVI', pct(Math.sqrt(Math.max(V.sviW(p, F.k[j]), 0) / tau), 2)]]) })).filter(Boolean);
  const same = p.every((v, j) => Math.abs(v - r.p[j]) < 1e-9);
  sviChart.render({
    x: { domain: [kl, kh], title: 'log-moneyness k = ln(K/F)', format: d3.format('.2f') },
    y: { domain: [0, Math.min(3, d3.max(bars, (d) => d.y1) * 1.08)], title: 'implied vol, %', format: pctAxis },
    layers: [
      { kind: 'bars', id: 'ba', items: bars, width: 2 },
      { kind: 'dots', id: 'mid', items: bars.map((d) => ({ key: d.key, x: d.x, y: F.mid[d.j], r: 1.6, color: d.color })) },
      { kind: 'line', id: 'fit', points: same ? [] : fitted, color: COL.ink, width: 1.25, dash: '4 3', opacity: 0.75 },
      { kind: 'line', id: 'svi', points: curve, color: COL.accent, width: 2.5 },
    ],
    markers: [{ id: 'atm', axis: 'x', value: 0, label: 'at the money', cls: 'strike' }],
  }, dur);
  $('.svi-read', sviChart.box.parentNode).innerHTML = `${sviCtl.note ? `<span>${sviCtl.note}</span>` : ''}<span>RMSE <b>${volPts(st.rmse)}</b> vol pts</span><span>inside the bid–ask <b>${Math.round(100 * st.inside)}%</b> of ${int(F.k.length)} quotes</span>${minvar < 0 ? '<span style="color:var(--neg)">negative variance somewhere: not a valid smile</span>' : ''}${same ? '<span>= the fit</span>' : `<span class="muted">dashed black: the fit (RMSE ${volPts(r.rmse)})</span>`}`;
}
function sviTable() {
  const f = figure('svi-table');
  const rows = S.R.svi;
  f.innerHTML = `<div class="table-wrap"><table class="svi-table"><colgroup><col style="width:28%"><col span="5" style="width:9.4%"><col style="width:12%"><col style="width:13%"></colgroup>
  <thead><tr><th>expiry</th><th>a</th><th>b</th><th>ρ</th><th>m</th><th>σ</th><th>RMSE, vol pts</th><th>inside bid–ask</th></tr></thead><tbody>
  ${rows.map((r) => { const x = S.Q.expiries[r.e]; if (!r.p) return `<tr data-e="${r.e}"><td>${expiryLabel(x)}</td><td colspan="7" class="muted" style="text-align:left">not fitted: ${r.reason}</td></tr>`;
    return `<tr data-e="${r.e}"${r.e === S.sel ? ' class="current"' : ''}><td>${expiryLabel(x)}</td>${r.p.map((v) => `<td>${param(v)}</td>`).join('')}<td>${volPts(r.rmse)}</td><td>${Math.round(100 * r.inside)}%</td></tr>`; }).join('')}
  </tbody></table></div><p class="fig-caption">Every expiry shown, fitted the same way; click a row to show it above.${rows.some((r) => r.p && Math.abs(r.p[2]) > 0.9999) ? ' ρ = ±1: the fit presses against SVI\'s bound |ρ| ≤ 1 (one wing as steep as SVI allows, the other flat); a = 0 then keeps the variance at or above zero.' : ''}</p>`;
  $$('tbody tr', f).forEach((tr) => tr.addEventListener('click', () => selectExpiry(+tr.dataset.e)));
}
STEPS[5] = (dur) => {
  const f = figure('svi');
  const r = fitOf(S.sel);
  sviTable();
  if (!r || !r.p) {
    sviChart = null;
    plain(f, `${expiryLabel(sel())} is not fitted: ${r ? r.reason : 'not among the expiries shown'}. An SVI fit needs at least ${V.MIN_FIT} quotes with a bid and an ask vol.`);
    notice('svi', `Pick an expiry with enough quotes to see the fit.`);
    return;
  }
  if (!sviChart) buildSvi(f, r);
  expiryNote(f);
  if (sviCtl.e !== r.e || sviCtl.day !== S.day.date) { cancelAnimationFrame(sviCtl.raf); clearTimeout(sviCtl.wait); sviCtl.note = ''; sviCtl.e = r.e; sviCtl.day = S.day.date; setSviControls(r, firstGuess(r)); }
  paintSvi(dur);
  notice('svi', `Five numbers reproduce ${int(r.n)} quotes: the fit sits inside the bid–ask for ${Math.round(100 * r.inside)}% of them, with an error of ${volPts(r.rmse)} vol points.<span class="muted"> (The fit's numbers; the sliders start from a rough first guess.)</span>`);
};
SELECTED.add(5);

// ---------------------------------------------------------------------------
// Step 7: arbitrage checks

let arbCtl, densChart, gChart, calChart;
const DENS_SCALE = 100; // density shown per 100 index points
STEPS[6] = (dur) => {
  const A = S.R.arbitrage, key = S.ui.arb === 'af' ? 'pa' : 'p';
  const sw = figure('arb-switch');
  if (!arbCtl) {
    arbCtl = chips(sw, [{ k: 'p', label: 'raw fit', on: key === 'p' }, { k: 'pa', label: 'arbitrage-free fit', on: key === 'pa' }], (k) => { S.ui.arb = k === 'pa' ? 'af' : 'raw'; STEPS[6](CHANGE_MS); });
    sw.insertAdjacentHTML('beforeend', '<div class="readouts arb-read"></div>');
  }
  $$('button', arbCtl).forEach((b) => setChip(b, b.dataset.k === key));
  const line = (lab, a) => `<span>${lab}: butterfly <b>${plural(a.butterfly.length, 'expiry', 'expiries')}</b>, calendar <b>${plural(a.calendar.length, 'crossing', 'crossings')}</b>, RMSE <b>${volPts(a.rmse, 3)}</b> vol pts</span>`;
  $('.arb-read', sw).innerHTML = line('raw fit', A.raw) + line('arbitrage-free fit', A.af);
  const r = fitOf(S.sel);
  const fitted = S.R.svi.filter((q) => q[key]);
  // Butterfly: densities of the selected expiry
  const fd = figure('density'), fg = figure('g');
  let dips = 0;
  if (!r || !r.p) {
    densChart = gChart = null;
    plain(fd, `${expiryLabel(sel())} is not fitted, so it has no fitted density.`);
    fg.innerHTML = '';
  } else {
    if (!densChart) {
      fd.insertAdjacentHTML('afterbegin', legendHTML([['sw-raw', 'from raw mids, by finite differences'], ['sw-fit', 'from the fit'], ['sw-neg', 'below zero']]));
      densChart = new VChart(fd, { height: 300, aria: 'Risk-neutral density of the selected expiry: from raw quotes and from the fit' });
      gChart = new VChart(fg, { height: 200, aria: "Gatheral's g(k) of the fit" });
    }
    expiryNote(fd);
    const p = S.R.parity.get(r.e), rec = S.R.smiles.list.find((q) => q.e === r.e);
    const rd = V.rawDensity(S.Q, S.R.iv, S.R.parity, rec);
    dips = rd.dips;
    bflyNote(fd, rd);
    const F = p.F, k0 = r.grid[0], k1 = r.grid[1];
    const Ks = d3.range(0, 301).map((j) => F * Math.exp(k0 + (k1 - k0) * j / 300));
    const fitD = Ks.map((K) => [K, DENS_SCALE * V.sviDensity(r[key], Math.log(K / F), F)]);
    const raw = rd.K.map((K, j) => [K, DENS_SCALE * rd.density[j]]);
    const neg = raw.map(([K, v]) => [K, Math.min(v, 0)]);
    const yv = [...raw.map((q) => q[1]), ...fitD.map((q) => q[1])].filter(Number.isFinite);
    const hiY = d3.quantile(yv.slice().sort(d3.ascending), 0.995) * 1.15, loY = Math.min(0, d3.min(yv)) * 1.15;
    densChart.render({
      x: { domain: [Ks[0], Ks[300]], title: 'index level at expiry (strike)', format: kFmt },
      y: { domain: [loY, hiY], title: 'probability per 100 points' },
      layers: [
        { kind: 'area', id: 'neg', points: neg, base: 0, color: COL.neg, fillOpacity: 0.35 },
        { kind: 'line', id: 'raw', points: raw, color: COL.muted, width: 1.25, tip: (q) => tipHTML(`Strike ${kFmt(Math.round(q[0]))} · per 100 points`, [[COL.muted, 'raw density', sg(q[1], 4)]]) },
        { kind: 'line', id: 'fit', points: fitD, color: COL.accent, width: 2.5, tip: (q) => tipHTML(`Strike ${kFmt(Math.round(q[0]))} · per 100 points`, [[COL.accent, 'fitted density', sg(q[1], 4)]]) },
        { kind: 'dots', id: 'dips', items: raw.filter((q) => q[1] < 0).map((q) => ({ key: q[0], x: q[0], y: q[1], r: 3, color: COL.neg, tip: tipHTML(`Strike ${kFmt(Math.round(q[0]))} · per 100 points`, [[COL.neg, 'raw density', `${sg(q[1], 4)}: below zero`]]) })) },
      ],
      markers: [{ id: 'F', axis: 'x', value: F, label: 'F', cls: 'strike' }],
    }, dur);
    const G = V.gridOf(r).map((k) => [k, V.gFn(r[key], k)]);
    const gv = G.map((q) => q[1]);
    gChart.render({
      x: { domain: [k0, k1], title: 'log-moneyness k', format: d3.format('.2f') },
      y: { domain: [Math.min(0, d3.min(gv)) * 1.1, d3.max(gv) * 1.1], title: 'g(k), must stay ≥ 0' },
      layers: [
        { kind: 'area', id: 'neg', points: G.map(([k, v]) => [k, Math.min(v, 0)]), base: 0, color: COL.neg, fillOpacity: 0.35 },
        { kind: 'line', id: 'g', points: G, color: COL.accent, width: 2, tip: (q) => tipHTML(`k ${sg(q[0])}`, [[COL.accent, 'g(k)', sg(q[1], 4)]]) },
      ],
    }, dur);
  }
  // Calendar: total variance of every fitted expiry, crossings circled
  const fc = figure('calendar');
  if (!calChart) {
    fc.innerHTML = '<div class="legend-row cal-legend"></div>';
    calChart = new VChart(fc, { height: 380, aria: 'Total variance of every shown expiry against log-moneyness; crossings circled' });
  }
  const days = fitted.map((q) => q.tau * 365);
  const dlo = Math.max(0.5, d3.min(days)), dhi = d3.max(days);
  const viol = (key === 'pa' ? A.af : A.raw).calendar;
  const leg = $('.cal-legend', fc);
  leg.replaceChildren(colorBar(dlo, dhi, 'maturity', [dayFmt(Math.round(dlo)), dayFmt(Math.round(dhi))], (t) => d3.interpolateViridis(0.85 * t)));
  leg.insertAdjacentHTML('beforeend', `<span><i class="sw-ring"></i>${plural(viol.length, 'crossing', 'crossings')} between neighbours</span><span>log scale</span>`);
  const layers = fitted.map((q) => {
    const x = S.Q.expiries[q.e], c = matColor(q.tau * 365, dlo, dhi);
    return { kind: 'line', id: `w${x.date}${x.root}`, group: q.e, color: c, width: q.e === S.sel ? 2.5 : 1.5, points: V.gridOf(q).filter((_, j) => j % 2 === 0).map((k) => [k, V.sviW(q[key], k)]),
      tip: (pt) => tipHTML(expiryLabel(x), [[c, 'k', sg(pt[0])], [c, 'total variance w', pt[1].toFixed(5)], [null, 'implied vol', pct(Math.sqrt(pt[1] / q.tau), 2)]]) };
  });
  const rings = [];
  viol.forEach((v, j) => {
    const q = S.R.svi.find((z) => z.e === v.e);
    for (const k of [v.k0, v.k1]) rings.push({ key: `${j}-${k}`, x: k, y: V.sviW(q[key], k), r: 7, color: COL.neg, tip: tipHTML('Calendar crossing', [[COL.neg, 'later expiry', expiryLabel(S.Q.expiries[v.e])], [COL.neg, 'below', expiryLabel(S.Q.expiries[v.prev])], [null, 'from k', sg(v.k0)], [null, 'to k', sg(v.k1)]]) });
  });
  const all = layers.flatMap((l) => l.points.map((q) => q[0]));
  const ws = layers.flatMap((l) => l.points.map((q) => q[1])).filter((w) => w > 0);
  calChart.render({
    x: { domain: [Math.max(-1.2, d3.min(all)), Math.min(0.6, d3.max(all))], title: 'log-moneyness k = ln(K/F)', format: d3.format('.1f') },
    y: { domain: [Math.max(1e-5, d3.min(ws) * 0.8), d3.max(ws) * 1.25], log: true, ticks: [1e-4, 1e-3, 1e-2, 1e-1, 1], format: (v) => (v >= 0.01 ? String(v) : v.toExponential(0)), title: 'total variance w = σ²τ' },
    layers: [...layers, { kind: 'rings', id: 'x', items: rings }],
  }, dur);
  const cost = 100 * (A.af.rmse - A.raw.rmse);
  const c = A.raw.calendar.length;
  const dipText = dips ? `The density from raw quotes dips below zero ${plural(dips, 'time', 'times')}; the fitted one never does.` : 'The density from raw quotes never dips below zero on this expiry, and the fitted one never does either.';
  const crossText = !c ? 'The raw fits never cross across expiries: the arbitrage-free fit is the raw fit.'
    : cost >= 0.0005 ? `The raw fits cross ${plural(c, 'time', 'times')} across expiries; the arbitrage-free fit removes every crossing for ${cost.toFixed(3)} vol points of extra error.`
    : `The raw fits cross ${plural(c, 'time', 'times')} across expiries; the arbitrage-free fit removes every crossing at no extra error${cost < -0.0005 ? ` (it even falls, by ${(-cost).toFixed(3)} vol points: the fits minimise a weighted error, this is the plain one)` : ''}.`;
  notice('arbitrage', `${dipText} ${crossText}${A.af.calendar.length || A.af.butterfly.length ? ` <span style="color:var(--neg)">(${A.af.calendar.length + A.af.butterfly.length} left: see step 8.)</span>` : ''}<span class="muted"> (Densities of the expiry set in the bar; the checks run where the market quotes.)</span>`);
};
SELECTED.add(6);

// The deepest dip as a trade: the butterfly on its three strikes (all calls or all puts), at
// mid prices and at the prices one can trade (the asks to buy, the bids to sell).
function bflyNote(fd, rd) {
  const Q = S.Q;
  let best = null;
  for (let j = 1; j + 1 < rd.pts.length; j++) {
    const [i1, i2, i3] = [rd.pts[j - 1], rd.pts[j], rd.pts[j + 1]];
    if (Q.call[i1] !== Q.call[i2] || Q.call[i2] !== Q.call[i3]) continue;
    const lam = (Q.K[i3] - Q.K[i2]) / (Q.K[i3] - Q.K[i1]);
    const atMid = lam * midOf(i1) - midOf(i2) + (1 - lam) * midOf(i3);
    if (atMid < 0 && (!best || atMid < best.atMid)) best = { i1, i2, i3, lam, atMid, atTrade: lam * Q.ask[i1] - Q.bid[i2] + (1 - lam) * Q.ask[i3] };
  }
  let n = fd.querySelector('.bfly');
  if (!n) { n = document.createElement('p'); n.className = 'fig-caption bfly'; fd.appendChild(n); }
  if (!best) { n.textContent = 'No butterfly of three neighbouring strikes costs less than nothing at mid prices here.'; return; }
  const w = (x) => +(2 * x).toFixed(2);
  const type = Q.call[best.i2] ? 'call' : 'put';
  n.innerHTML = `The deepest dip as a trade: buy ${w(best.lam)} ${type}${w(best.lam) === 1 ? '' : 's'} at ${kFmt(Q.K[best.i1])}, sell 2 at ${kFmt(Q.K[best.i2])}, buy ${w(1 - best.lam)} at ${kFmt(Q.K[best.i3])}. At mid prices it pays you ${pts(-2 * best.atMid)} points to hold a position that can never lose: a free lunch on paper. At the prices you can trade (the asks to buy, the bids to sell) it costs ${pts(2 * best.atTrade)} points: no free lunch.`;
}

// ---------------------------------------------------------------------------
// Step 8: the surface (3D, or a map with contour lines)

const T_LO = Math.sqrt(V.SURF_T[0]), T_HI = Math.sqrt(V.SURF_T[V.SURF_T.length - 1]);
const tPos = (T) => (Math.sqrt(T) - T_LO) / (T_HI - T_LO);
const mPos = (m) => (m - V.SURF_M[0]) / (V.SURF_M[V.SURF_M.length - 1] - V.SURF_M[0]);
const M_TICKS = [0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3].map((m) => [m, `${Math.round(100 * m)}%`]);
const T_TICKS = [[7, '7d'], [30, '1m'], [91, '3m'], [182, '6m'], [365, '1y'], [730, '2y']].map(([d, l]) => [d / 365, l]);
const viridis = (t) => d3.interpolateViridis(t);
const volFmt = (v) => `${Math.round(100 * v)}%`;
function surfaceTip(z, kind) {
  return ({ i, j, value }) => {
    const T = V.SURF_T[j], m = V.SURF_M[i];
    return tipHTML(`${fmtDays(T)} · strike ${Math.round(1000 * m) / 10}% of the forward`, [[viridis(0.5), kind, Number.isFinite(value) ? pct(value, 2) : 'not defined here']]);
  };
}
function quotePoints() {
  const IV = S.R.iv, out = [];
  for (const r of S.R.smiles.list) for (const i of r.idx) {
    const m = Math.exp(IV.k[i]);
    if (m < 0.7 || m > 1.3 || r.tau < V.SURF_T[0] || r.tau > V.SURF_T[V.SURF_T.length - 1]) continue;
    out.push({ fx: mPos(m), fy: tPos(r.tau), z: IV.mid[i] });
  }
  return out;
}
// The selected expiry's smile along the surface (implied or local), if its maturity is shown
function selectedLine(kind) {
  const r = fitOf(S.sel);
  if (!r || !r.pa || r.tau < V.SURF_T[0] || r.tau > V.SURF_T[V.SURF_T.length - 1]) return null;
  const ks = d3.range(0, 121).map((j) => Math.log(0.7 + 0.005 * j));
  return V.sliceAt(S.R.svi, r.tau, ks).map((q) => ({ fx: mPos(Math.exp(q.k)), fy: tPos(r.tau), z: q[kind] }));
}
function surfaceLegend(mount, lo, hi, label) {
  mount.replaceChildren(colorBar(lo, hi, label, [volFmt(lo), volFmt(hi)], viridis));
}
let surfCtl;
STEPS[7] = (dur) => {
  const f = figure('surface');
  const Z = S.R.surface;
  if (!Z) { surfCtl = null; plain(f, 'No expiry is fitted, so there is no surface: keep more quotes in step 2.'); return; }
  if (!surfCtl) {
    f.innerHTML = '';
    const ch = chips(f, [{ k: 'quotes', label: 'market quotes', on: S.ui.quotes }, { k: 'grid', label: 'grid lines', on: S.ui.grid }, { k: '3d', label: '3D', on: S.ui.view === '3d' }, { k: 'map', label: 'map', on: S.ui.view === 'map' }], (k) => {
      if (k === 'quotes') S.ui.quotes = !S.ui.quotes;
      else if (k === 'grid') S.ui.grid = !S.ui.grid;
      else S.ui.view = k;
      STEPS[7](0);
    });
    $$('button', ch)[2].classList.add('group');
    const leg = document.createElement('div');
    leg.className = 'legend-row';
    f.appendChild(leg);
    const box3 = document.createElement('div');
    const boxMap = document.createElement('div');
    f.append(box3, boxMap);
    const s3 = new Surface3D(box3, { color: viridis, x: { title: 'moneyness, % of forward', ticks: M_TICKS }, y: { title: 'maturity', ticks: T_TICKS }, z: { title: 'implied volatility, %', format: volFmt }, tip: surfaceTip(null, 'implied vol'), aria: 'The implied-volatility surface in 3D: moneyness, maturity, implied vol' });
    surfCtl = { ch, leg, box3, boxMap, s3 };
  }
  const { ch, leg, box3, boxMap, s3 } = surfCtl;
  $$('button', ch).forEach((b) => setChip(b, b.dataset.k === 'quotes' ? S.ui.quotes : b.dataset.k === 'grid' ? S.ui.grid : S.ui.view === b.dataset.k));
  const vals = Z.flat().filter(Number.isFinite);
  const lo = Math.floor(20 * d3.min(vals)) / 20, hi = Math.ceil(20 * d3.max(vals)) / 20;
  surfaceLegend(leg, lo, hi, 'implied vol');
  leg.insertAdjacentHTML('beforeend', `<span>${S.ui.view === '3d' ? `maturity on a square-root scale; the black line: ${expiryLabel(sel())}, the smile of steps 4 to 6` : `contour lines every ${(mapZ = Z, +(100 * mapStep()).toFixed(1))} vol points; maturity on a square-root scale`}</span>`);
  box3.hidden = S.ui.view !== '3d';
  boxMap.hidden = S.ui.view !== 'map';
  s3.showGrid = S.ui.grid;
  s3.showPoints = S.ui.quotes;
  s3.line = selectedLine('iv');
  s3.lineColor = COL.ink;
  s3.setData({ xs: V.SURF_M, ys: V.SURF_T, z: Z, zDomain: [lo, hi], xPos: mPos, yPos: tPos, points: quotePoints() }, dur >= DAY_MS ? DAY_MS : 0);
  if (S.ui.view === 'map') drawMap(boxMap, Z, lo, hi);
  const sl = V.slicesOf(S.R.svi);
  const v1m = Math.sqrt(V.wAt(sl, 0, 30 / 365)[0] / (30 / 365));
  const q1m = S.R.smiles.v1m, gap = 100 * (v1m - q1m);
  const fromQuotes = Number.isFinite(q1m) ? `<span class="muted"> (From the fitted surface; from the quotes, step 5 reads ${(100 * q1m).toFixed(1)}%${Math.abs(gap) >= 1 ? `: on this day the fits miss the money by ${Math.abs(gap).toFixed(1)} vol points, the price of five numbers per expiry` : ''}.)</span>` : '';
  notice('surface', `${S.dayKey === 'stress' ? 'Very high everywhere, the short end above the long end, and the smirk steepest at the shortest expiries.' : 'Low and gently rising with maturity, with the smirk at every expiry.'} At-the-money one-month volatility: ${(100 * v1m).toFixed(1)}%.${fromQuotes}`);
};

// Contour spacing: about twelve lines across the middle 90% of the surface's values
let mapZ = null;
SELECTED.add(7);
const mapStep = () => {
  const v = mapZ.flat().filter(Number.isFinite).sort(d3.ascending);
  const span = (d3.quantile(v, 0.95) - d3.quantile(v, 0.05)) / 12;
  return [0.01, 0.02, 0.025, 0.05, 0.1].find((x) => x >= span) || 0.1;
};
function drawMap(box, Z, lo, hi) {
  const W = box.clientWidth || 1000, H = 440, m = { top: 40, right: 16, bottom: 56, left: 64 };
  const iw = W - m.left - m.right, ih = H - m.top - m.bottom;
  const nx = V.SURF_M.length, ny = V.SURF_T.length;
  const X = (gx) => m.left + (gx / (nx - 1)) * iw, Y = (gy) => m.top + (1 - gy / (ny - 1)) * ih;
  const flat = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) flat.push(Z[j][i]);
  mapZ = Z;
  const stepV = mapStep();
  const levels = d3.range(Math.ceil(lo / stepV) * stepV, hi, stepV);
  const contours = d3.contours().size([nx, ny]).thresholds(levels)(flat);
  const path = d3.geoPath(d3.geoTransform({ point(x, y) { this.stream.point(X(x - 0.5), Y(y - 0.5)); } }));
  const t = (v) => (v - lo) / (hi - lo);
  // The grid as a small image, one pixel per node, stretched with smoothing: a continuous map
  const cv = document.createElement('canvas');
  cv.width = nx; cv.height = ny;
  const cx = cv.getContext('2d'), img = cx.createImageData(nx, ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const c = d3.rgb(viridis(Math.max(0, Math.min(1, t(Z[j][i]))))), o = 4 * ((ny - 1 - j) * nx + i);
    img.data[o] = c.r; img.data[o + 1] = c.g; img.data[o + 2] = c.b; img.data[o + 3] = 255;
  }
  cx.putImageData(img, 0, 0);
  const cells = `<image href="${cv.toDataURL()}" x="${X(-0.5)}" y="${Y(ny - 0.5)}" width="${X(nx - 0.5) - X(-0.5)}" height="${Y(-0.5) - Y(ny - 0.5)}" preserveAspectRatio="none" clip-path="url(#mapclip)" style="image-rendering:auto"/>`;
  // A label on each contour line, at the middle of its longest ring, inside the plot
  const placed = [];
  const labels = contours.map((c) => {
    const rings = c.coordinates.flatMap((poly) => poly).filter((r) => r.length > 8);
    if (!rings.length) return '';
    const ring = rings.reduce((a, b) => (b.length > a.length ? b : a));
    const inner = ring.filter(([gx, gy]) => gx > 1.5 && gx < nx - 2.5 && gy > 1.5 && gy < ny - 2.5).map(([gx, gy]) => [X(gx - 0.5), Y(gy - 0.5)]);
    // the point nearest the middle of the ring that keeps 36px from every label already placed
    const order = d3.range(inner.length).sort((a, b) => Math.abs(a - inner.length / 2) - Math.abs(b - inner.length / 2));
    const k = order.find((q) => placed.every(([x, y]) => Math.hypot(x - inner[q][0], y - inner[q][1]) > 36));
    if (k === undefined) return '';
    placed.push(inner[k]);
    return `<text class="contour-label" x="${inner[k][0].toFixed(1)}" y="${inner[k][1].toFixed(1)}" dy="0.32em" text-anchor="middle">${+(100 * c.value).toFixed(1)}%</text>`;
  }).join('');
  const xt = M_TICKS.map(([v, l]) => { const x = m.left + mPos(v) * iw; return `<g class="tick" transform="translate(${x},${m.top + ih})"><line y2="4" stroke="#E4E4E0"/><text y="17" text-anchor="middle">${l}</text></g>`; }).join('');
  const yt = T_TICKS.map(([v, l]) => { const y = m.top + (1 - tPos(v)) * ih; return `<g class="tick" transform="translate(${m.left},${y})"><line x2="-4" stroke="#E4E4E0"/><text x="-8" dy="0.32em" text-anchor="end">${l}</text></g>`; }).join('');
  box.innerHTML = `<div class="plot"><svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="The implied-volatility surface as a map with contour lines">${cells}
    <defs><clipPath id="mapclip"><rect x="${X(0)}" y="${Y(ny - 1)}" width="${X(nx - 1) - X(0)}" height="${Y(0) - Y(ny - 1)}"/></clipPath></defs>
    ${S.ui.grid ? `<g stroke="rgba(250,250,248,0.18)" stroke-width="0.5">${d3.range(nx).map((i) => `<line x1="${X(i)}" x2="${X(i)}" y1="${Y(0)}" y2="${Y(ny - 1)}"/>`).join('')}${d3.range(ny).map((j) => `<line x1="${X(0)}" x2="${X(nx - 1)}" y1="${Y(j)}" y2="${Y(j)}"/>`).join('')}</g>` : ''}
    <g fill="none" stroke="rgba(17,17,17,0.55)" stroke-width="1" clip-path="url(#mapclip)">${contours.map((c) => path(c)).filter(Boolean).map((d) => `<path d="${d}"/>`).join('')}</g>
    ${S.ui.quotes ? `<g fill="rgba(17,17,17,0.8)">${quotePoints().map((q) => `<circle cx="${(m.left + q.fx * iw).toFixed(1)}" cy="${(m.top + (1 - q.fy) * ih).toFixed(1)}" r="1.3"/>`).join('')}</g>` : ''}<g>${labels}</g>
    <g class="axis">${xt}${yt}</g></svg><div class="tip"></div>
    <div class="axis-title" style="left:${m.left - 40}px;top:${m.top - 17}px;transform:translateY(-100%)">maturity (square-root scale)</div>
    <div class="axis-title" style="right:${m.right}px;top:${m.top + ih + 33}px">moneyness, % of forward</div></div>`;
  const svg = $('svg', box), tip = $('.tip', box);
  svg.addEventListener('pointermove', (e) => {
    const bx = svg.getBoundingClientRect();
    const px = e.clientX - bx.left, py = e.clientY - bx.top;
    const i = Math.round((px - m.left) / iw * (nx - 1)), j = Math.round((1 - (py - m.top) / ih) * (ny - 1));
    if (i < 0 || i >= nx || j < 0 || j >= ny) { tip.classList.remove('show'); return; }
    tip.innerHTML = surfaceTip(null, 'implied vol')({ i, j, value: Z[j][i] });
    tip.style.left = `${px < W / 2 ? px + 14 : px - 14 - tip.offsetWidth}px`;
    tip.style.top = `${m.top + 8}px`;
    tip.classList.add('show');
  });
  svg.addEventListener('pointerleave', () => tip.classList.remove('show'));
}

// ---------------------------------------------------------------------------
// Step 9: local volatility

let localCtl, sliceChart;
function localDomain() {
  const iv = S.R.surface.flat().filter(Number.isFinite), lv = S.R.localVol.flat().filter(Number.isFinite).sort(d3.ascending);
  const lo = Math.floor(20 * Math.min(d3.min(iv), d3.quantile(lv, 0.01))) / 20;
  const hi = Math.ceil(20 * Math.max(d3.max(iv), d3.quantile(lv, 0.97))) / 20;
  return [Math.max(0, lo), hi];
}
STEPS[8] = (dur) => {
  const f = figure('local');
  if (!S.R.surface) { localCtl = null; plain(f, 'No surface, so no local volatility: keep more quotes in step 2.'); return; }
  if (!localCtl) {
    f.innerHTML = '';
    const ch = chips(f, [{ k: 'implied', label: 'implied', on: S.ui.local === 'implied' }, { k: 'local', label: 'local', on: S.ui.local === 'local' }, { k: 'both', label: 'side by side', on: S.ui.local === 'both' }], (k) => { S.ui.local = k; STEPS[8](CHANGE_MS); });
    const leg = document.createElement('div');
    leg.className = 'legend-row';
    f.appendChild(leg);
    const pair = document.createElement('div');
    f.appendChild(pair);
    const one = document.createElement('div'), two = document.createElement('div');
    pair.append(one, two);
    const opts = (z) => ({ color: viridis, x: { title: 'moneyness, % of forward', ticks: M_TICKS }, y: { title: 'maturity', ticks: T_TICKS }, z: { title: z, format: volFmt }, tip: surfaceTip(null, z.split(',')[0]), aria: `The ${z.split(',')[0]} surface in 3D` });
    localCtl = { ch, leg, pair, a: new Surface3D(one, opts('local volatility, %')), b: new Surface3D(two, opts('implied volatility, %')) };
    localCtl.a.o.tip = surfaceTip(null, 'local vol');
    localCtl.b.o.tip = surfaceTip(null, 'implied vol');
    // Side by side, the two views turn together; one hint for both
    localCtl.a.onView = (v) => { if (S.ui.local === 'both') localCtl.b.setView(v); };
    localCtl.b.onView = (v) => { if (S.ui.local === 'both') localCtl.a.setView(v); };
    localCtl.b.hint.hidden = true;
  }
  const { ch, leg, pair, a, b } = localCtl;
  $$('button', ch).forEach((x) => setChip(x, x.dataset.k === S.ui.local));
  const dom = localDomain();
  surfaceLegend(leg, dom[0], dom[1], 'volatility');
  leg.insertAdjacentHTML('beforeend', `<span>the same colours for both; local vol above ${volFmt(dom[1])} is drawn at the top of the scale; the black line: ${expiryLabel(sel())}</span>`);
  if (!f.querySelector('.terraces')) f.insertAdjacentHTML('beforeend', '<p class="fig-caption terraces">Local vol is drawn where the market quotes: outside, its derivatives would come from the extrapolated wings of the fits. Its terraces along maturity are real: total variance is linear in time between two expiries, so ∂w/∂T is constant between them and jumps at each one.</p>');
  const both = S.ui.local === 'both';
  pair.className = both ? 'surface-pair' : '';
  b.el.parentNode.hidden = !both;
  const showLocal = S.ui.local !== 'implied';
  a.o.z.title = showLocal ? 'local volatility, %' : 'implied volatility, %';
  a.o.tip = surfaceTip(null, showLocal ? 'local vol' : 'implied vol');
  const base = { xs: V.SURF_M, ys: V.SURF_T, zDomain: dom, xPos: mPos, yPos: tPos };
  a.line = selectedLine(showLocal ? 'lv' : 'iv'); a.lineColor = COL.ink;
  b.line = selectedLine('iv'); b.lineColor = COL.ink;
  a.setData({ ...base, z: showLocal ? S.R.localVol : S.R.surface }, dur ? DAY_MS : 0);
  if (both) { b.setData({ ...base, z: S.R.surface }, 0); a.setView(b.view); }
  // The slice at the selected expiry
  const g = figure('local-slice');
  if (!sliceChart) sliceChart = new VChart(g, { height: 300, aria: 'Implied and local smiles at the selected expiry' });
  const r = fitOf(S.sel);
  const T = r && r.pa ? r.tau : 30 / 365;
  const ks = d3.range(0, 121).map((j) => Math.log(0.7 + 0.005 * j));
  const sl = V.sliceAt(S.R.svi, T, ks);
  const lab = r && r.pa ? expiryLabel(sel()) : '30 days';
  const ivPts = sl.map((q) => [100 * Math.exp(q.k), q.iv]), lvPts = sl.map((q) => [100 * Math.exp(q.k), q.lv]);
  const yv = [...ivPts, ...lvPts].map((q) => q[1]).filter(Number.isFinite).sort(d3.ascending);
  sliceChart.render({
    x: { domain: [70, 130], title: 'moneyness, % of forward', format: (v) => `${v}%` },
    y: { domain: [0, Math.min(d3.quantile(yv, 0.98) * 1.15, 3)], title: `volatility at ${lab}, %`, format: pctAxis },
    layers: [
      { kind: 'line', id: 'iv', points: ivPts, color: COL.ink, width: 2, tip: (q) => tipHTML(`${q[0].toFixed(1)}% of the forward`, [[COL.ink, 'implied', pct(q[1], 2)], [COL.accent, 'local', pct(sl[Math.round((q[0] - 70) / 0.5)]?.lv, 2)]]) },
      { kind: 'line', id: 'lv', points: lvPts, color: COL.accent, width: 2.5, tip: (q) => tipHTML(`${q[0].toFixed(1)}% of the forward`, [[COL.ink, 'implied', pct(sl[Math.round((q[0] - 70) / 0.5)]?.iv, 2)], [COL.accent, 'local', pct(q[1], 2)]]) },
    ],
    markers: [{ id: 'atm', axis: 'x', value: 100, label: 'at the money', cls: 'strike' }],
  }, dur);
  if (!g.querySelector('.legend-row')) g.insertAdjacentHTML('afterbegin', legendHTML([['sw-ink', 'implied'], ['sw-fit', 'local']]));
  const ratio = V.skewRatio(S.R.svi, T);
  notice('local', `Near the money, the local skew is steeper than the implied one (${ratio.toFixed(1)}× here, and twice at very short maturities): the implied smile is an average of the local one over the option's life.<span class="muted"> (Slopes at the money, at ${lab}.)</span>`);
};
SELECTED.add(8);

// ---------------------------------------------------------------------------
// Step 10: your VIX

let vixCtl, stripCharts;
STEPS[9] = (dur) => {
  const f = figure('vix');
  const rule = S.ui.vixRule, res = S.R.vix[rule];
  if (!vixCtl) {
    f.innerHTML = '';
    const ch = chips(f, [{ k: 'cboe', label: "Cboe's strike rule", on: rule === 'cboe' }, { k: 'all', label: 'all cleaned quotes', on: rule === 'all' }], (k) => { S.ui.vixRule = k; STEPS[9](CHANGE_MS); });
    f.insertAdjacentHTML('beforeend', '<div class="vix-result"></div><p class="vix-steps"></p>');
    f.insertAdjacentHTML('beforeend', legendHTML([['sw-put', 'put'], ['sw-call', 'call'], ['sw-ink', 'K₀: the average of the call and the put']]));
    const one = document.createElement('div'), two = document.createElement('div');
    f.append(one, two);
    stripCharts = [new VChart(one, { height: 240, aria: "Each strike's contribution to the near-term variance" }), new VChart(two, { height: 240, aria: "Each strike's contribution to the next-term variance" })];
    vixCtl = { ch };
  }
  $$('button', vixCtl.ch).forEach((x) => setChip(x, x.dataset.k === rule));
  const off = S.day.vix_close;
  if (!res) {
    $('.vix-result', f).innerHTML = `<div class="ours"><span class="k">Your VIX</span><span class="v">n/a</span></div><div><span class="k">Cboe's official close</span><span class="v">${off.toFixed(2)}</span></div>`;
    $('.vix-steps', f).textContent = 'The quotes left after step 2 leave no expiry on one side of 30 days: switch a filter back on.';
    notice('vix', 'No VIX without two expiries around 30 days.');
    return;
  }
  $('.vix-result', f).innerHTML = `<div class="ours"><span class="k">Your VIX</span><span class="v">${res.vix.toFixed(2)}</span></div><div><span class="k">Cboe's official close</span><span class="v">${off.toFixed(2)}</span></div>`;
  const t = (x) => `${expiryLabel(S.Q.expiries[x.e])} (${int(x.T * 525600)} minutes): r ${pct(x.R, 2)}, F ${pts(x.F)}, K₀ ${kFmt(x.K0)}, ${int(x.strip.length)} options, σ² = <b>${x.var.toFixed(5)}</b>`;
  const N1 = res.near.T * 525600, N2 = res.next.T * 525600, N30 = 43200;
  const w1 = (N2 - N30) / (N2 - N1);
  const why = w1 < 0.05 ? ' (the next expiry is almost exactly 30 days away)' : w1 > 0.95 ? ' (the near expiry is almost exactly 30 days away)' : '';
  $('.vix-steps', f).innerHTML = `Near: ${t(res.near)}.<br>Next: ${t(res.next)}.<br>30 days: ${(100 * w1).toFixed(1)}% of the near term's variance and ${(100 * (1 - w1)).toFixed(1)}% of the next term's, by time${why}; √ of the 30-day variance × 100 = <b>${res.vix.toFixed(2)}</b>.`;
  [res.near, res.next].forEach((x, n) => {
    const items = x.strip.map((q) => ({ key: q[0], x: q[0], y0: 0, y1: 1e6 * q[4], color: q[1] === 'P' ? COL.put : q[1] === 'C' ? COL.call : COL.ink,
      tip: tipHTML(`${q[1] === 'PC' ? 'K₀' : q[1] === 'P' ? 'put' : 'call'} ${kFmt(q[0])}`, [[null, 'mid Q', pts(q[2], 3)], [null, 'ΔK', String(q[3])], [null, 'ΔK/K² · eʳᵀ · Q', `${(1e6 * q[4]).toFixed(3)} × 10⁻⁶`]]) }));
    const lo = d3.min(items, (d) => d.x), hi = d3.max(items, (d) => d.x);
    stripCharts[n].render({
      x: { domain: [lo, hi], title: `strike, ${n ? 'next' : 'near'} term: ${fmtDate(S.Q.expiries[x.e].date)}`, format: kFmt },
      y: { domain: [0, d3.max(items, (d) => d.y1) * 1.1], title: 'contribution ΔK/K² · eʳᵀ · Q(K), × 10⁻⁶' },
      layers: [{ kind: 'bars', id: 'c', items, width: Math.max(1.5, Math.min(4, 900 / items.length)) }],
      markers: [{ id: 'F', axis: 'x', value: x.F, label: 'F', cls: 'strike' }],
    }, dur);
  });
  // How much the wings add: strikes more than 10% from the forward
  const wing = [res.near, res.next].map((x) => x.strip.filter((q) => Math.abs(q[0] / x.F - 1) > 0.1).reduce((s2, q) => s2 + q[4], 0) / x.sum);
  const diff = res.vix - off;
  notice('vix', `The difference, ${Math.abs(diff).toFixed(2)} points, comes from the 30 minutes between our 15:45 snapshot and the 16:15 official close, and from the strikes each version includes.<span class="muted"> (Ours is ${diff >= 0 ? 'above' : 'below'} the close. Strikes more than 10% from the forward add ${Math.round(100 * wing[0])}% and ${Math.round(100 * wing[1])}% of the two sums: the wings matter. The other rule gives ${S.R.vix[rule === 'cboe' ? 'all' : 'cboe']?.vix.toFixed(2) ?? 'n/a'}.)</span>`);
};

STEPS.closing = () => {
  setV('sources', `Data: every SPX and SPXW quote of the 15:45 New York snapshot (OPRA consolidated best bid and offer, through Databento), ${fmtDate(S.days.calm.date)} and ${fmtDate(S.days.stress.date)}; VIX closes from FRED (VIXCLS); the 3-month Treasury bill from FRED (DTB3), as a bond-equivalent yield. Step 10 follows Cboe's VIX methodology (version 6.0, February 2026), whose worked example GreekLab's tests reproduce to the printed digit.`);
  setV('closing', `You started from ${int(S.Q.n)} raw quotes and ended with a smooth, arbitrage-free surface, its local volatility, and the VIX. Desks do the same every few seconds. In GreekLab, the <a href="../trade/">Trade section</a> prices every backtest from such a surface, built for every trading day since 2013.`);
};

init();
