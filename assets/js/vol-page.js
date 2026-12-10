// Build a volatility surface from scratch (volatility/surface.html): the page. Loads a day's
// quotes, runs the pipeline of vol.js in a worker (vol-worker.js) from the first stage a
// change affects, and redraws the steps from that stage on. The 3D view is surface3d.js.
// Charts: VChart, the site's chart frame (the Plot class of charts.js: margins, gridlines,
// axis titles, hover readout) with the marks this page needs (bid-ask bars, dots, rings,
// areas, lines), keyed so that a change of day morphs them over 600 ms.

import { injectHeader, renderMath, toc } from './ui.js';
import * as V from './vol.js';

const d3 = window.d3;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const GEN = new URL('../../_gen/vol/', import.meta.url);
const css = (name) => getComputedStyle($('.vol')).getPropertyValue(name).trim();
const COL = { call: '#2F5BEA', put: '#C2662B', removed: '#C9C9C4', ink: '#111111', muted: '#6B6B6B', line: '#E4E4E0', neg: '#C2362F', pos: '#1F8A4C', accent: '#2F5BEA' };
const DAY_MS = 600, CHANGE_MS = 300;

// ---------------------------------------------------------------------------
// Formats

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const fmtDate = (iso) => `${+iso.slice(8, 10)} ${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
const int = (n) => Math.round(n).toLocaleString('en-US');
const num = (x, dp = 2) => (Number.isFinite(x) ? x.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp }) : 'n/a');
const pct = (x, dp = 1) => (Number.isFinite(x) ? `${(100 * x).toFixed(dp)}%` : 'n/a');
const volPts = (x, dp = 2) => (Number.isFinite(x) ? (100 * x).toFixed(dp) : 'n/a');
const daysOf = (tau) => tau * 365;
const plural = (n, one, many) => `${int(n)} ${n === 1 ? one : many}`;
const fmtDays = (tau) => {
  const d = daysOf(tau);
  if (d < 1) return `${Math.round(d * 24 * 60)} minutes`;
  if (d < 2) return `${(d * 24).toFixed(1)} hours`;
  return `${Math.round(d)} days`;
};
const expiryLabel = (x) => `${fmtDate(x.date)} · ${fmtDays(x.tau)}${x.root === 'SPX' ? ' · AM' : ''}`;

// ---------------------------------------------------------------------------
// VChart: one responsive SVG chart in the site's frame.
// spec = { x: {domain, title, format, ticks}, y: {domain, title, format}, layers, markers, tip }
// layers: {kind: 'line'|'bars'|'dots'|'rings'|'area', id, ...}; line {points, color, width,
// dash, opacity, group}; bars {items: [{key, x, y0, y1, color}], width}; dots / rings
// {items: [{key, x, y, r, color}]}; area {points, base, color, opacity}. Items and points
// may carry `tip` (readout HTML); hovering picks the nearest one. A line layer with group set
// fades the other lines of the chart while hovered.

let uid = 0;
export class VChart {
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
    new ResizeObserver(() => this.resize()).observe(this.box);
  }

  resize() {
    const w = Math.round(this.box.clientWidth);
    if (!w || w === this.width) return;
    this.width = w;
    if (this.spec) this.draw(0);
  }

  render(spec, dur = CHANGE_MS) {
    this.spec = spec;
    if (this.width) this.draw(this.drawn ? dur : 0);
  }

  draw(dur) {
    this.drawn = true;
    const s = this.spec, W = this.width, H = this.o.height;
    const m = { top: 40, right: 16, bottom: 56, left: this.o.left };
    const iw = W - m.left - m.right, ih = H - m.top - m.bottom;
    Object.assign(this, { m, iw, ih });
    this.svg.attr('viewBox', `0 0 ${W} ${H}`).attr('width', W).attr('height', H);
    this.g.attr('transform', `translate(${m.left},${m.top})`);
    this.clip.attr('x', -4).attr('y', -6).attr('width', iw + 8).attr('height', ih + 12);
    this.overlay.attr('width', iw).attr('height', ih);
    const x = (this.x = (s.x.log ? d3.scaleLog() : d3.scaleLinear()).domain(s.x.domain).range([0, iw]));
    const y = (this.y = d3.scaleLinear().domain(s.y.domain).range([ih, 0]));
    if (!s.y.exact) y.nice(ih < 200 ? 4 : 5);
    const t = this.svg.transition().duration(dur).ease(d3.easeCubicOut);
    const tr = (sel) => (dur ? sel.transition(t) : sel);
    const yTicks = ih < 200 ? 4 : 5;
    const yFormat = s.y.format || y.tickFormat(yTicks);
    const yAxis = d3.axisLeft(y).ticks(yTicks).tickSize(-iw).tickPadding(8).tickFormat(yFormat);
    tr(this.gY).call(yAxis);
    this.gY.select('.domain').remove();
    const xAxis = d3.axisBottom(x).tickSize(4).tickPadding(6).ticks(s.x.count || (W < 700 ? 5 : 8));
    if (s.x.ticks) xAxis.tickValues(s.x.ticks.filter((v) => v >= x.domain()[0] && v <= x.domain()[1]));
    if (s.x.format) xAxis.tickFormat(s.x.format);
    this.gX.attr('transform', `translate(0,${ih})`);
    tr(this.gX).call(xAxis);
    const [y0, y1] = y.domain();
    const showZero = s.zero !== false && y0 < 0 && y1 > 0;
    this.zero.style('display', showZero ? null : 'none');
    tr(this.zero).attr('x1', 0).attr('x2', iw).attr('y1', y(0)).attr('y2', y(0));
    const tickW = d3.max(y.ticks(yTicks).map(yFormat), (v) => String(v).length) * 11 * 0.6;
    this.yTitle.text(s.y.title || '').style('left', `${Math.max(0, m.left - 8 - tickW)}px`).style('top', `${m.top - 17}px`).style('transform', 'translateY(-100%)');
    this.xTitle.text(s.x.title || '').style('right', `${m.right}px`).style('top', `${m.top + ih + 33}px`);

    // Layers
    this.hits = [];
    const layers = this.gL.selectAll('g.layer').data(s.layers, (l) => l.id);
    layers.exit().remove();
    const all = layers.enter().append('g').attr('class', 'layer').merge(layers);
    all.order();
    const self = this;
    all.each(function (l) { self.layer(d3.select(this), l, tr, x, y); });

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
    const lpos = (q) => (q.axis === 'y' ? { x: q.anchor === 'start' ? 4 : iw - 4, y: y(q.value) - 6 } : { x: x(q.value) + (q.anchor === 'end' ? -5 : 5), y: q.pos === 'bottom' ? ih - 6 : 10 });
    const lt = labs.enter().append('text').attr('class', 'marker-label').attr('x', (q) => lpos(q).x).attr('y', (q) => lpos(q).y).merge(labs)
      .text((q) => q.label).style('fill', (q) => q.color || null)
      .attr('text-anchor', (q) => (q.axis === 'y' ? (q.anchor === 'start' ? 'start' : 'end') : q.anchor === 'end' ? 'end' : 'start'));
    tr(lt).attr('x', (q) => lpos(q).x).attr('y', (q) => lpos(q).y);
    if (this.last) this.hover(this.last);
  }

  layer(g, l, tr, x, y) {
    const keyed = (sel, data) => sel.data(data, (d) => d.key);
    if (l.kind === 'line' || l.kind === 'area') {
      const pts = l.points.filter((p) => Number.isFinite(p[1]) && Number.isFinite(p[0]));
      const gen = l.kind === 'line'
        ? d3.line().defined((p) => Number.isFinite(p[1])).x((p) => x(p[0])).y((p) => y(p[1]))
        : d3.area().defined((p) => Number.isFinite(p[1])).x((p) => x(p[0])).y0(y(l.base ?? 0)).y1((p) => y(p[1]));
      let path = g.select('path');
      if (path.empty()) path = g.append('path').attr('d', gen(l.points)).attr('opacity', 0);
      path.attr('class', l.kind === 'line' ? 'series' : null)
        .attr('fill', l.kind === 'area' ? l.color : 'none')
        .attr('stroke', l.kind === 'line' ? l.color : 'none')
        .attr('stroke-width', l.width || 2).attr('stroke-dasharray', l.dash || null);
      tr(path).attr('d', gen(l.points)).attr('opacity', l.opacity ?? 1).attr('fill-opacity', l.kind === 'area' ? l.fillOpacity ?? 0.25 : null);
      g.attr('data-group', l.group ?? null);
      if (l.tip || l.group != null) for (const p of pts) this.hits.push({ px: x(p[0]), py: y(p[1]), tip: l.tip ? l.tip(p) : null, group: l.group, color: l.color });
      return;
    }
    if (l.kind === 'bars') {
      const items = l.items.filter((d) => Number.isFinite(d.y0) && Number.isFinite(d.y1));
      const sel = keyed(g.selectAll('line'), items);
      sel.exit().remove();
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
    sel.exit().remove();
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
    this.tip.html(best.tip).style('max-width', `${Math.round(0.45 * this.width)}px`).style('top', `${this.m.top + 8}px`);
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
export const tipHTML = (head, rows) => `<div class="head">${head}</div>` + rows.map(([c, lab, val]) => `<div class="row"><span class="sw">${c ? `<svg width="18" height="10"><rect y="2" width="18" height="6" fill="${c}"/></svg>` : ''}</span><span class="lab">${lab}</span><span class="val">${val}</span></div>`).join('');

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

const worker = new Worker(new URL('./vol-worker.js', import.meta.url), { type: 'module' });
let pending = null;

function compute(from, sendDay = false) {
  const id = ++S.req;
  const msg = { id, settings: S.st, from };
  if (sendDay) msg.day = S.day;
  pending = { id, from, t0: performance.now() };
  setDots(from, true);
  $$('.vol .fig').forEach((f) => { const i = +(f.closest('section')?.dataset.stage ?? -1); if (i >= from) f.classList.add('stale'); });
  worker.postMessage(msg);
}

worker.onmessage = ({ data }) => {
  if (data.id !== S.req) return;
  if (data.stage !== undefined) { markDot(data.stage); return; }
  const fresh = !S.R || pending.dayChange;
  S.R = { ...data.result, quotes: S.Q };
  S.lastMs = data.ms;
  const dur = pending.dayChange ? DAY_MS : CHANGE_MS;
  render(data.from, fresh && !pending.dayChange ? 0 : dur);
  pending = null;
};

// ---------------------------------------------------------------------------
// The control bar: day, expiries shown, the selected expiry, the pipeline dots.

const bar = $('[data-mount="bar"]');
function buildBar() {
  const d = S.days;
  bar.innerHTML = `<div class="bar-row">
    <div class="bar-group" role="group" aria-label="Day"><span class="blabel">Day</span>
      <button type="button" class="chip" data-day="calm">A calm day · ${fmtDate(d.calm.date)}</button>
      <button type="button" class="chip" data-day="stress">${fmtDate(d.stress.date)} · Covid crash</button></div>
    <div class="bar-group" role="group" aria-label="Expiries shown"><span class="blabel">Expiries shown</span>
      <button type="button" class="chip" data-exp="monthlies" title="The SPX monthlies: third Fridays, settled at the open">monthlies</button>
      <button type="button" class="chip" data-exp="all" title="Weeklies and dailies too">all</button>
      <select aria-label="Expiry shown in steps 1 to 4, 6 and 9"></select></div>
    <div class="pipe" aria-label="Pipeline"><span class="plabel">pipeline</span>${STEP_NAMES.map((n, i) => `<button type="button" data-i="${i}" aria-label="Step ${i + 1}: ${n}"></button>`).join('')}<div class="ptip"></div></div>
  </div>`;
  $$('[data-day]', bar).forEach((b) => b.addEventListener('click', () => switchDay(b.dataset.day)));
  $$('[data-exp]', bar).forEach((b) => b.addEventListener('click', () => {
    if (S.st.expiries === b.dataset.exp) return;
    S.st.expiries = b.dataset.exp;
    syncBar();
    compute(4);
  }));
  $('select', bar).addEventListener('change', (e) => { S.sel = +e.target.value; renderSelected(); });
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

function loading() {
  const name = S.days ? fmtDate(S.days[S.dayKey].date) : 'the day';
  $$('.vol .fig').forEach((f) => {
    if (f.dataset.drawn) return;
    f.classList.add('loading');
    f.innerHTML = `<div class="loading-note">Loading ${name}'s quotes…</div>`;
  });
  $$('.vol .notice').forEach((n) => { if (!n.dataset.drawn) { n.classList.add('loading'); n.innerHTML = '<p class="nh">What to notice</p><p class="muted">…</p>'; } });
}

