// Price, chapter 01 (price/vanillas.html): one option priced by every method, always next to
// a reference. The model bar (product, case, S, K, T, sigma, r) drives every section; each
// section's own controls hold only the parameters of its method. Specification:
// price-spec.md 6. Engines: price-pde.js, price-tree.js, price-mc.js, price-fourier.js (pure);
// 3D surfaces: surface3d.js; heavy jobs: price-worker.js.
//
// Compute tiers (6.4): tier 1 runs on every input event; tier 2 draws a coarse grid during a
// drag and the fine grid 150 ms after the last input; tier 3 runs in the worker with a
// "computing" state, and a newer job for the same mount replaces the running one.
// UI text only: the explanations are Romain's (div.todo placeholders in the page).
//
// Page 2 (price/exotics.html, price-exotics.js) imports the shared parts from here: the model
// bar, the tiers, the worker client, the line chart and the surface defaults. Page 1 starts
// only where its own mounts are present.

import { injectHeader, renderMath, wrapDerivations, toc, controlRow, fmt, formulaBox, DAYS_PER_YEAR } from './ui.js';
import { el, chip, setOn, C } from './charts.js';
import { price as bsPrice, greeks as bsGreeks, digitalGreeks, d1d2, normCdf } from './bs.js';
import { GREEKS } from './greeks.js';
import { solvePDE, explicitSteps } from './price-pde.js';
import { tree, treeConvergence } from './price-tree.js';
import { pathsPQ, mcEuropean, mcConvergence, mcSurface } from './price-mc.js';
import { cos, cosGrid, impliedVol, sigmaEff } from './price-fourier.js';
import { surface3d } from './surface3d.js';

const d3 = window.d3;
export const GEN = new URL('../../_gen/price/', import.meta.url).href;
export const q1 = (sel, root = document) => root.querySelector(sel);
export const mountOf = (key) => q1(`[data-mount="${key}"]`);
export const DAY = 1 / DAYS_PER_YEAR;
export const lin = (a, b, n) => Array.from({ length: n }, (_, i) => (n === 1 ? b : a + ((b - a) * i) / (n - 1)));
export const GREY = C.grey;
const desk = (key) => GREEKS.find((g) => g.key === key).deskScale;

// ---------------------------------------------------------------------------
// The model bar.

export const model = { product: 'call', S: 100, K: 100, T: 91, sigma: 20, r: 4 };
export const REFERENCE = { S: 100, K: 100, T: 91, sigma: 20, r: 4 };
const PRODUCTS = [
  { id: 'call', label: 'Call', title: 'A European call: the right to buy at K at expiry' },
  { id: 'put', label: 'Put', title: 'A European put: the right to sell at K at expiry' },
  { id: 'american', label: 'American put', title: 'An American put: the right to sell at K at any time up to expiry' },
];
const CASES = [
  { id: 'reference', label: 'Reference', title: 'S 100, K 100, T 91 days, σ 20%, r 4%', set: () => ({}) },
  { id: 'deep-itm', label: 'Deep ITM', title: 'S 140 for the call, 60 for the puts; the rest as Reference', set: (pr) => ({ S: pr === 'call' ? 140 : 60 }) },
  { id: 'deep-otm', label: 'Deep OTM', title: 'S 60 for the call, 140 for the puts; the rest as Reference', set: (pr) => ({ S: pr === 'call' ? 60 : 140 }) },
  { id: 'week', label: '1 week', title: 'T 7 days; the rest as Reference', set: () => ({ T: 7 }) },
  { id: 'high-vol', label: 'High vol', title: 'σ 60%; the rest as Reference', set: () => ({ sigma: 60 }) },
  { id: 'high-rate', label: 'High rate', title: 'r 10%; the rest as Reference', set: () => ({ r: 10 }) },
];
let caseId = 'reference';
const BAR = {};

// The model in engine units: T in years, sigma and r in decimals.
export const P = () => ({
  S: model.S, K: model.K, T: model.T / DAYS_PER_YEAR, sigma: model.sigma / 100, r: model.r / 100,
  type: model.product === 'call' ? 'call' : 'put', style: model.product === 'american' ? 'american' : 'european',
});
const productName = () => PRODUCTS.find((x) => x.id === model.product).label;

// Options (page 2): products false hides the product chips; cases lists the case ids to show.
export function bar(mount, { products = true, cases = null } = {}) {
  const r1 = el('div', 'bar-row');
  if (products) {
    const pBox = el('div', 'bar-group');
    BAR.products = PRODUCTS.map((x) => {
      const b = chip(x.label, model.product === x.id, () => {
        if (model.product === x.id) return;
        model.product = x.id;
        BAR.products.forEach((c, i) => setOn(c, PRODUCTS[i].id === model.product));
        if (caseId) applyCase(caseId, false);
        modelChanged();
      });
      b.title = x.title;
      return b;
    });
    pBox.append(...BAR.products);
    r1.appendChild(pBox);
  }
  const cBox = el('div', 'bar-group');
  BAR.caseList = cases ? CASES.filter((x) => cases.includes(x.id)) : CASES;
  BAR.cases = BAR.caseList.map((x) => {
    const b = chip(x.label, caseId === x.id, () => {
      applyCase(x.id, true);
      modelChanged();
    });
    b.title = x.title;
    return b;
  });
  cBox.append(el('span', 'blabel', 'Case'), ...BAR.cases);
  r1.appendChild(cBox);
  const r2 = el('div', 'bar-row bar-sliders');
  BAR.row = controlRow(r2, [
    { key: 'S', label: 'S', title: 'spot: the price of the underlying today', min: 50, max: 150, step: 1 },
    { key: 'K', label: 'K', title: 'strike: the price at which the option exercises', min: 50, max: 150, step: 1 },
    { key: 'T', label: 'T', title: 'time to expiry, in calendar days', min: 1, max: 730, step: 1, unit: 'd' },
    { key: 'sigma', label: 'σ', title: 'volatility of the underlying, per year', min: 5, max: 80, step: 1, unit: '%' },
    { key: 'r', label: 'r', title: 'risk-free rate, continuously compounded, per year', min: 0, max: 15, step: 0.25, unit: '%' },
  ], model, () => {
    caseId = null;
    BAR.cases.forEach((c) => setOn(c, false));
    modelChanged();
  });
  BAR.row.row.style.setProperty('--cols', 5);
  mount.append(r1, r2);
}

// A case sets every slider: Reference plus its own change (Deep ITM and OTM depend on the product).
function applyCase(id, select) {
  const c = CASES.find((x) => x.id === id);
  const v = { ...REFERENCE, ...c.set(model.product) };
  for (const k of ['S', 'K', 'T', 'sigma', 'r']) BAR.row.set(k, { value: v[k] });
  caseId = id;
  if (select) BAR.cases.forEach((b, i) => setOn(b, BAR.caseList[i].id === id));
}

// ---------------------------------------------------------------------------
// Tiers and the worker.

// Only the sections on screen (or within 300px of it) recompute when the model changes; the
// others are marked stale and catch up when they scroll into view, so a drag on the bar
// costs the visible sections only.
const sections = [];
let fineTimer = null;
// A section: {tier1(p)?, tier2(p, coarse)?}, drawn when its <section> element el is on screen.
export function addSection(sec, elem) {
  sec.el = elem;
  sections.push(sec);
  return sec;
}
export function modelChanged() {
  const p = P();
  ensureReference(p);
  for (const s of sections) {
    if (!s.visible) {
      s.stale = true;
      continue;
    }
    s.tier1?.(p);
    s.tier2?.(p, true);
  }
  clearTimeout(fineTimer);
  fineTimer = setTimeout(() => {
    const q = P();
    for (const s of sections) if (s.visible) s.tier2?.(q, false);
  }, 150);
}
export function watchVisibility() {
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const s = sections.find((x) => x.el === e.target);
      if (!s) continue;
      s.visible = e.isIntersecting;
      if (s.visible && s.stale) {
        s.stale = false;
        const p = P();
        s.tier1?.(p);
        s.tier2?.(p, false);
      }
    }
  }, { rootMargin: '300px 0px' });
  for (const s of sections) io.observe(s.el);
}
// A section's own control: tier 1 now, tier 2 coarse now and fine after the debounce.
export function sectionChanged(s) {
  const p = P();
  s.tier1?.(p);
  if (s.tier2) {
    s.tier2(p, true);
    clearTimeout(s.timer);
    s.timer = setTimeout(() => s.tier2(P(), false), 150);
  }
}

const workers = new Map();
let jobSeq = 0;
export function runJob(key, job, args, { onStart, onResult, onError } = {}) {
  const prev = workers.get(key);
  if (prev) prev.worker.terminate();
  const worker = new Worker(new URL('./price-worker.js', import.meta.url), { type: 'module' });
  const id = ++jobSeq;
  workers.set(key, { worker, id });
  const done = () => {
    worker.terminate();
    if (workers.get(key)?.id === id) workers.delete(key);
  };
  worker.onmessage = ({ data }) => {
    if (workers.get(key)?.id !== data.id) return; // a newer job replaced this one
    if (data.progress) onStart?.();
    else if (data.error) {
      done();
      onError?.(data.error);
    } else {
      done();
      onResult(data.result, data.ms);
    }
  };
  worker.onerror = (e) => {
    done();
    onError?.(e.message || 'worker error');
  };
  worker.postMessage({ id, job, args });
}

// A "computing" line with the elapsed time, replaced by the result.
export function busyLine(node) {
  let timer = null;
  return {
    start(label = 'computing') {
      clearInterval(timer);
      const t0 = performance.now();
      node.textContent = `${label}…`;
      node.classList.add('busy');
      timer = setInterval(() => {
        node.textContent = `${label}… ${((performance.now() - t0) / 1000).toFixed(1)} s`;
      }, 200);
    },
    done(html = '') {
      clearInterval(timer);
      node.classList.remove('busy');
      node.innerHTML = html;
    },
  };
}

// ---------------------------------------------------------------------------
// References: the closed form for the European call and put; for the American put, the PDE
// reference (2000 x 2000) from the worker, with the price from _gen/price at the page's
// reference parameters.

let AMERICAN_FILE = null;
const REF = { key: null, american: null, listeners: new Set() };
const refKey = (p) => [p.S, p.K, p.T, p.sigma, p.r].join(':');
// A section redraws when the American reference arrives; off screen, it is only marked stale.
const onReference = (f, sec) => REF.listeners.add(() => {
  if (sec && !sec.visible) sec.stale = true;
  else f();
});

export function displayGrid(p, coarse = false) {
  const nx = coarse ? 15 : 41;
  const ny = coarse ? 15 : 31;
  return { S: lin(0.6 * p.K, 1.4 * p.K, nx), tau: lin(Math.min(DAY, p.T / 2), p.T, ny) };
}
const sliceTau = (p) => Math.min(7 * DAY, p.T);
const sliceGrid = (p) => ({ S: lin(0.6 * p.K, 1.4 * p.K, 161), tau: [sliceTau(p)] });

function fileCase(p) {
  if (!AMERICAN_FILE || p.S !== 100 || p.K !== 100 || p.sigma !== 0.2 || Math.abs(p.T - 91 / DAYS_PER_YEAR) > 1e-12) return null;
  const key = p.r === 0.04 ? 'page-reference' : p.r === 0.1 ? 'page-high-rate' : null;
  return key ? AMERICAN_FILE.cases.find((c) => c.key === key) : null;
}

function ensureReference(p) {
  if (p.style !== 'american') return;
  const key = refKey(p);
  if (REF.key === key) return;
  REF.key = key;
  REF.american = null;
  runJob('reference', 'americanReference', { p, display: displayGrid(p), slice: sliceGrid(p) }, {
    onResult: (res) => {
      if (REF.key !== key) return;
      const file = fileCase(p);
      REF.american = { ...res, price: file ? file.price : res.price, label: file ? 'reference (file, PDE 8000 × 8000)' : 'reference (PDE, 2000 × 2000)' };
      for (const f of REF.listeners) f();
    },
    onError: (msg) => {
      REF.american = { error: msg };
      for (const f of REF.listeners) f();
    },
  });
}

// The reference surface on a display grid (null while the American reference is computing).
function referenceSurface(p, grid) {
  const nx = grid.S.length;
  const out = new Float64Array(nx * grid.tau.length);
  if (p.style === 'american') {
    const a = REF.american;
    if (!a || !a.surface || a.surface.S.length !== nx || a.surface.tau.length !== grid.tau.length) return null;
    return a.surface.V;
  }
  grid.tau.forEach((tau, j) => grid.S.forEach((s, i) => {
    out[j * nx + i] = bsPrice(p.type, s, p.K, tau, p.sigma, p.r);
  }));
  return out;
}
function referencePrice(p) {
  if (p.style === 'american') return REF.american && Number.isFinite(REF.american.price) ? REF.american.price : NaN;
  return bsPrice(p.type, p.S, p.K, p.T, p.sigma, p.r);
}
function referenceGreeks(p) {
  if (p.style === 'american') {
    const a = REF.american;
    return a && Number.isFinite(a.delta) ? { delta: a.delta, gamma: a.gamma, theta: a.theta } : null;
  }
  return bsGreeks(p.type, p.S, p.K, p.T, p.sigma, p.r);
}
const referenceLabel = (p) => (p.style === 'american' ? (REF.american?.label || 'reference (PDE, 2000 × 2000)') : 'Black-Scholes closed form');

// ---------------------------------------------------------------------------
// Charts: 3D surfaces with the page's defaults, and a small 2D line chart.

export const days = (tau) => tau * DAYS_PER_YEAR;
export function surfacePair(host) {
  const row = el('div', 'panels');
  const a = el('div', 'panel');
  const b = el('div', 'panel');
  row.append(a, b);
  host.appendChild(row);
  return { a, b, row };
}
// Two surfaces side by side in one .panels row (price and error) are linked: rotating one
// rotates the other, and hovering a node shows the same node on both.
const ROWS = new WeakMap();
export function makeSurface(host, grid, z, { mode = 'value', zLabel = 'price', lines = [], name = 'value' } = {}) {
  const row = host.parentElement && host.parentElement.classList.contains('panels') ? host.parentElement : null;
  const peers = () => (row ? (ROWS.get(row) || []).filter((x) => x !== surf && x.node.isConnected) : []);
  const surf = surface3d(host, {
    x: grid.S, y: grid.tau.map(days), z, mode, lines, xLabel: 'S', yLabel: 'τ (days)', zLabel,
    readout: (s, t, v) => ({ head: `S ${fmt(s, 1)} · τ ${fmt(t, 0)} days`, rows: [[name, fmt(v, mode === 'diverging' ? 6 : 4)]] }),
    onHover: (i, j) => peers().forEach((x) => x.showNode(i, j)),
    onView: (v) => peers().forEach((x) => x.setView(v)),
  });
  if (row) {
    const list = ROWS.get(row) || [];
    const other = list.find((x) => x.node.isConnected);
    list.push(surf);
    ROWS.set(row, list);
    if (other) surf.setView(other.view);
  }
  return surf;
}
// Clip range for surfaces that may blow up (unstable explicit runs): the reference's range,
// widened by its span on each side.
function clipAround(ref) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of ref) {
    if (!Number.isFinite(v)) continue;
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  const span = Math.max(hi - lo, 1e-6);
  return { price: [lo - span, hi + span], error: [-span, span] };
}

// Tick labels: on log axes, plain numbers from 1e-3 to 1e5 and 1e−4 style beyond; on linear
// axes, d3's format for the scale (one precision for every tick; d3 writes a true minus).
export const logFmt = (v) => {
  const a = Math.abs(v);
  if (a !== 0 && (a < 1e-3 || a >= 1e5)) return d3.format('.0e')(v);
  return d3.format('~g')(+v.toPrecision(6));
};
const tickFmt = logFmt;

// Line chart: linear or log axes, optional 95% bands, dashed guide lines, legend through chips,
// hover readout (header, then swatch, label and value per series).
export function lineChart(host, { height = 300, xLabel = '', yLabel = '', xLog = false, yLog = false, xFormat = null, valueFormat = (v) => fmt(v, 4), legend = true, readout = true, pick = false } = {}) {
  const wrap = el('div', 'pchart');
  const chips = el('div', 'ctl-chips');
  const box = el('div', 'plot');
  if (legend) wrap.appendChild(chips);
  wrap.appendChild(box);
  host.appendChild(wrap);
  const svg = d3.select(box).append('svg').attr('role', 'img');
  const g = svg.append('g');
  const gY = g.append('g').attr('class', 'axis grid');
  const gX = g.append('g').attr('class', 'axis');
  const gBands = g.append('g');
  const gGuides = g.append('g');
  const gSeries = g.append('g');
  const gDots = g.append('g');
  const cross = g.append('line').attr('class', 'crosshair').style('display', 'none');
  const overlay = g.append('rect').attr('fill', 'transparent');
  const tip = d3.select(box).append('div').attr('class', 'tip');
  const yTitle = d3.select(box).append('div').attr('class', 'axis-title');
  const xTitle = d3.select(box).append('div').attr('class', 'axis-title');
  const note = d3.select(box).append('div').attr('class', 'pchart-note');
  const hidden = new Set();
  let data = null;
  let width = 0;
  // pick: hovering the plot selects the nearest series, drawn in the accent
  // colour while every other series turns grey. onPick lets a caller mirror
  // the selection in another chart (see setHot).
  let hot = null;
  let onPick = null;
  const m = { top: 40, right: 24, bottom: 56, left: 64 };

  function applyHot() {
    const on = hot !== null && data && data.series.some((s) => s.id === hot);
    gSeries.selectAll('path.series')
      .attr('stroke', (s) => (!on ? s.color : s.id === hot ? C.accent : GREY))
      .attr('stroke-opacity', (s) => (!on || s.id === hot ? null : 0.35))
      .attr('stroke-width', (s) => (on && s.id === hot ? 2.4 : s.width || 2));
    if (on) gSeries.selectAll('path.series').filter((s) => s.id === hot).raise();
  }

  function legendChips() {
    chips.replaceChildren();
    for (const s of data.series.filter((x) => x.label)) {
      const b = chip(s.label, !hidden.has(s.id), () => {
        if (hidden.has(s.id)) hidden.delete(s.id);
        else hidden.add(s.id);
        setOn(b, !hidden.has(s.id));
        draw();
      }, { color: s.color, dash: s.dash, width: s.width || 2 });
      b.title = `Show or hide ${s.label}`;
      chips.appendChild(b);
    }
  }

  function draw() {
    if (!data || !width) return;
    const W = width;
    const H = height;
    const iw = W - m.left - m.right;
    const ih = H - m.top - m.bottom;
    svg.attr('viewBox', `0 0 ${W} ${H}`).attr('width', W).attr('height', H);
    g.attr('transform', `translate(${m.left},${m.top})`);
    overlay.attr('width', iw).attr('height', ih);
    note.text(data.message || '').style('display', data.message ? null : 'none');
    const shown = data.series.filter((s) => !hidden.has(s.id));
    const okX = (v) => Number.isFinite(v) && (!xLog || v > 0);
    const okY = (v) => Number.isFinite(v) && (!yLog || v > 0);
    const xs = shown.flatMap((s) => s.points.map((p) => p[0])).filter(okX);
    let ys = shown.flatMap((s) => s.points.map((p) => p[1])).filter(okY);
    for (const s of shown) if (s.band) ys = ys.concat(s.band.flatMap((b) => [b[1], b[2]]).filter(okY));
    const xd = data.xDomain || (xs.length ? d3.extent(xs) : [1, 10]);
    let yd = data.yDomain || (ys.length ? d3.extent(ys) : [1, 10]);
    if (yd[0] === yd[1]) yd = yLog ? [yd[0] / 2, yd[0] * 2] : [yd[0] - 1, yd[1] + 1];
    const x = (xLog ? d3.scaleLog() : d3.scaleLinear()).domain(xd).range([0, iw]);
    const y = (yLog ? d3.scaleLog() : d3.scaleLinear()).domain(yd).range([ih, 0]);
    if (!yLog) y.nice(5);
    const yTicks = yLog ? y.ticks().filter((v, i, a) => a.length <= 8 || Math.abs(Math.log10(v) % 1) < 1e-9) : y.ticks(5);
    const yFmt = yLog ? logFmt : y.tickFormat(5);
    gY.call(d3.axisLeft(y).tickValues(yTicks).tickSize(-iw).tickPadding(8).tickFormat(yFmt));
    gY.select('.domain').remove();
    const xTicks = data.xTicks || (xLog ? x.ticks().filter((v, i, a) => a.length <= 9 || Math.abs(Math.log10(v) % 1) < 1e-9) : x.ticks(W < 600 ? 5 : 7));
    const xFmt = xFormat || (xLog || data.xTicks ? logFmt : x.tickFormat(W < 600 ? 5 : 7));
    gX.attr('transform', `translate(0,${ih})`).call(d3.axisBottom(x).tickValues(xTicks).tickSize(4).tickPadding(6).tickFormat(xFmt));
    const tickW = d3.max(yTicks.map(yFmt), (s) => s.length) * 11 * 0.6 || 0;
    yTitle.text(yLabel).style('left', `${Math.max(0, m.left - 8 - tickW)}px`).style('top', `${m.top - 17}px`).style('transform', 'translateY(-100%)');
    xTitle.text(xLabel).style('right', `${m.right}px`).style('top', `${m.top + ih + 33}px`);

    const lineGen = d3.line().defined((p) => okX(p[0]) && okY(p[1])).x((p) => x(p[0])).y((p) => y(Math.min(Math.max(p[1], y.domain()[0]), y.domain()[1])));
    gBands.selectAll('path').data(shown.filter((s) => s.band), (s) => s.id).join('path')
      .attr('fill', (s) => s.color).attr('fill-opacity', 0.12).attr('stroke', 'none')
      .attr('d', (s) => d3.area().defined((b) => okX(b[0]) && okY(b[1]) && okY(b[2])).x((b) => x(b[0])).y0((b) => y(b[1])).y1((b) => y(b[2]))(s.band));
    gGuides.selectAll('g').data(data.guides || []).join((en) => {
      const gg = en.append('g');
      gg.append('path');
      gg.append('text');
      return gg;
    }).each(function each(gd) {
      const sel = d3.select(this);
      sel.select('path').attr('d', lineGen(gd.points)).attr('fill', 'none').attr('stroke', GREY).attr('stroke-dasharray', '4 4');
      // Label at the last point inside the plot area.
      const inside = gd.points.filter((pt) => okX(pt[0]) && okY(pt[1]) && y(pt[1]) >= 0 && y(pt[1]) <= ih);
      const last = inside[inside.length - 1];
      sel.select('text').attr('class', 'guide-label').style('display', last ? null : 'none').text(gd.label);
      if (last) sel.select('text').attr('x', x(last[0]) + 4).attr('y', y(last[1]) - 4);
    });
    gSeries.selectAll('path').data(shown.filter((s) => !s.noLine), (s) => s.id).join('path').attr('class', 'series')
      .attr('stroke', (s) => s.color).attr('stroke-width', (s) => s.width || 2).attr('stroke-dasharray', (s) => s.dash || null)
      .attr('d', (s) => lineGen(s.points));
    applyHot();
    gDots.selectAll('g').data(shown.filter((s) => s.dots), (s) => s.id).join('g').each(function each(s) {
      d3.select(this).selectAll('circle').data(s.points.filter((p) => okX(p[0]) && okY(p[1]))).join('circle')
        .attr('r', s.dotRadius || 2.5).attr('fill', s.color).attr('fill-opacity', s.dotOpacity || 1).attr('cx', (p) => x(p[0])).attr('cy', (p) => y(p[1]));
    });

    if (pick) {
      overlay.style('cursor', 'crosshair').on('pointermove', (e) => {
        const [px, py] = d3.pointer(e, g.node());
        const xv = x.invert(px);
        let best = null;
        let dist = Infinity;
        for (const s of shown) {
          const pts = s.points;
          const k = Math.min(pts.length - 1, Math.max(1, d3.bisector((q) => q[0]).left(pts, xv)));
          const [x0, y0] = pts[k - 1];
          const [x1, y1] = pts[k];
          const yv = x1 === x0 ? y1 : y0 + ((y1 - y0) * (xv - x0)) / (x1 - x0);
          const dpx = Math.abs(y(yv) - py);
          if (dpx < dist) {
            dist = dpx;
            best = s.id;
          }
        }
        if (best !== hot) {
          hot = best;
          applyHot();
          if (onPick) onPick(hot);
        }
      }).on('pointerleave', () => {
        hot = null;
        applyHot();
        if (onPick) onPick(null);
      });
      return;
    }
    if (!readout) return;
    overlay.on('pointermove', (e) => {
      const [px] = d3.pointer(e, g.node());
      const all = [...new Set(shown.flatMap((s) => s.points.map((p) => p[0])).filter(okX))].sort((a, b) => a - b);
      if (!all.length) return;
      const xn = all.reduce((best, v) => (Math.abs(x(v) - px) < Math.abs(x(best) - px) ? v : best), all[0]);
      cross.style('display', null).attr('x1', x(xn)).attr('x2', x(xn)).attr('y1', 0).attr('y2', ih);
      const rows = shown.map((s) => {
        const pt = s.points.find((p) => p[0] === xn);
        return pt && Number.isFinite(pt[1]) ? `<div class="row"><span class="sw"><svg width="22" height="8"><line x1="1" y1="4" x2="21" y2="4" stroke="${s.color}" stroke-width="${s.width || 2}"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/></svg></span><span class="lab">${s.label || s.id}</span><span class="val">${valueFormat(pt[1], s)}</span></div>` : '';
      }).join('');
      tip.html(`<div class="head">${xLabel} ${logFmt(xn)}</div>${rows}`).classed('show', true)
        .style('max-width', `${0.4 * iw}px`)
        .style('left', `${m.left + x(xn) + (x(xn) > iw * 0.6 ? -14 - tip.node().offsetWidth : 14)}px`)
        .style('top', `${m.top}px`);
    }).on('pointerleave', () => {
      cross.style('display', 'none');
      tip.classed('show', false);
    });
  }
  // Redrawn on the next frame: drawing inside the observer's callback resizes the box again in
  // the same frame, which Safari reports as a ResizeObserver loop error.
  new ResizeObserver(() => requestAnimationFrame(() => {
    const w = Math.round(box.clientWidth);
    if (w && w !== width) {
      width = w;
      draw();
    }
  })).observe(box);
  return {
    render(d) {
      const ids = data ? data.series.map((s) => s.id).join() : '';
      data = d;
      if (ids !== d.series.map((s) => s.id).join()) legendChips();
      draw();
    },
    setHot(id) {
      hot = id;
      applyHot();
    },
    onPick(cb) {
      onPick = cb;
    },
  };
}