function figure(name) {
  const f = $(`[data-fig="${name}"]`);
  if (!f.dataset.drawn) { f.dataset.drawn = '1'; f.classList.remove('loading'); f.innerHTML = ''; }
  f.classList.remove('stale');
  return f;
}

function notice(name, html) {
  const n = $(`[data-notice="${name}"]`);
  n.dataset.drawn = '1';
  n.classList.remove('loading');
  n.innerHTML = `<p class="nh">What to notice</p><p>${html}</p>`;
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

// ---------------------------------------------------------------------------
// Days

async function loadDay(key) {
  const date = S.days[key].date;
  if (!S.cache[date]) S.cache[date] = await (await fetch(new URL(`spx-${date}.json`, GEN))).json();
  return S.cache[date];
}

async function switchDay(key) {
  if (key === S.dayKey && S.day) return;
  S.dayKey = key;
  syncBar();
  const prevSel = S.sel !== null && S.Q ? S.Q.expiries[S.sel] : null;
  S.day = await loadDay(key);
  S.Q = V.quotes(S.day);
  // Keep the same kind of expiry: the default (about 30 days) unless one was picked.
  S.sel = null;
  void prevSel;
  compute(0, true);
  pending.dayChange = true;
}

async function init() {
  injectHeader();
  toc($('.toc'), SECTION_IDS.map((id, i) => ({ id, n: String(i + 1).padStart(2, '0'), label: STEP_NAMES[i] })));
  SECTION_IDS.forEach((id, i) => { document.getElementById(id).dataset.stage = i; });
  loading();
  const days = (await (await fetch(new URL('days.json', GEN))).json()).days;
  S.days = Object.fromEntries(days.map((d) => [d.label, d]));
  buildBar();
  loading();
  S.day = await loadDay(S.dayKey);
  S.Q = V.quotes(S.day);
  compute(0, true);
  if (window.renderMathInElement) renderMath();
  else addEventListener('load', () => renderMath());
}

export { S, STEPS, SELECTED, figure, notice, setV, compute, COL, int, num, pct, volPts, fmtDays, plural, expiryLabel, DAY_MS, CHANGE_MS };
init();