// A status line (UI text) and a readout line comparing a method with the reference, in desk
// units (theta per day). Values that blew up are written in scientific notation.
export const statusLine = (host) => host.appendChild(el('p', 'pstatus small'));
export const num = (v, dp = 4) => (Number.isFinite(v) && Math.abs(v) >= 1e6 ? d3.format('.3~e')(v) : fmt(v, dp));
function greekLine(res, ref) {
  const cell = (name, v, r) => `<span class="gl"><span class="lab">${name}</span> ${num(v)} <span class="muted">vs ${num(r)}</span></span>`;
  return [
    cell('price', res.price, ref.price),
    cell('delta', res.delta * desk('delta'), ref.delta * desk('delta')),
    cell('gamma', res.gamma * desk('gamma'), ref.gamma * desk('gamma')),
    cell('theta /day', res.theta * desk('theta'), ref.theta * desk('theta')),
  ].join('');
}

// ---------------------------------------------------------------------------
// 01 Overview: the map of methods (static figure, labels only, each box links to its section).

function overviewFigure(host) {
  const W = 1000;
  const H = 230;
  const box = (x, y, w, label, href, route, tipText, head = false) => `<a href="${href}" class="mm-box" data-route="${route}"><title>${tipText}</title><g class="mm-zoom" style="transform-origin: ${x + w / 2}px ${y + 20}px"><rect x="${x}" y="${y}" width="${w}" height="40" rx="2" class="${head ? 'head' : ''}"/><text x="${x + w / 2}" y="${y + 25}" text-anchor="middle">${label}</text></g></a>`;
  const line = (x1, y1, x2, y2, route, cls = '') => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="${cls}" data-route="${route}"/>`;
  host.innerHTML = `<svg class="map-methods" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="The map of methods: the PDE route and the expectation route, joined by Feynman-Kac">
    <text x="150" y="16" text-anchor="middle" class="col" data-route="pde">PDE route</text>
    <text x="700" y="16" text-anchor="middle" class="col" data-route="exp">expectation route</text>
    ${line(260, 50, 560, 50, 'fk', 'fk')}<text x="410" y="42" text-anchor="middle" class="fk-label" data-route="fk">Feynman-Kac</text>
    ${line(150, 70, 150, 150, 'pde')}
    ${line(700, 70, 700, 110, 'exp')}${line(530, 110, 870, 110, 'exp')}${line(530, 110, 530, 150, 'both')}${line(700, 110, 700, 150, 'exp')}${line(870, 110, 870, 150, 'exp')}
    ${box(40, 30, 220, 'Black-Scholes PDE', '#pde', 'pde', 'Section 02: the equation every price satisfies', true)}
    ${box(560, 30, 280, 'risk-neutral expectation', '#risk-neutral', 'exp', 'Section 04: the price as a discounted expected payoff', true)}
    ${box(40, 150, 220, 'finite differences', '#finite-differences', 'pde', 'Section 03: solve the PDE on a grid')}
    ${box(450, 150, 160, 'binomial trees', '#trees', 'both', 'Section 05: both routes, an explicit scheme and a discrete expectation')}
    ${box(620, 150, 160, 'Monte Carlo', '#monte-carlo', 'exp', 'Section 06: average simulated payoffs')}
    ${box(790, 150, 160, 'Fourier', '#fourier', 'exp', 'Section 08: price from the characteristic function')}
  </svg>`;
  // Hovering a box enlarges it and turns it blue; the rest of the figure does not change.
  for (const a of host.querySelectorAll('.mm-box')) {
    a.addEventListener('pointerenter', () => a.classList.add('hot'));
    a.addEventListener('pointerleave', () => a.classList.remove('hot'));
  }
}

// ---------------------------------------------------------------------------
// 02 The Black-Scholes PDE: the price surface of the bar's product.

function pdeExplore(host) {
  const status = statusLine(host);
  const panel = el('div', 'panel wide');
  host.appendChild(panel);
  let surf = null;
  const sec = {
    tier1(p) {
      const grid = displayGrid(p);
      const z = referenceSurface(p, grid);
      if (!z) {
        status.textContent = 'computing the American put reference (PDE, 2000 × 2000)…';
        return;
      }
      status.textContent = p.style === 'american' ? `American put: ${referenceLabel(p)}, the exercise boundary in black` : `${productName()}: Black-Scholes closed form`;
      const lines = p.style === 'american' ? boundaryLine(REF.american.boundary, p, grid) : [];
      if (!surf) surf = makeSurface(panel, grid, z, { lines, name: 'price' });
      else surf.update({ x: grid.S, y: grid.tau.map(days), z, lines });
    },
  };
  onReference(() => sec.tier1(P()), sec);
  return sec;
}

// The exercise boundary as a 3D line on the surface: S*(tau) at the value K - S*.
function boundaryLine(b, p, grid) {
  if (!b) return [];
  const t0 = grid.tau[0];
  const pts = [];
  for (let n = 0; n < b.tau.length; n++) {
    const s = b.S[n];
    const tau = b.tau[n];
    if (!Number.isFinite(s) || tau < t0 - 1e-12 || s < grid.S[0] || s > grid.S[grid.S.length - 1]) continue;
    pts.push([s, days(tau), p.K - s]);
  }
  return [{ points: pts, style: 'boundary' }];
}

// ---------------------------------------------------------------------------
// 03 Finite differences.

const FD_DEFAULT = { theta: 0.5, M: 200, N: 100, w: 5, rannacher: true, smoothing: true, exercise: 'brennan-schwartz' };
const FD = { ...FD_DEFAULT };
const schemeName = (theta) => (theta === 0 ? 'explicit' : theta === 1 ? 'implicit' : theta === 0.5 ? 'Crank-Nicolson' : `θ = ${fmt(theta, 2)}`);
const fdOpts = (over = {}) => ({ M: FD.M, N: FD.N, theta: FD.theta, rannacher: FD.rannacher ? 2 : 0, width: FD.w, smoothing: FD.smoothing ? 'average' : 'none', exercise: FD.exercise, ...over });

function fdExplore(host) {
  const ctl = el('div', 'section-ctl');
  host.appendChild(ctl);
  const chipsRow = el('div', 'ctl-chips');
  const ran = chip('Rannacher', FD.rannacher, () => {
    FD.rannacher = !FD.rannacher;
    setOn(ran, FD.rannacher);
    sectionChanged(sec);
  });
  ran.title = 'Rannacher start: the first two Crank-Nicolson steps replaced by implicit half steps';
  const smooth = chip('payoff smoothing', FD.smoothing, () => {
    FD.smoothing = !FD.smoothing;
    setOn(smooth, FD.smoothing);
    sectionChanged(sec);
  });
  smooth.title = 'the payoff averaged over each grid cell instead of taken at the nodes';
  const exBox = el('span', 'chip-group');
  const exChips = [['brennan-schwartz', 'Brennan-Schwartz', 'American constraint inside the tridiagonal solve'], ['projection', 'projection', 'solve without the constraint, then take the maximum with K − S']].map(([id, label, title]) => {
    const b = chip(label, FD.exercise === id, () => {
      FD.exercise = id;
      exChips.forEach((c, i) => setOn(c, ['brennan-schwartz', 'projection'][i] === id));
      sectionChanged(sec);
    });
    b.title = title;
    return b;
  });
  exBox.append(el('span', 'blabel', 'Exercise'), ...exChips);
  chipsRow.append(ran, smooth, exBox);
  ctl.appendChild(chipsRow);
  const row = controlRow(ctl, [
    { key: 'theta', label: 'θ', title: 'weight of the implicit part: 0 explicit, 1/2 Crank-Nicolson, 1 implicit', min: 0, max: 1, step: 0.05 },
    { key: 'M', label: 'M', title: 'number of space intervals in ln S', min: 20, max: 800, step: 1 },
    { key: 'N', label: 'N', title: 'number of time steps', min: 5, max: 800, step: 1 },
    { key: 'w', label: 'w', title: 'half-width of the domain beyond the display range, in units of σ√T', min: 2, max: 8, step: 0.5 },
  ], FD, () => sectionChanged(sec));
  row.row.style.setProperty('--cols', 4);
  const status = statusLine(host);
  const pair = surfacePair(host);
  const readout = el('p', 'preadout small');
  host.appendChild(readout);
  host.appendChild(el('h4', 'chart-title', 'Gamma at one week'));
  const gNote = el('p', 'muted small chart-sub');
  host.appendChild(gNote);
  const gammaChart = lineChart(host, { height: 280, xLabel: 'S', yLabel: 'Γ', valueFormat: (v) => fmt(v, 5) });
  host.appendChild(el('h4', 'chart-title', 'Convergence at S = K'));
  const cNote = el('p', 'muted small chart-sub');
  host.appendChild(cNote);
  const convChart = lineChart(host, { height: 300, xLabel: 'M', yLabel: 'error', xLog: true, yLog: true, valueFormat: (v) => d3.format('.2e')(v).replace('-', '−') });
  let sPrice = null;
  let sErr = null;

  const sec = {
    FD, row, exBox,
    tier1(p) {
      exBox.style.display = p.style === 'american' ? '' : 'none';
      const grid = displayGrid(p);
      const res = solvePDE(p, fdOpts({ display: grid }));
      const unstable = !res.stable || !Number.isFinite(res.price);
      status.innerHTML = `<span class="lab">scheme</span> ${schemeName(FD.theta)} · <span class="lab">stability ratio</span> ${FD.theta >= 0.5 ? 'n/a (θ ≥ 1/2)' : fmt(res.stabilityRatio, 2)} · <span class="${unstable ? 'bad' : 'good'}">${res.stable ? 'stable' : 'unstable'}</span> · <span class="lab">coefficients</span> ${res.positive ? 'positive' : '<span class="bad">negative</span>'}`;
      const ref = referenceSurface(p, grid);
      const V = res.surface.V;
      const clip = ref ? clipAround(ref) : null;
      const lines = p.style === 'american' && res.boundary ? boundaryLine({ tau: res.tau, S: res.boundary }, p, grid) : [];
      if (!sPrice) {
        pair.a.appendChild(el('p', 'panel-title small', 'price (finite differences)'));
        sPrice = makeSurface(pair.a, grid, V, { lines, name: 'price' });
      }
      sPrice.update({ x: grid.S, y: grid.tau.map(days), z: V, lines, zClip: clip ? clip.price : null });
      if (!sErr) {
        pair.b.appendChild(el('p', 'panel-title small', 'error against the reference'));
        sErr = makeSurface(pair.b, grid, new Float64Array(V.length), { mode: 'diverging', zLabel: 'error', name: 'error' });
      }
      if (ref) {
        const E = V.map((v, k) => v - ref[k]);
        sErr.update({ x: grid.S, y: grid.tau.map(days), z: E, zClip: clip.error });
      } else {
        sErr.update({ z: new Float64Array(V.length).fill(NaN) });
      }
      const rp = referencePrice(p);
      const rg = referenceGreeks(p);
      readout.innerHTML = rg && Number.isFinite(rp)
        ? `At S = ${fmt(p.S, 0)}, against the ${referenceLabel(p)}: ${greekLine(res, { ...rg, price: rp })}`
        : `At S = ${fmt(p.S, 0)}: price ${fmt(res.price, 4)} · computing the reference…`;
      // Gamma slice at one week (or T if shorter).
      const ts = sliceTau(p);
      const sg = sliceGrid(p);
      const sl = solvePDE(p, fdOpts({ display: sg }));
      gNote.textContent = `Γ against S at τ = ${fmt(days(ts), ts < 7 * DAY ? 1 : 0)} days, finite differences against the ${referenceLabel(p)}.`;
      let refG = null;
      if (p.style === 'american') refG = REF.american?.slice ? Array.from(REF.american.slice.gamma) : null;
      else refG = sg.S.map((s) => bsGreeks(p.type, s, p.K, ts, p.sigma, p.r).gamma);
      gammaChart.render({
        series: [
          { id: 'fd', label: 'finite differences', color: C.accent, points: sg.S.map((s, i) => [s, sl.surface.gamma[i]]) },
          { id: 'ref', label: 'reference', color: C.ink, dash: '5 4', points: refG ? sg.S.map((s, i) => [s, refG[i]]) : [] },
        ],
        yDomain: refG ? padDomain(refG, sl.surface.gamma) : null,
      });
    },
    tier2(p, coarse) {
      if (coarse) return;
      if (p.style === 'american') {
        cNote.textContent = 'European options only: the American put has no closed form to measure the error against.';
        convChart.render({ series: [], message: 'European options only' });
        return;
      }
      const at = { ...p, S: p.K };
      const exact = bsPrice(at.type, at.S, at.K, at.T, at.sigma, at.r);
      const Ms = [25, 50, 100, 200, 400, 800];
      const err = (o) => Math.abs(solvePDE(at, { width: FD.w, smoothing: FD.smoothing ? 'average' : 'none', ...o }).price - exact);
      const half = (M) => Math.round(M / 2);
      const im = Ms.map((M) => [M, err({ M, N: half(M), theta: 1 })]);
      const cn = Ms.map((M) => [M, err({ M, N: half(M), theta: 0.5, rannacher: 0 })]);
      const cnr = Ms.map((M) => [M, err({ M, N: half(M), theta: 0.5, rannacher: 2 })]);
      const ex = Ms.map((M) => [M, err({ M, N: explicitSteps(at, { M, width: FD.w, ratio: 0.9 }), theta: 0 })]);
      cNote.textContent = `Error of the price at S = K against the closed form, N = M/2 (explicit: N at 0.9 of its stability limit), at the bar's model. Grey lines: slopes 1 and 2.`;
      const guide = (pts, k) => {
        const [m0, e0] = pts[0];
        return Ms.map((M) => [M, e0 * (m0 / M) ** k]);
      };
      convChart.render({
        series: [
          { id: 'ex', label: 'explicit', color: '#7490E8', dash: '6 4', points: ex, dots: true },
          { id: 'im', label: 'implicit', color: '#1E3FA8', points: im, dots: true },
          { id: 'cn', label: 'Crank-Nicolson', color: C.neg, dash: '2 3', points: cn, dots: true },
          { id: 'cnr', label: 'Crank-Nicolson + Rannacher', color: C.ink, points: cnr, dots: true },
        ],
        guides: [{ points: guide(im, 1), label: 'slope 1' }, { points: guide(cnr, 2), label: 'slope 2' }],
        xTicks: Ms,
      });
    },
  };
  onReference(() => sec.tier1(P()), sec);
  return sec;
}

// y-domain from the reference values, widened a little; the method's values beyond it are
// clipped at the edge, so a blow-up does not flatten the reference.
function padDomain(ref, other) {
  const v = ref.filter(Number.isFinite);
  let lo = Math.min(...v);
  let hi = Math.max(...v);
  const o = Array.from(other).filter(Number.isFinite);
  if (o.length) {
    lo = Math.min(lo, Math.max(Math.min(...o), lo - (hi - lo)));
    hi = Math.max(hi, Math.min(Math.max(...o), hi + (hi - lo)));
  }
  const pad = (hi - lo) * 0.05 || 1e-6;
  return [lo - pad, hi + pad];
}

// The three cases of "Where it breaks": chips that load a whole configuration (the section's
// defaults, then the case's own changes).
function fdBreaks(host, fd) {
  const row = el('div', 'ctl-chips');
  const set = (vals, caseFirst = null) => {
    if (caseFirst) applyCase(caseFirst, true);
    for (const [k, v] of Object.entries({ ...FD_DEFAULT, ...vals })) {
      if (['theta', 'M', 'N', 'w'].includes(k)) fd.row.set(k, { value: v });
      else FD[k] = v;
    }
    modelChanged();
  };
  const hooks = [
    ['Explicit beyond its limit', 'θ = 0 with N at twice the stability limit: the surface blows up', () => {
      set({ theta: 0, N: Math.max(5, Math.min(800, explicitSteps(P(), { M: FD_DEFAULT.M, width: FD_DEFAULT.w, ratio: 2 }))) });
    }],
    ['Crank-Nicolson at one week', 'case 1 week, θ = 1/2, Rannacher off, M = 400, N = 10: gamma oscillates', () => {
      set({ theta: 0.5, M: 400, N: 10, rannacher: false }, 'week');
    }],
    ['Domain too narrow', 'w = 2: the boundary values are imposed too close to the display range', () => set({ w: 2 })],
  ];
  for (const [label, title, fn] of hooks) {
    const b = chip(label, false, () => {
      fn();
      syncFdChips();
    });
    b.title = title;
    row.appendChild(b);
  }
  host.appendChild(row);
}
let syncFdChips = () => {};

// ---------------------------------------------------------------------------
// 04 Risk-neutral pricing: paths under P and Q from the same normals, and the density of S_T.

const RN = { mu: 10, stock: false };
function rnExplore(host) {
  const ctl = el('div', 'section-ctl');
  host.appendChild(ctl);
  controlRow(ctl, [{ key: 'mu', label: 'μ', title: 'real-world drift of the stock, per year (it changes the paths, not the price)', min: -20, max: 40, step: 1, unit: '%' }], RN, () => sectionChanged(sec)).row.style.setProperty('--cols', 2);
  const label = el('p', 'pstatus small');
  host.appendChild(label);
  const row = el('div', 'panels');
  const a = el('div', 'panel');
  const b = el('div', 'panel');
  row.append(a, b);
  host.appendChild(row);
  a.appendChild(el('p', 'panel-title small', 'under ℙ: drift μ'));
  b.appendChild(el('p', 'panel-title small', 'under ℚ: drift r'));
  const opts = { height: 280, xLabel: 't (days)', yLabel: 'S', legend: false, readout: false, pick: true };
  const cP = lineChart(a, opts);
  const cQ = lineChart(b, opts);
  // Path i uses the same normals in both panels: hovering one lights it in both.
  cP.onPick((id) => cQ.setHot(id));
  cQ.onPick((id) => cP.setHot(id));
  host.appendChild(el('h4', 'chart-title', 'Density of the spot at expiry'));
  const chips = el('div', 'ctl-chips');
  const measures = [['Q', 'ℚ (bank account)', 'the risk-neutral measure, drift r'], ['S', 'ℚˢ (stock)', 'the stock measure, drift r + σ²']].map(([id, text, title]) => {
    const c = chip(text, (id === 'S') === RN.stock, () => {
      RN.stock = id === 'S';
      measures.forEach((m, i) => setOn(m, (i === 1) === RN.stock));
      sectionChanged(sec);
    });
    c.title = title;
    return c;
  });
  chips.append(...measures);
  host.appendChild(chips);
  const dLabel = el('p', 'pstatus small');
  host.appendChild(dLabel);
  const cD = lineChart(host, { height: 280, xLabel: 'S(T)', yLabel: 'density', legend: false, valueFormat: (v) => fmt(v, 5) });

  const sec = {
    tier1(p) {
      const { t, P: pp, Q } = pathsPQ(p, { mu: RN.mu / 100, count: 20, steps: 100, seed: 7 });
      const td = t.map(days);
      const series = (paths, color) => paths.map((path, i) => ({ id: `p${i}`, color, width: 1, points: td.map((x, k) => [x, path[k]]) }));
      const all = pp.concat(Q).flatMap((path) => Array.from(path));
      const yDomain = [Math.min(...all, p.K) * 0.98, Math.max(...all, p.K) * 1.02];
      const kLine = [{ points: [[0, p.K], [td[td.length - 1], p.K]], label: 'K' }];
      cP.render({ series: series(pp, GREY), guides: kLine, yDomain });
      cQ.render({ series: series(Q, C.accent), guides: kLine, yDomain });
      const price = referencePrice(p);
      label.innerHTML = `<span class="lab">${productName()} price</span> ${Number.isFinite(price) ? fmt(price, 4) : 'computing…'} <span class="muted">· μ = ${fmt(RN.mu, 0)}%, 20 paths each, the same normals; hover a path to follow it in both panels</span>`;
      // Density of S_T: ln S_T normal, drift r - sigma^2/2 under Q, r + sigma^2/2 under Q^S.
      const m = Math.log(p.S) + (p.r + (RN.stock ? 0.5 : -0.5) * p.sigma * p.sigma) * p.T;
      const s = p.sigma * Math.sqrt(p.T);
      const lo = Math.exp(m - 4.5 * s);
      const hi = Math.exp(m + 4.5 * s);
      const xs = lin(Math.min(lo, p.K * 0.9), Math.max(hi, p.K * 1.1), 301);
      const f = (x) => Math.exp(-((Math.log(x) - m) ** 2) / (2 * s * s)) / (x * s * Math.sqrt(2 * Math.PI));
      const call = p.type === 'call';
      const inside = (x) => (call ? x >= p.K : x <= p.K);
      const pts = xs.map((x) => [x, f(x)]);
      const fmax = Math.max(...pts.map((q) => q[1]));
      const { d1, d2 } = d1d2(p.S, p.K, p.T, p.sigma, p.r);
      const z = RN.stock ? d1 : d2;
      const area = call ? normCdf(z) : normCdf(-z);
      dLabel.innerHTML = `<span class="lab">shaded: S(T) ${call ? '>' : '<'} K under ${RN.stock ? 'ℚˢ' : 'ℚ'}</span> · N(${call ? '' : '−'}d${RN.stock ? '₁' : '₂'}) = ${fmt(area, 4)}`;
      cD.render({
        series: [{ id: 'density', label: 'density', color: C.ink, points: pts, band: xs.filter(inside).map((x) => [x, 0, f(x)]) }],
        guides: [{ points: [[p.K, 0], [p.K, fmax * 1.05]], label: 'K' }],
        yDomain: [0, fmax * 1.1],
      });
    },
  };
  onReference(() => sec.tier1(P()), sec);
  return sec;
}

// ---------------------------------------------------------------------------
// 05 Binomial trees.

const TR = { N: 100, method: 'crr', average: false, logError: false };
function treeExplore(host) {
  const ctl = el('div', 'section-ctl');
  host.appendChild(ctl);
  const chipsRow = el('div', 'ctl-chips');
  const methods = [['crr', 'CRR', 'Cox-Ross-Rubinstein: u = e^(σ√Δt), d = 1/u'], ['lr', 'Leisen-Reimer', 'odd N, probabilities from the Peizer-Pratt inversion, centred on the strike']].map(([id, text, title]) => {
    const c = chip(text, TR.method === id, () => {
      TR.method = id;
      methods.forEach((m, i) => setOn(m, ['crr', 'lr'][i] === id));
      avg.disabled = id !== 'crr';
      avg.classList.toggle('off', id !== 'crr');
      sectionChanged(sec);
    });
    c.title = title;
    return c;
  });
  const avg = chip('average N and N + 1', TR.average, () => {
    if (TR.method !== 'crr') return;
    TR.average = !TR.average;
    setOn(avg, TR.average);
    sectionChanged(sec);
  });
  avg.title = 'the mean of the CRR prices with N and N + 1 steps (CRR only)';
  chipsRow.append(...methods, avg);
  ctl.appendChild(chipsRow);
  const row = controlRow(ctl, [{ key: 'N', label: 'N', title: 'number of time steps of the tree', min: 2, max: 2000, step: 1 }], TR, () => sectionChanged(sec));
  row.row.style.setProperty('--cols', 2);
  host.appendChild(el('h4', 'chart-title', 'A tree with four steps'));
  const small = el('div', 'small-tree');
  host.appendChild(small);
  const status = statusLine(host);
  const pair = surfacePair(host);
  const readout = el('p', 'preadout small');
  host.appendChild(readout);
  host.appendChild(el('h4', 'chart-title', 'Error against N'));
  const zChips = el('div', 'ctl-chips');
  const scale = [['signed', 'signed error', false], ['log', 'log |error|', true]].map(([id, text, v]) => {
    const c = chip(text, TR.logError === v, () => {
      TR.logError = v;
      scale.forEach((s, i) => setOn(s, (i === 1) === TR.logError));
      sec.tier2(P(), false);
    });
    c.title = v ? 'absolute error on a log scale' : 'error with its sign, linear scale';
    return c;
  });
  zChips.append(el('span', 'blabel', 'Scale'), ...scale);
  host.appendChild(zChips);
  const zNote = el('p', 'muted small chart-sub');
  host.appendChild(zNote);
  const charts = { lin: null, log: null };
  const zHost = el('div');
  host.appendChild(zHost);
  let sPrice = null;
  let sErr = null;

  const treeOf = (p, opts = {}) => {
    const one = tree(p, { N: TR.N, method: TR.method, ...opts });
    if (TR.method !== 'crr' || !TR.average) return one;
    const two = tree(p, { N: TR.N + 1, method: 'crr', ...opts });
    const avgV = one.surface && two.surface ? one.surface.V.map((v, k) => (Number.isFinite(v) && Number.isFinite(two.surface.V[k]) ? (v + two.surface.V[k]) / 2 : NaN)) : null;
    return {
      ...one,
      price: (one.price + two.price) / 2, delta: (one.delta + two.delta) / 2, gamma: (one.gamma + two.gamma) / 2, theta: (one.theta + two.theta) / 2,
      surface: avgV ? { ...one.surface, V: avgV } : null,
    };
  };

  function drawSurfaces(p) {
    const grid = displayGrid(p);
    const t = treeOf(p, { display: grid });
    const q = t.q;
    status.innerHTML = `<span class="lab">tree</span> ${TR.method === 'lr' ? `Leisen-Reimer, N = ${t.nUsed}${t.nUsed !== TR.N ? ' (odd)' : ''}` : `CRR, N = ${TR.N}${TR.average ? ' and N + 1, averaged' : ''}`} · <span class="lab">q</span> ${fmt(q, 4)} ${t.valid ? '<span class="good">in (0, 1)</span>' : '<span class="bad">outside (0, 1): the tree allows an arbitrage</span>'}`;
    const V = t.surface.V;
    const ref = referenceSurface(p, grid);
    const lines = p.style === 'american' && t.boundary ? boundaryLine({ tau: Array.from(t.boundary, (_, n) => p.T - n * t.dt), S: t.boundary }, p, grid) : [];
    if (!sPrice) {
      pair.a.appendChild(el('p', 'panel-title small', 'price (tree, on its cone)'));
      sPrice = makeSurface(pair.a, grid, V, { lines, name: 'price' });
      pair.b.appendChild(el('p', 'panel-title small', 'error against the reference'));
      sErr = makeSurface(pair.b, grid, new Float64Array(V.length).fill(NaN), { mode: 'diverging', zLabel: 'error', name: 'error' });
    }
    sPrice.update({ x: grid.S, y: grid.tau.map(days), z: V, lines });
    sErr.update({ x: grid.S, y: grid.tau.map(days), z: ref ? V.map((v, k) => v - ref[k]) : new Float64Array(V.length).fill(NaN) });
    const rp = referencePrice(p);
    const rg = referenceGreeks(p);
    readout.innerHTML = rg && Number.isFinite(rp)
      ? `At S = ${fmt(p.S, 0)}, against the ${referenceLabel(p)}: ${greekLine(t, { ...rg, price: rp })}`
      : `At S = ${fmt(p.S, 0)}: price ${fmt(t.price, 4)} · computing the reference…`;
  }

  const sec = {
    tier1(p) {
      smallTree(small, tree(p, { N: 4, method: TR.method, extended: false, keepNodes: true }), p);
      if (TR.N <= 1000) drawSurfaces(p);
      else status.textContent = `N = ${TR.N}: computed when the slider is released`;
    },
    tier2(p, coarse) {
      if (coarse) return;
      if (TR.N > 1000) drawSurfaces(p);
      const ref = referencePrice(p);
      if (!Number.isFinite(ref)) {
        zNote.textContent = 'computing the reference…';
        return;
      }
      const Ns = Array.from({ length: 291 }, (_, i) => 10 + i);
      const conv = treeConvergence(p, { Ns, methods: ['crr', 'crr-avg'] });
      const odd = Ns.filter((n) => n % 2 === 1);
      const lr = treeConvergence(p, { Ns: odd, methods: ['lr'] });
      const e = (v) => (TR.logError ? Math.abs(v - ref) : v - ref);
      zNote.textContent = `Error of the price at S = ${fmt(p.S, 0)} against the ${referenceLabel(p)}, N = 10 to 300 (Leisen-Reimer: odd N), at the bar's model.`;
      const key = TR.logError ? 'log' : 'lin';
      for (const k of ['lin', 'log']) if (charts[k]) charts[k].node.style.display = k === key ? '' : 'none';
      if (!charts[key]) {
        const node = el('div');
        zHost.appendChild(node);
        charts[key] = { node, chart: lineChart(node, { height: 300, xLabel: 'N', yLabel: TR.logError ? '|error|' : 'error', yLog: TR.logError, valueFormat: (v) => d3.format('.3~e')(v) }) };
      }
      charts[key].chart.render({
        series: [
          { id: 'crr', label: 'CRR', color: '#7490E8', width: 1, points: Ns.map((n, i) => [n, e(conv.crr[i])]) },
          { id: 'avg', label: 'CRR, N and N + 1 averaged', color: C.ink, points: Ns.map((n, i) => [n, e(conv['crr-avg'][i])]) },
          { id: 'lr', label: 'Leisen-Reimer', color: C.neg, points: odd.map((n, i) => [n, e(lr.lr[i])]) },
        ],
        guides: TR.logError ? [] : [{ points: [[10, 0], [300, 0]], label: '' }],
      });
    },
  };
  onReference(() => {
    const p = P();
    sec.tier1(p);
    sec.tier2(p, false);
  }, sec);
  sec.row = row;
  return sec;
}

// The tree with four steps: nodes with S and V, exercised nodes outlined in red.
function smallTree(host, t, p) {
  const W = 1000;
  const H = 320;
  const n = t.nodes.S.length - 1;
  const xOf = (j) => 70 + (j * (W - 140)) / n;
  const yOf = (j, k) => (H - 24) / 2 - (2 * k - j) * 30;
  const parts = [];
  // Node (j, k): step j, k up moves; its children are (j + 1, k + 1) up and (j + 1, k) down.
  for (let j = 0; j < n; j++) for (let k = 0; k <= j; k++) {
    parts.push(`<line x1="${xOf(j)}" y1="${yOf(j, k)}" x2="${xOf(j + 1)}" y2="${yOf(j + 1, k + 1)}" data-from="${j}-${k}"/><line x1="${xOf(j)}" y1="${yOf(j, k)}" x2="${xOf(j + 1)}" y2="${yOf(j + 1, k)}" data-from="${j}-${k}"/>`);
  }
  for (let j = 0; j <= n; j++) for (let k = 0; k <= j; k++) {
    const ex = t.nodes.exercised && t.nodes.exercised[j][k];
    parts.push(`<g class="node${ex ? ' ex' : ''}" data-id="${j}-${k}" style="transform-origin: ${xOf(j)}px ${yOf(j, k)}px"><rect x="${xOf(j) - 46}" y="${yOf(j, k) - 18}" width="92" height="36" rx="2"/><text x="${xOf(j)}" y="${yOf(j, k) - 3}" text-anchor="middle">S ${fmt(t.nodes.S[j][k], 2)}</text><text x="${xOf(j)}" y="${yOf(j, k) + 12}" text-anchor="middle" class="v">V ${fmt(t.nodes.V[j][k], 3)}</text></g>`);
  }
  for (let j = 0; j <= n; j++) parts.push(`<text x="${xOf(j)}" y="${H - 6}" text-anchor="middle" class="t">t = ${fmt(days(t.nodes.t[j]), 1)} d</text>`);
  const hint = 'Hover a node: its value is computed from the two nodes one step ahead.';
  host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Binomial tree with four steps">${parts.join('')}</svg>` +
    `<p class="st-step small">${hint}</p>` +
    `<p class="muted small">u = ${fmt(t.u, 4)}, d = ${fmt(t.d, 4)}, q = ${fmt(t.q, 4)}${p.style === 'american' ? '; outlined in red: nodes where exercise is optimal' : ''}.</p>`;
  const svg = host.querySelector('svg');
  const step = host.querySelector('.st-step');
  const dt = t.nodes.t[1] - t.nodes.t[0];
  const disc = Math.exp(-p.r * dt);
  const payoff = (S) => (p.type === 'call' ? Math.max(S - p.K, 0) : Math.max(p.K - S, 0));
  const V = (j, k) => t.nodes.V[j][k];
  for (const g of svg.querySelectorAll('.node')) {
    const [j, k] = g.dataset.id.split('-').map(Number);
    g.addEventListener('pointerenter', () => {
      g.classList.add('hot');
      if (j < n) {
        svg.querySelector(`[data-id="${j + 1}-${k + 1}"]`).classList.add('kid');
        svg.querySelector(`[data-id="${j + 1}-${k}"]`).classList.add('kid');
        svg.querySelectorAll(`line[data-from="${j}-${k}"]`).forEach((l) => l.classList.add('hot'));
        const cont = disc * (t.q * V(j + 1, k + 1) + (1 - t.q) * V(j + 1, k));
        const sum = `e<sup>−rΔt</sup>[q · ${fmt(V(j + 1, k + 1), 3)} + (1 − q) · ${fmt(V(j + 1, k), 3)}] = ${fmt(disc, 4)} × [${fmt(t.q, 4)} · ${fmt(V(j + 1, k + 1), 3)} + ${fmt(1 - t.q, 4)} · ${fmt(V(j + 1, k), 3)}] = <span class="st-v">${fmt(cont, 3)}</span>`;
        step.innerHTML = p.style === 'american'
          ? `Step ${j}, S = ${fmt(t.nodes.S[j][k], 2)}: continuation ${sum}; exercise K − S = ${fmt(p.K - t.nodes.S[j][k], 3)}; V = the larger, <span class="st-v">${fmt(V(j, k), 3)}</span>.`
          : `Step ${j}, S = ${fmt(t.nodes.S[j][k], 2)}: V = ${sum}.`;
      } else {
        step.innerHTML = `Expiry, S = ${fmt(t.nodes.S[j][k], 2)}: V = payoff = ${p.type === 'call' ? '(S − K)<sup>+</sup>' : '(K − S)<sup>+</sup>'} = <span class="st-v">${fmt(payoff(t.nodes.S[j][k]), 3)}</span>.`;
      }
    });
    g.addEventListener('pointerleave', () => {
      svg.querySelectorAll('.hot, .kid').forEach((x) => x.classList.remove('hot', 'kid'));
      step.textContent = hint;
    });
  }
}

// "Where it breaks" for trees: q outside (0, 1).
function treeBreaks(host, tr) {
  const row = el('div', 'ctl-chips');
  const b = chip('q outside (0, 1)', false, () => {
    for (const [k, v] of Object.entries({ ...REFERENCE, sigma: 5, r: 15, T: 730 })) BAR.row.set(k, { value: v });
    caseId = null;
    BAR.cases.forEach((c) => setOn(c, false));
    tr.row.set('N', { value: 2 });
    modelChanged();
  });
  b.title = 'σ 5%, r 15%, T 730 days and N = 2: q = (e^(rΔt) − d)/(u − d) is above 1';
  row.appendChild(b);
  host.appendChild(row);
}

// ---------------------------------------------------------------------------
// 06 Monte Carlo.

const MC = { logN: 5, seed: 7, antithetic: false, control: false, straddle: false };
const LS = { logPaths: Math.log10(50000), dates: 50, basis: 'poly2', date: 25 };
const nOf = (logN) => Math.round(10 ** logN);
const sci = (v) => d3.format('.3~e')(v);
// What the Monte Carlo panels price: the bar's European product, the local straddle, or for
// the American put its European twin (the American put itself is the Longstaff-Schwartz panel).
const mcPayoff = (p) => (MC.straddle ? 'straddle' : p.type);
const mcRef = (p, payoff = mcPayoff(p)) => (payoff === 'straddle'
  ? bsPrice('call', p.S, p.K, p.T, p.sigma, p.r) + bsPrice('put', p.S, p.K, p.T, p.sigma, p.r)
  : bsPrice(payoff, p.S, p.K, p.T, p.sigma, p.r));
const mcName = (p) => (MC.straddle ? 'straddle' : p.style === 'american' ? 'European put (its American twin is priced by Longstaff-Schwartz below)' : PRODUCTS.find((x) => x.id === model.product).label.toLowerCase());

function mcExplore(host) {
  const ctl = el('div', 'section-ctl');
  host.appendChild(ctl);
  const chipsRow = el('div', 'ctl-chips');
  const toggle = (label, key, title) => {
    const c = chip(label, MC[key], () => {
      MC[key] = !MC[key];
      setOn(c, MC[key]);
      sectionChanged(sec);
    });
    c.title = title;
    return c;
  };
  const anti = toggle('antithetic', 'antithetic', 'antithetic variates: each normal Z drawn with its mirror −Z');
  const ctrl = toggle('control variate', 'control', 'control variate: the discounted stock, whose mean S is known');
  const strad = toggle('straddle', 'straddle', 'price a straddle (call plus put) in this section instead of the bar\'s product');
  chipsRow.append(anti, ctrl, el('span', 'chip-group'), strad);
  chipsRow.children[2].append(el('span', 'blabel', 'Product here'), strad);
  ctl.appendChild(chipsRow);
  const row = controlRow(ctl, [
    { key: 'logN', label: 'log₁₀ N', title: 'number of payoffs, on a log scale (3 is 1,000, 6 is 1,000,000)', min: 3, max: 6, step: 0.25 },
    { key: 'seed', label: 'seed', title: 'seed of the random number generator', min: 1, max: 100, step: 1 },
  ], MC, () => sectionChanged(sec));
  row.row.style.setProperty('--cols', 2);
  const nLine = el('p', 'pstatus small');
  host.appendChild(nLine);
  host.appendChild(el('h4', 'chart-title', 'Convergence'));
  const cNote = el('p', 'muted small chart-sub');
  host.appendChild(cNote);
  const conv = lineChart(host, { height: 300, xLabel: 'N', yLabel: 'price', xLog: true, valueFormat: (v) => fmt(v, 4) });
  host.appendChild(el('h4', 'chart-title', 'Variance reduction'));
  const vNote = el('p', 'muted small chart-sub');
  host.appendChild(vNote);
  const vTable = el('div');
  host.appendChild(vTable);
  host.appendChild(el('h4', 'chart-title', 'Price and error surfaces'));
  const sNote = el('p', 'muted small chart-sub');
  host.appendChild(sNote);
  const pair = surfacePair(host);
  let sPrice = null;
  let sErr = null;

  // Longstaff-Schwartz (American put only).
  host.appendChild(el('h4', 'chart-title', 'Longstaff-Schwartz'));
  const lsOff = el('p', 'muted small');
  host.appendChild(lsOff);
  const ls = el('div', 'lsm');
  host.appendChild(ls);
  const lsChips = el('div', 'ctl-chips');
  const bases = [['poly2', 'poly2', '1, x, x² in x = S/K'], ['poly3', 'poly3', '1, x, x², x³'], ['laguerre3', 'Laguerre', 'weighted Laguerre L₀, L₁, L₂ in x = S/K']].map(([id, text, title]) => {
    const c = chip(text, LS.basis === id, () => {
      LS.basis = id;
      bases.forEach((b, i) => setOn(b, ['poly2', 'poly3', 'laguerre3'][i] === id));
      runLsm(P());
    });
    c.title = title;
    return c;
  });
  lsChips.append(el('span', 'blabel', 'Basis'), ...bases);
  ls.appendChild(lsChips);
  const lsRow = controlRow(ls, [
    { key: 'logPaths', label: 'log₁₀ paths', title: 'number of paths in each of the two sets (4 is 10,000; 5.3 is 200,000)', min: 4, max: Math.log10(200000), step: 0.05 },
    { key: 'dates', label: 'D', title: 'number of exercise dates, evenly spaced up to expiry', min: 10, max: 100, step: 1 },
    { key: 'date', label: 'scatter date', title: 'the exercise date shown in the scatter', min: 1, max: 49, step: 1 },
  ], LS, (key) => (key === 'date' ? drawScatter() : runLsm(P())));
  lsRow.row.style.setProperty('--cols', 3);
  const lsLine = el('p', 'pstatus small');
  ls.appendChild(lsLine);
  const lsBusy = busyLine(lsLine);
  const lsPanels = el('div', 'panels');
  const la = el('div', 'panel');
  const lb = el('div', 'panel');
  lsPanels.append(la, lb);
  ls.appendChild(lsPanels);
  la.appendChild(el('p', 'panel-title small', 'regression at the scatter date (in-the-money paths)'));
  lb.appendChild(el('p', 'panel-title small', 'exercise boundary'));
  const scatterChart = lineChart(la, { height: 300, xLabel: 'S', yLabel: 'value', valueFormat: (v) => fmt(v, 3) });
  const boundChart = lineChart(lb, { height: 300, xLabel: 't (days)', yLabel: 'S*', valueFormat: (v) => fmt(v, 2) });
  let lsRes = null;

  function drawScatter() {
    if (!lsRes || !lsRes.scatter) return;
    const sc = lsRes.scatter[Math.min(LS.date, LS.dates - 1)];
    if (!sc) return;
    scatterChart.render({
      series: [
        { id: 'cf', label: 'discounted cash flow', color: GREY, noLine: true, dots: true, dotRadius: 1.6, dotOpacity: 0.6, points: sc.S.map((s, i) => [s, sc.cf[i]]) },
        { id: 'fit', label: 'fitted continuation', color: C.accent, points: sc.curve.S.map((s, i) => [s, sc.curve.V[i]]) },
        { id: 'int', label: 'intrinsic K − S', color: C.ink, dash: '5 4', points: sc.intrinsic.S.map((s, i) => [s, sc.intrinsic.V[i]]) },
      ],
    });
  }
  function runLsm(p) {
    if (p.style !== 'american') return;
    lsRow.set('date', { max: LS.dates - 1, value: Math.min(LS.date, LS.dates - 1) });
    lsBusy.start('computing Longstaff-Schwartz');
    runJob('lsm', 'lsm', { p, opts: { paths: nOf(LS.logPaths), dates: LS.dates, basis: LS.basis, seed: MC.seed, scatterDate: 'all' } }, {
      onResult: (res, ms) => {
        lsRes = res;
        const ref = referencePrice(p);
        lsBusy.done(`<span class="lab">LSM</span> ${fmt(res.price, 4)} ± ${fmt(1.96 * res.se, 4)} <span class="muted">(95%, ${nOf(LS.logPaths).toLocaleString('en-US')} paths, ${LS.dates} dates, basis ${LS.basis}, ${(ms / 1000).toFixed(1)} s)</span> · <span class="lab">${referenceLabel(p)}</span> ${Number.isFinite(ref) ? fmt(ref, 4) : 'computing…'}`);
        drawScatter();
        const pde = REF.american?.boundary;
        boundChart.render({
          series: [
            { id: 'lsm', label: 'Longstaff-Schwartz', color: C.accent, dots: true, points: Array.from(res.boundary.t, (t, i) => [days(t), res.boundary.S[i]]) },
            { id: 'pde', label: 'PDE reference', color: C.ink, dash: '5 4', points: pde ? pde.tau.map((tau, i) => [days(p.T - tau), pde.S[i]]).reverse() : [] },
          ],
        });
      },
      onError: (msg) => lsBusy.done(`<span class="bad">${msg}</span>`),
    });
  }

  const sec = {
    tier1(p) {
      nLine.innerHTML = `<span class="lab">N</span> ${nOf(MC.logN).toLocaleString('en-US')} payoffs · <span class="lab">product</span> ${mcName(p)}`;
      const american = p.style === 'american';
      ls.style.display = american ? '' : 'none';
      lsOff.textContent = american ? '' : 'Longstaff-Schwartz prices the American put: choose American put in the bar.';
    },
    tier2(p, coarse) {
      const payoff = mcPayoff(p);
      const ref = mcRef(p, payoff);
      // Surfaces: common random numbers, 2e4 payoffs per cell at most (coarse 15 x 15 while
      // dragging, 41 x 31 on release).
      const grid = displayGrid(p, coarse);
      const Ns = Math.min(nOf(MC.logN), 20000);
      const s = mcSurface({ ...p, type: payoff === 'straddle' ? 'call' : payoff }, { N: Ns, seed: MC.seed, display: grid, antithetic: MC.antithetic, control: MC.control ? 'stock' : null, payoff });
      const refS = new Float64Array(s.V.length);
      grid.tau.forEach((tau, j) => grid.S.forEach((x, i) => {
        refS[j * grid.S.length + i] = mcRef({ ...p, S: x, T: tau }, payoff);
      }));
      sNote.textContent = `${Ns.toLocaleString('en-US')} payoffs per cell, the same normals in every cell, against the closed form${coarse ? ' (coarse grid while dragging)' : ''}.`;
      if (!sPrice) {
        pair.a.appendChild(el('p', 'panel-title small', 'price (Monte Carlo)'));
        sPrice = makeSurface(pair.a, grid, s.V, { name: 'price' });
        pair.b.appendChild(el('p', 'panel-title small', 'error against the closed form'));
        sErr = makeSurface(pair.b, grid, s.V.map((v, k) => v - refS[k]), { mode: 'diverging', zLabel: 'error', name: 'error' });
      } else {
        sPrice.update({ x: grid.S, y: grid.tau.map(days), z: s.V });
        sErr.update({ x: grid.S, y: grid.tau.map(days), z: s.V.map((v, k) => v - refS[k]) });
      }
      if (coarse) return;
      // Convergence of one run, with its 95% band.
      const c = mcConvergence(p, { Nmax: nOf(MC.logN), seed: MC.seed, antithetic: MC.antithetic, control: MC.control ? 'stock' : null, payoff });
      cNote.textContent = `Running estimate of one run with its 95% band (±1.96 standard errors) at N = 2^k, against the closed form ${fmt(ref, 4)}.`;
      conv.render({
        series: [
          { id: 'est', label: 'estimate', color: C.accent, dots: true, points: c.N.map((n, i) => [n, c.price[i]]), band: c.N.map((n, i) => [n, c.price[i] - 1.96 * c.se[i], c.price[i] + 1.96 * c.se[i]]) },
          { id: 'ref', label: 'closed form', color: C.ink, dash: '5 4', points: [[c.N[0], ref], [c.N[c.N.length - 1], ref]] },
        ],
      });
      // Variance reduction at N = 1e5.
      const N = 100000;
      // Every estimator runs once to warm up, then three times; the fastest time is kept, so
      // the first one does not pay for compiling the code.
      const variants = [['plain', {}], ['antithetic', { antithetic: true }], ['control variate', { control: 'stock' }], ['both', { antithetic: true, control: 'stock' }]];
      for (const [, o] of variants) mcEuropean(p, { N, seed: MC.seed, payoff, ...o });
      const runs = variants.map(([name, o]) => {
        let e = null;
        let t = Infinity;
        for (let k = 0; k < 3; k++) {
          const t0 = performance.now();
          e = mcEuropean(p, { N, seed: MC.seed, payoff, ...o });
          t = Math.min(t, performance.now() - t0);
        }
        return { name, e, t: Math.max(t, 0.01) };
      });
      const base = runs[0];
      vNote.textContent = `N = 100,000 payoffs each (time: the fastest of three runs). Efficiency relative to plain = (variance × time of plain) / (variance × time), variance per payoff = se² × N.`;
      vTable.innerHTML = `<div class="table-wrap"><table class="r2 r3 r4 r5 r6"><colgroup><col style="width: 22%"><col style="width: 16%"><col style="width: 16%"><col style="width: 18%"><col style="width: 12%"><col style="width: 16%"></colgroup><thead><tr><th>Estimator</th><th>Price</th><th>Std error</th><th>Variance per payoff</th><th>Time (ms)</th><th>Efficiency</th></tr></thead><tbody>${runs.map((r) => `<tr><td>${r.name}</td><td>${fmt(r.e.price, 4)}</td><td>${fmt(r.e.se, 5)}</td><td>${fmt(r.e.variancePerPayoff, 3)}</td><td>${fmt(r.t, 1)}</td><td>${r.e.variancePerPayoff > 0 && base.e.variancePerPayoff > 0 ? fmt((base.e.variancePerPayoff * base.t) / (r.e.variancePerPayoff * r.t), 2) : '<span class="na" title="no payoff is positive: the variance is zero">n/a</span>'}</td></tr>`).join('')}</tbody></table></div>`;
      if (p.style === 'american') runLsm(p);
    },
  };
  onReference(() => {
    if (lsRes) runLsm(P());
  }, sec);
  return sec;
}

// "Where it breaks" for Monte Carlo: antithetic on the straddle, the deep out-of-the-money call.
function mcBreaks(host, mcMount) {
  const row = el('div', 'ctl-chips');
  const setChips = () => {
    const chips = mcMount.querySelectorAll('.section-ctl > .ctl-chips .chip');
    setOn(chips[0], MC.antithetic);
    setOn(chips[1], MC.control);
    setOn(chips[2], MC.straddle);
  };
  const hooks = [
    ['Antithetic on the straddle', 'the straddle with antithetic variates on: compare its efficiency with plain', () => Object.assign(MC, { antithetic: true, control: false, straddle: true })],
    ['Deep out-of-the-money call', 'the call at S = 60, K = 100: most payoffs are zero', () => {
      Object.assign(MC, { antithetic: false, control: false, straddle: false });
      model.product = 'call';
      BAR.products.forEach((c, i) => setOn(c, PRODUCTS[i].id === 'call'));
      applyCase('deep-otm', true);
    }],
  ];
  for (const [label, title, fn] of hooks) {
    const b = chip(label, false, () => {
      fn();
      setChips();
      modelChanged();
    });
    b.title = title;
    row.appendChild(b);
  }
  host.appendChild(row);
}

// ---------------------------------------------------------------------------
// 07 Greeks by simulation (tier 3: both charts in the worker).

const GK = { logN: 5, seed: 7 };
function greeksExplore(host) {
  const ctl = el('div', 'section-ctl');
  host.appendChild(ctl);
  controlRow(ctl, [
    { key: 'logN', label: 'log₁₀ N', title: 'number of payoffs per estimate, on a log scale', min: 3, max: 6, step: 0.25 },
    { key: 'seed', label: 'seed', title: 'seed of the random number generator', min: 1, max: 100, step: 1 },
  ], GK, () => sectionChanged(sec)).row.style.setProperty('--cols', 2);
  host.appendChild(el('h4', 'chart-title', 'Error against the bump size h'));
  const hLine = el('p', 'pstatus small');
  host.appendChild(hLine);
  const hBusy = busyLine(hLine);
  const row = el('div', 'panels');
  const a = el('div', 'panel');
  const b = el('div', 'panel');
  row.append(a, b);
  host.appendChild(row);
  a.appendChild(el('p', 'panel-title small', 'delta'));
  b.appendChild(el('p', 'panel-title small', 'gamma'));
  const eFmt = (v) => sci(v);
  const cD = lineChart(a, { height: 300, xLabel: 'h', yLabel: '|error|', xLog: true, yLog: true, valueFormat: eFmt });
  const cG = lineChart(b, { height: 300, xLabel: 'h', yLabel: '|error|', xLog: true, yLog: true, valueFormat: eFmt });
  host.appendChild(el('h4', 'chart-title', 'Delta of a digital call'));
  const dLine = el('p', 'pstatus small');
  host.appendChild(dLine);
  const dBusy = busyLine(dLine);
  const cDig = lineChart(host, { height: 300, xLabel: 'N', yLabel: 'delta', xLog: true, valueFormat: (v) => fmt(v, 5) });

  const sec = {
    tier1() {},
    tier2(p, coarse) {
      if (coarse) return;
      const N = nOf(GK.logN);
      const type = p.type;
      const g = bsGreeks(type, p.S, p.K, p.T, p.sigma, p.r);
      hBusy.start('computing');
      runJob('greeks-h', 'mcGreeksSweep', { p: { ...p, style: 'european' }, opts: { N, seed: GK.seed, payoff: type } }, {
        onResult: (res, ms) => {
          hBusy.done(`European ${type}, N = ${N.toLocaleString('en-US')} per estimate, against the closed form; bands: ±1.96 standard errors (${(ms / 1000).toFixed(1)} s).`);
          const series = (key, ref) => [['crn', 'common random numbers', C.accent, null], ['indep', 'independent normals', C.neg, '5 4']].map(([id, label, color, dash]) => ({
            id, label, color, dash, dots: true,
            points: res.h.map((h, i) => [h, Math.abs(res[id][i][key].value - ref)]),
            // +-1.96 se; on the log axis the lower edge stops at a tenth of the error (an error
            // bar reaching zero has no end on a log scale).
            band: res.h.map((h, i) => {
              const e = Math.abs(res[id][i][key].value - ref);
              const w = 1.96 * res[id][i][key].se;
              return [h, Math.max(e - w, e / 10), e + w];
            }),
          }));
          cD.render({ series: series('delta', g.delta), xTicks: res.h });
          cG.render({ series: series('gamma', g.gamma), xTicks: res.h });
        },
        onError: (msg) => hBusy.done(`<span class="bad">${msg}</span>`),
      });
      dBusy.start('computing');
      const dg = digitalGreeks('call', p.S, p.K, p.T, p.sigma, p.r, 1).delta;
      runJob('greeks-digital', 'mcDeltaConvergence', { p, opts: { Nmax: 2 ** Math.round(Math.log2(Math.max(N, 1024))), seed: GK.seed, payoff: 'digital' } }, {
        onResult: (res) => {
          dBusy.done(`Digital call paying 1, against the closed form ${fmt(dg, 5)}; the band: ±1.96 standard errors of the likelihood ratio estimate.`);
          cDig.render({
            series: [
              { id: 'lr', label: 'likelihood ratio', color: C.accent, dots: true, points: res.N.map((n, i) => [n, res.lr[i].value]), band: res.N.map((n, i) => [n, res.lr[i].value - 1.96 * res.lr[i].se, res.lr[i].value + 1.96 * res.lr[i].se]) },
              { id: 'pw', label: 'pathwise', color: C.neg, dots: true, points: res.N.map((n, i) => [n, res.pathwise[i].value]) },
              { id: 'cf', label: 'closed form', color: C.ink, dash: '5 4', points: [[res.N[0], dg], [res.N[res.N.length - 1], dg]] },
            ],
          });
        },
        onError: (msg) => dBusy.done(`<span class="bad">${msg}</span>`),
      });
    },
  };
  return sec;
}

// ---------------------------------------------------------------------------
// 08 Fourier and Heston.

let HESTON_FILE = null;
const HS_DEFAULT = { v0: 0.04, kappa: 2, theta: 0.04, xi: 0.5, rho: -0.7, log2N: 7 };
const HS = { ...HS_DEFAULT, bsSurface: false, diff: false };
const hestonOf = () => ({ v0: HS.v0, kappa: HS.kappa, theta: HS.theta, xi: HS.xi, rho: HS.rho });
const cosN = () => 2 ** Math.round(HS.log2N);

function fourierExplore(host) {
  const ctl = el('div', 'section-ctl');
  host.appendChild(ctl);
  const row = controlRow(ctl, [
    { key: 'v0', label: 'v₀', title: 'variance today (σ² of the instantaneous volatility)', min: 0.005, max: 0.25, step: 0.005 },
    { key: 'kappa', label: 'κ', title: 'speed of mean reversion of the variance, per year', min: 0.1, max: 10, step: 0.1 },
    { key: 'theta', label: 'θ', title: 'long-run variance', min: 0.005, max: 0.25, step: 0.005 },
    { key: 'xi', label: 'ξ', title: 'volatility of the variance', min: 0.05, max: 1.5, step: 0.05 },
    { key: 'rho', label: 'ρ', title: 'correlation between the stock and its variance', min: -0.95, max: 0.5, step: 0.05 },
    { key: 'log2N', label: 'log₂ N', title: 'number of COS terms, on a log scale (7 is 128)', min: 4, max: 9, step: 1 },
  ], HS, () => sectionChanged(sec));
  row.row.style.setProperty('--cols', 3);
  const feller = el('p', 'pstatus small');
  host.appendChild(feller);

  host.appendChild(el('h4', 'chart-title', 'Implied volatility surface'));
  const ivChips = el('div', 'ctl-chips');
  const ivModes = [[false, 'Heston', 'implied volatilities of the Heston prices (COS)'], [true, 'Black-Scholes at σ_eff', 'Black-Scholes with the same expected average variance: flat in the strike']].map(([v, text, title]) => {
    const c = chip(text, HS.bsSurface === v, () => {
      HS.bsSurface = v;
      ivModes.forEach((m, i) => setOn(m, (i === 1) === HS.bsSurface));
      sec.tier1(P());
    });
    c.title = title;
    return c;
  });
  ivChips.append(...ivModes);
  host.appendChild(ivChips);
  const ivNote = el('p', 'muted small chart-sub');
  host.appendChild(ivNote);
  const ivHost = el('div', 'panel wide');
  host.appendChild(ivHost);
  let ivSurf = null;

  host.appendChild(el('h4', 'chart-title', 'Price surface under Heston'));
  const pChips = el('div', 'ctl-chips');
  const pModes = [[false, 'Heston price', 'the Heston price on (S, τ)'], [true, 'Heston − BS(σ_eff)', 'the difference with Black-Scholes at σ_eff for each τ']].map(([v, text, title]) => {
    const c = chip(text, HS.diff === v, () => {
      HS.diff = v;
      pModes.forEach((m, i) => setOn(m, (i === 1) === HS.diff));
      sec.tier1(P());
    });
    c.title = title;
    return c;
  });
  pChips.append(...pModes);
  host.appendChild(pChips);
  const pNote = el('p', 'muted small chart-sub');
  host.appendChild(pNote);
  const pHost = el('div', 'panel wide');
  host.appendChild(pHost);
  let pSurf = null;

  host.appendChild(el('h4', 'chart-title', 'Convergence of COS, and Monte Carlo for contrast'));
  const cNote = el('p', 'muted small chart-sub');
  host.appendChild(cNote);
  const cRow = el('div', 'panels');
  const ca = el('div', 'panel');
  const cb = el('div', 'panel');
  cRow.append(ca, cb);
  host.appendChild(cRow);
  ca.appendChild(el('p', 'panel-title small', 'COS: error against the number of terms'));
  cb.appendChild(el('p', 'panel-title small', 'Monte Carlo: standard error against the number of paths'));
  const eFmt = (v) => sci(v);
  const cosChart = lineChart(ca, { height: 300, xLabel: 'N terms', yLabel: '|error|', xLog: true, yLog: true, valueFormat: eFmt });
  const mcChart = lineChart(cb, { height: 300, xLabel: 'N paths', yLabel: 'std error', xLog: true, yLog: true, valueFormat: eFmt });

  host.appendChild(el('h4', 'chart-title', 'The trap: two forms of the characteristic function'));
  const tChips = el('div', 'ctl-chips');
  const trapChip = chip('trap case', false, () => {
    const t = HESTON_FILE?.trap;
    if (!t) return;
    applyCase('reference', true);
    for (const k of ['v0', 'kappa', 'theta', 'xi', 'rho']) row.set(k, { value: t.params[k] });
    modelChanged();
  });
  trapChip.title = 'load the preset where the original form jumps (S = K = 100, r = 4%)';
  const defChip = chip('Heston defaults', false, () => {
    for (const k of Object.keys(HS_DEFAULT)) row.set(k, { value: HS_DEFAULT[k] });
    sectionChanged(sec);
  });
  defChip.title = 'v₀ 0.04, κ 2, θ 0.04, ξ 0.5, ρ −0.7, 128 terms';
  tChips.append(trapChip, defChip);
  host.appendChild(tChips);
  const tNote = el('p', 'muted small chart-sub');
  host.appendChild(tNote);
  const trapChart = lineChart(host, { height: 300, xLabel: 'T (years)', yLabel: 'price', valueFormat: (v) => fmt(v, 4) });

  host.appendChild(el('h4', 'chart-title', 'Check with Monte Carlo'));
  const vRow = el('div', 'ctl-chips');
  const vBtn = chip('Check with Monte Carlo', false, () => runCheck(P()));
  vBtn.title = 'Heston paths by the QE scheme, 200,000 paths, 100 steps per year, in the background';
  vRow.appendChild(vBtn);
  host.appendChild(vRow);
  const vLine = el('p', 'pstatus small');
  host.appendChild(vLine);
  const vBusy = busyLine(vLine);

  const typeOf = (p) => p.type; // the American put is priced as its European twin here
  function runCheck(p) {
    const h = hestonOf();
    const q = { ...p, type: typeOf(p) };
    const steps = Math.max(1, Math.round(100 * p.T));
    const ref = cos(q, { model: 'heston', heston: h, N: 1024 }).price;
    vBusy.start('simulating 200,000 Heston paths');
    runJob('heston-check', 'mcHeston', { p: q, heston: h, opts: { N: 200000, steps, scheme: 'qe', seed: 7 } }, {
      onResult: (res, ms) => {
        const z = (res.price - ref) / res.se;
        vBusy.done(`<span class="lab">COS (N = 1024)</span> ${fmt(ref, 4)} · <span class="lab">Monte Carlo (QE, ${steps} steps)</span> ${fmt(res.price, 4)} ± ${fmt(1.96 * res.se, 4)} <span class="muted">(95%, ${(ms / 1000).toFixed(1)} s)</span> · <span class="${Math.abs(z) <= 1.96 ? 'good' : 'bad'}">${Math.abs(z) <= 1.96 ? 'inside' : 'outside'} the band</span> (z = ${fmt(z, 2)})`);
      },
      onError: (msg) => vBusy.done(`<span class="bad">${msg}</span>`),
    });
  }

  const sec = {
    tier1(p) {
      const h = hestonOf();
      const N = cosN();
      const fl = 2 * h.kappa * h.theta;
      feller.innerHTML = `<span class="lab">Feller</span> 2κθ = ${fmt(fl, 4)}, ξ² = ${fmt(h.xi * h.xi, 4)}: <span class="${fl >= h.xi * h.xi ? 'good' : 'bad'}">${fl >= h.xi * h.xi ? 'satisfied' : 'violated'}</span> · <span class="lab">COS terms</span> ${N} · <span class="lab">product</span> ${p.style === 'american' ? 'European put (Fourier prices European options)' : productName()}`;
      // Implied volatility surface on (K, T), out-of-the-money options.
      const Ks = lin(0.7 * p.S, 1.3 * p.S, 25);
      const Ts = lin(1 / 12, 2, 20);
      const calls = cosGrid({ ...p, type: 'call' }, { model: 'heston', heston: h, N, Ks, Ts }).price;
      const iv = new Float64Array(Ks.length * Ts.length);
      Ts.forEach((T, j) => {
        const se = sigmaEff(h, T);
        Ks.forEach((K, i) => {
          const k = j * Ks.length + i;
          if (HS.bsSurface) {
            iv[k] = 100 * se;
            return;
          }
          const c = calls[k];
          const F = p.S * Math.exp(p.r * T);
          const put = K < F;
          const v = put ? c - p.S + K * Math.exp(-p.r * T) : c;
          iv[k] = 100 * impliedVol(v, { S: p.S, K, T, r: p.r, type: put ? 'put' : 'call' });
        });
      });
      ivNote.textContent = HS.bsSurface ? 'Black-Scholes at σ_eff(T): flat in the strike, moving with T only.' : `Implied volatility (%) of Heston prices (COS, ${N} terms), from out-of-the-money options, K from 0.7 S to 1.3 S, T from 1 month to 2 years.`;
      const ivReadout = (k, t, v) => ({ head: `K ${fmt(k, 1)} · T ${fmt(t, 2)} years`, rows: [['implied vol', `${fmt(v, 2)}%`]] });
      if (!ivSurf) ivSurf = surface3d(ivHost, { x: Ks, y: Ts, z: iv, xLabel: 'K', yLabel: 'T (years)', zLabel: 'implied vol (%)', readout: ivReadout });
      else ivSurf.update({ x: Ks, y: Ts, z: iv });
      // Price surface on (S, tau), or the difference with BS at sigma_eff.
      const grid = displayGrid(p);
      const q = { ...p, type: typeOf(p) };
      const hp = cosGrid(q, { model: 'heston', heston: h, N, Ss: grid.S, Ts: grid.tau }).price;
      const z = HS.diff ? hp.map((v, k) => {
        const j = Math.floor(k / grid.S.length);
        const i = k % grid.S.length;
        return v - bsPrice(q.type, grid.S[i], p.K, grid.tau[j], sigmaEff(h, grid.tau[j]), p.r);
      }) : hp;
      pNote.textContent = HS.diff ? 'Heston price minus Black-Scholes at σ_eff(τ), on (S, τ).' : `Heston price of the ${q.type} (COS, ${N} terms), on (S, τ).`;
      if (!pSurf) pSurf = makeSurface(pHost, grid, z, { name: 'price' });
      pSurf.update({ x: grid.S, y: grid.tau.map(days), z, mode: HS.diff ? 'diverging' : 'value', zLabel: HS.diff ? 'difference' : 'price' });
    },
    tier2(p, coarse) {
      if (coarse) return;
      const h = hestonOf();
      const q = { ...p, type: typeOf(p) };
      // COS convergence: BS against the closed form, Heston against COS with 1024 terms.
      const Ns = [8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512];
      const pa = { ...q, S: p.S };
      const exact = bsPrice(q.type, p.S, p.K, p.T, p.sigma, p.r);
      const hRef = cos(pa, { model: 'heston', heston: h, N: 1024 }).price;
      const floor = 1e-16;
      cosChart.render({
        series: [
          { id: 'bs', label: 'Black-Scholes', color: C.ink, dots: true, points: Ns.map((n) => [n, Math.max(Math.abs(cos(pa, { N: n }).price - exact), floor)]) },
          { id: 'heston', label: 'Heston', color: C.accent, dots: true, points: Ns.map((n) => [n, Math.max(Math.abs(cos(pa, { model: 'heston', heston: h, N: n }).price - hRef), floor)]) },
        ],
        xTicks: [8, 16, 32, 64, 128, 256, 512],
      });
      // Monte Carlo standard error sd / sqrt(N), sd of the payoff from 20,000 Black-Scholes
      // draws at sigma_eff(T) (the same expected variance).
      const se0 = mcEuropean({ ...q, sigma: sigmaEff(h, p.T) }, { N: 20000, seed: 7 }).se * Math.sqrt(20000);
      const Np = [1e2, 1e3, 1e4, 1e5, 1e6, 1e7];
      mcChart.render({ series: [{ id: 'mc', label: 'Monte Carlo, 1/√N', color: C.neg, points: Np.map((n) => [n, se0 / Math.sqrt(n)]) }], xTicks: Np });
      cNote.textContent = `At the bar's S, K and T. COS: ${q.type} price error, Black-Scholes against the closed form, Heston against COS with 1024 terms. Monte Carlo: the standard error sd/√N of the same option (sd of the payoff from 20,000 draws at σ_eff).`;
      // The trap: price against T for the two forms, at the current Heston parameters.
      const Ts = lin(0.1, 10, 100);
      const a = cosGrid(q, { model: 'heston', heston: h, N: cosN(), Ks: [p.K], Ts }).price;
      const b = cosGrid(q, { model: 'heston', heston: h, N: cosN(), Ks: [p.K], Ts, form: 'original' }).price;
      let worst = 0;
      Ts.forEach((T, j) => {
        worst = Math.max(worst, Math.abs(b[j] - a[j]) / Math.abs(a[j]));
      });
      tNote.textContent = `${q.type} price against T at the bar's S and K, COS with ${cosN()} terms; largest gap between the two forms: ${fmt(100 * worst, 2)}% of the price.`;
      trapChart.render({
        series: [
          { id: 'trap', label: 'corrected form', color: C.ink, points: Ts.map((T, j) => [T, a[j]]) },
          { id: 'orig', label: 'original form', color: C.neg, dash: '5 4', points: Ts.map((T, j) => [T, b[j]]) },
        ],
      });
    },
  };
  return sec;
}

// ---------------------------------------------------------------------------
// Layout helpers shared by both pages.

// A div.fbox in the page holds one display formula (div.eq) and, optionally, its
// derivations (details.derivation): it becomes the site's formula box, the formula
// centred in a frame with a "Derivation ↓" toggle that opens the derivation inside it.
export function formulaBoxes(root) {
  for (const w of root.querySelectorAll('div.fbox')) {
    const eqs = [...w.querySelectorAll(':scope > .eq')];
    const formula = el('div');
    for (const e of eqs) formula.append(...e.childNodes);
    w.replaceWith(formulaBox(formula, [...w.querySelectorAll(':scope > details.derivation')]));
  }
}

// One chart at a time: the children of an Explore mount are split into panels, each
// starting at an h4.chart-title (its label) or at an untitled chart; the controls and
// the status line before the first panel stay visible. A row of chips switches panels.
// Returns {show(label)}; does nothing with fewer than two panels.
const VISUAL = ['panels', 'panel', 'pchart', 'small-tree', 'lsm', 'table-wrap'];
const isVisual = (n) => VISUAL.some((c) => n.classList.contains(c)) || (n.tagName === 'DIV' && !n.className);
export function panelTabs(mount, { untitled = 'Surfaces', rename = {} } = {}) {
  const kids = [...mount.children];
  const segs = [];
  let cur = null;
  kids.forEach((n, i) => {
    const next = kids[i + 1];
    const startsTitled = n.tagName === 'H4' && n.classList.contains('chart-title');
    const statusBeforeChart = n.matches('p.pstatus') && next && isVisual(next) && cur && cur.els.some(isVisual);
    const untitledChart = isVisual(n) && (!cur || cur.els.some(isVisual));
    if (startsTitled) cur = { label: n.textContent.trim(), els: [] };
    else if (statusBeforeChart || untitledChart) cur = { label: untitled, els: [] };
    else if (!cur) return; // controls and status before the first panel
    if (cur !== segs.at(-1)) segs.push(cur);
    cur.els.push(n);
  });
  if (segs.length < 2) return { show() {} };
  const row = el('div', 'ctl-chips panel-tabs');
  row.appendChild(el('span', 'tabs-label small muted', 'Show'));
  const chips = segs.map((sg) => {
    const c = el('button', 'chip', rename[sg.label] || sg.label);
    c.type = 'button';
    c.addEventListener('click', () => show(sg.label));
    row.appendChild(c);
    return c;
  });
  segs[0].els[0].before(row);
  function show(label) {
    const k = Math.max(0, segs.findIndex((sg) => sg.label === label || rename[sg.label] === label));
    segs.forEach((sg, i) => sg.els.forEach((n) => { n.style.display = i === k ? '' : 'none'; }));
    chips.forEach((c, i) => setOn(c, i === k));
  }
  show(segs[0].label);
  return { show, row };
}

// Whole subsections as tabs: the div.xpanel children of a div.xtabs (each with a
// data-label) are shown one at a time, with a row of chips above them.
const XTABS = new WeakMap();
export function blockTabs(root) {
  for (const box of root.querySelectorAll('div.xtabs')) {
    const panels = [...box.querySelectorAll(':scope > .xpanel')];
    if (panels.length < 2) continue;
    const row = el('div', 'ctl-chips panel-tabs');
    row.appendChild(el('span', 'tabs-label small muted', 'Show'));
    const chips = panels.map((pn, i) => {
      const c = el('button', 'chip', pn.dataset.label);
      c.type = 'button';
      c.addEventListener('click', () => show(i));
      row.appendChild(c);
      return c;
    });
    box.prepend(row);
    function show(k) {
      panels.forEach((pn, i) => { pn.style.display = i === k ? '' : 'none'; });
      chips.forEach((c, i) => setOn(c, i === k));
    }
    panels.forEach((pn, i) => XTABS.set(pn, () => show(i)));
    show(0);
  }
}
// Shows the tab that holds a node, if it is in a hidden one.
export function revealPanel(node) {
  const pn = node && node.closest('.xpanel');
  if (pn && XTABS.has(pn)) XTABS.get(pn)();
}

// The chips of a "Where it breaks" row also open the panel that shows the case and
// bring it into view. panelOf: one label per chip, in order.
export function breaksToPanels(breaksMount, tabs, panelOf) {
  breaksMount.querySelectorAll('.chip').forEach((c, i) => c.addEventListener('click', () => {
    if (!panelOf[i]) return;
    tabs.show(panelOf[i]);
    (tabs.row || breaksMount).scrollIntoView({ behavior: 'smooth', block: 'center' });
    // A brief outline on the chart that the case changed.
    const shown = tabs.row ? [...tabs.row.parentElement.children].filter((x) => x.style.display !== 'none' && /\b(panels|panel|pchart)\b/.test(x.className)) : [];
    shown.forEach((x) => {
      x.classList.remove('flash');
      void x.offsetWidth;
      x.classList.add('flash');
    });
  }));
}

// ---------------------------------------------------------------------------
// Start.

async function start() {
  injectHeader();
  const main = q1('main.price');
  formulaBoxes(main);
  wrapDerivations(main);
  renderMath(main);
  toc(q1('.toc'), [
    ['overview', '01', 'Overview'], ['pde', '02', 'The Black-Scholes PDE'], ['finite-differences', '03', 'Finite differences'],
    ['risk-neutral', '04', 'Risk-neutral pricing'], ['trees', '05', 'Binomial trees'], ['monte-carlo', '06', 'Monte Carlo'],
    ['mc-greeks', '07', 'Greeks by simulation'], ['fourier', '08', 'Fourier and Heston'],
  ].map(([id, n, label]) => ({ id, n, label })));
  [AMERICAN_FILE, HESTON_FILE] = await Promise.all(['american-put-reference.json', 'heston-reference.json'].map((f) => fetch(`${GEN}${f}`).then((r) => r.json()).catch(() => null)));
  bar(mountOf('bar'));
  overviewFigure(mountOf('overview-figure'));
  sections.push(pdeExplore(mountOf('pde-explore')));
  const fd = fdExplore(mountOf('fd-explore'));
  sections.push(fd);
  fdBreaks(mountOf('fd-breaks'), fd);
  sections.push(rnExplore(mountOf('rn-explore')));
  const tr = treeExplore(mountOf('tree-explore'));
  sections.push(tr);
  treeBreaks(mountOf('tree-breaks'), tr);
  sections.push(mcExplore(mountOf('mc-explore')));
  mcBreaks(mountOf('mc-breaks'), mountOf('mc-explore'));
  sections.push(greeksExplore(mountOf('greeks-explore')));
  sections.push(fourierExplore(mountOf('fourier-explore')));
  syncFdChips = () => {
    // Keep the section's chips in step with FD after a hook changed it.
    const chips = mountOf('fd-explore').querySelectorAll('.ctl-chips > .chip');
    setOn(chips[0], FD.rannacher);
    setOn(chips[1], FD.smoothing);
    fd.exBox.querySelectorAll('.chip').forEach((c, i) => setOn(c, ['brennan-schwartz', 'projection'][i] === FD.exercise));
  };
  ['pde-explore', 'fd-explore', 'rn-explore', 'tree-explore', 'mc-explore', 'greeks-explore', 'fourier-explore'].forEach((key, i) => {
    sections[i].el = mountOf(key).closest('section');
  });
  // One chart at a time in each Explore, and the "Where it breaks" chips open theirs.
  const tabs = {
    fd: panelTabs(mountOf('fd-explore'), { rename: { 'Convergence at S = K': 'Convergence' } }),
    rn: panelTabs(mountOf('rn-explore'), { untitled: 'Paths under ℙ and ℚ', rename: { 'Density of the spot at expiry': 'Density of S(T)' } }),
    tree: panelTabs(mountOf('tree-explore'), { rename: { 'A tree with four steps': 'Four steps' } }),
    mc: panelTabs(mountOf('mc-explore'), { rename: { 'Price and error surfaces': 'Surfaces' } }),
    greeks: panelTabs(mountOf('greeks-explore'), { rename: { 'Error against the bump size h': 'Error against h', 'Delta of a digital call': 'Digital delta' } }),
    fourier: panelTabs(mountOf('fourier-explore'), { rename: { 'Implied volatility surface': 'Implied vol', 'Price surface under Heston': 'Price surface', 'Convergence of COS, and Monte Carlo for contrast': 'Convergence', 'The trap: two forms of the characteristic function': 'The trap', 'Check with Monte Carlo': 'Monte Carlo check' } }),
  };
  breaksToPanels(mountOf('fd-breaks'), tabs.fd, ['Surfaces', 'Gamma at one week', 'Surfaces']);
  breaksToPanels(mountOf('tree-breaks'), tabs.tree, ['Surfaces']);
  breaksToPanels(mountOf('mc-breaks'), tabs.mc, ['Variance reduction', 'Convergence']);
  modelChanged(); // every section starts stale; the observer draws those on screen
  watchVisibility();
  window.__priceReady = true;
}

if (mountOf('pde-explore')) start();
