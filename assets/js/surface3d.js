// 3D surface component of the Price page (price-spec.md 6.5): SVG, one path per grid quad,
// orthographic projection with azimuth and elevation, painter's algorithm (farthest quads
// drawn first). Drag rotates (elevation 10 to 80 degrees), double click resets the view;
// hover highlights the nearest grid node and shows a readout. NaN cells are not drawn.
// Two surfaces can be linked (onHover/onView with showNode/setView): they then rotate and
// show the hovered node together.
// project and sortQuads are pure and exported for the tests; nothing touches the DOM until
// surface3d() is called. D3 (vendor/d3) is read from window when drawing.
//
//   const s = surface3d(mount, {x, y, z, xLabel, yLabel, zLabel, mode, lines, readout, height});
//   s.update({z, lines});      fast path: same grid, new values
//   s.update({x, y, z});       new grid
// z: 2D array [y][x] or a flat array of length y.length * x.length (row per y).
// mode: 'value' (sequential ramp from the page tone to the accent) or 'diverging' (red below
// zero, green above, as the P&L charts of the strategy pages; two
// hues around a neutral 0, bounds +-max|z|). lines: [{points: [[x, y, z], ...], style}].
// readout(xv, yv, zv): a string, or {head, rows: [[label, value], ...]}.

import { fmt } from './ui.js';

export const DEFAULT_VIEW = Object.freeze({ azimuth: -50, elevation: 30 });
const RAD = Math.PI / 180;
const Z_HEIGHT = 0.6; // box height relative to its unit width and depth

// Orthographic projection of a point of the unit box (coordinates in [-0.5, 0.5]): rotate by
// the azimuth about the vertical axis, then look down at the elevation. Returns [sx, sy,
// depth] with sy pointing up and depth growing away from the viewer.
export function project([x, y, z], { azimuth = DEFAULT_VIEW.azimuth, elevation = DEFAULT_VIEW.elevation } = {}) {
  const a = azimuth * RAD;
  const e = elevation * RAD;
  const xr = x * Math.cos(a) - y * Math.sin(a);
  const yr = x * Math.sin(a) + y * Math.cos(a);
  return [xr, yr * Math.sin(e) + z * Math.cos(e), yr * Math.cos(e) - z * Math.sin(e)];
}

// Quads ({depth, ...}) in non-increasing depth: the order in which to paint them.
export function sortQuads(quads) {
  return quads.slice().sort((p, q) => q.depth - p.depth);
}

const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}, parent = null) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
};
const token = (name, fallback) => (getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback);

function flatten(z, nx, ny) {
  if (z instanceof Float64Array || z instanceof Float32Array) return z;
  if (Array.isArray(z) && Array.isArray(z[0])) {
    const out = new Float64Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) out[j * nx + i] = z[j][i];
    return out;
  }
  return Float64Array.from(z);
}

const niceTicks = (lo, hi, n) => (window.d3 ? window.d3.ticks(lo, hi, n) : [lo, hi]);
// One precision for every tick of an axis (d3's tick format, true minus).
const tickFormatter = (lo, hi, n) => (window.d3 ? window.d3.tickFormat(lo, hi, n) : (v) => fmt(v, 2));

export function surface3d(mount, opts) {
  const state = {
    x: Array.from(opts.x),
    y: Array.from(opts.y),
    z: null,
    lines: opts.lines || [],
    mode: opts.mode || 'value',
    xLabel: opts.xLabel || 'x',
    yLabel: opts.yLabel || 'y',
    zLabel: opts.zLabel || (opts.mode === 'diverging' ? 'error' : 'price'),
    readout: opts.readout || null,
    onHover: opts.onHover || null, // (i, j) of the hovered node, or null: for a linked surface
    onView: opts.onView || null, // the view after a rotation: for a linked surface
    zClip: opts.zClip || null,
    view: { ...DEFAULT_VIEW },
    width: 0,
    height: opts.height || 420,
  };
  state.z = flatten(opts.z, state.x.length, state.y.length);

  const box = document.createElement('div');
  box.className = 'plot surface3d';
  mount.appendChild(box);
  const svg = svgEl('svg', { role: 'img', 'aria-label': opts.ariaLabel || `${state.zLabel} surface` });
  box.appendChild(svg);
  const gGrid = svgEl('g', { class: 's3-grid' }, svg);
  const gQuads = svgEl('g', { class: 's3-quads' }, svg);
  const gLines = svgEl('g', { class: 's3-lines' }, svg);
  const gAxes = svgEl('g', { class: 's3-axes' }, svg);
  const dot = svgEl('circle', { r: 4, class: 's3-dot', style: 'display:none' }, svg);
  const empty = svgEl('text', { class: 's3-empty', 'text-anchor': 'middle', style: 'display:none' }, svg);
  empty.textContent = 'no finite values';
  const tip = document.createElement('div');
  tip.className = 'tip';
  box.appendChild(tip);

  let paths = [];
  let geo = null; // last drawn geometry, for hover

  function zRange() {
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of state.z) {
      if (!Number.isFinite(v)) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    if (state.zClip) {
      lo = Math.max(lo, state.zClip[0]);
      hi = Math.min(hi, state.zClip[1]);
    }
    if (!(hi >= lo)) return null;
    if (state.mode === 'diverging') {
      const m = Math.max(Math.abs(lo), Math.abs(hi)) || 1e-12;
      return [-m, m];
    }
    if (hi - lo < 1e-12 * Math.max(1, Math.abs(hi))) return [lo - 0.5, hi + 0.5];
    return [lo, hi];
  }

  function draw() {
    const t0 = performance.now();
    const W = state.width;
    const H = state.height;
    if (!W) return;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('width', W);
    svg.setAttribute('height', H);
    const { x, y, z } = state;
    const nx = x.length;
    const ny = y.length;
    const zr = zRange();
    gGrid.replaceChildren();
    gAxes.replaceChildren();
    gLines.replaceChildren();
    dot.style.display = 'none';
    if (!zr) {
      for (const p of paths) p.style.display = 'none';
      empty.style.display = null;
      empty.setAttribute('x', W / 2);
      empty.setAttribute('y', H / 2);
      geo = null;
      state.lastRenderMs = performance.now() - t0;
      return;
    }
    empty.style.display = 'none';
    const [x0, x1] = [Math.min(...x), Math.max(...x)];
    const [y0, y1] = [Math.min(...y), Math.max(...y)];
    const nxv = (v) => (x1 > x0 ? (v - x0) / (x1 - x0) - 0.5 : 0);
    const nyv = (v) => (y1 > y0 ? (v - y0) / (y1 - y0) - 0.5 : 0);
    const clip = (v) => Math.min(Math.max(v, zr[0]), zr[1]);
    const nzv = (v) => ((clip(v) - zr[0]) / (zr[1] - zr[0]) - 0.5) * Z_HEIGHT;

    // Fit the projected box into the plot area (room for ticks and titles around it).
    const corners = [];
    for (const cx of [-0.5, 0.5]) for (const cy of [-0.5, 0.5]) for (const cz of [-Z_HEIGHT / 2, Z_HEIGHT / 2]) corners.push(project([cx, cy, cz], state.view));
    const sxs = corners.map((c) => c[0]);
    const sys = corners.map((c) => c[1]);
    const m = { left: 64, right: 64, top: 24, bottom: 56 };
    const k = Math.min((W - m.left - m.right) / (Math.max(...sxs) - Math.min(...sxs)), (H - m.top - m.bottom) / (Math.max(...sys) - Math.min(...sys)));
    const ox = m.left + (W - m.left - m.right - k * (Math.max(...sxs) - Math.min(...sxs))) / 2 - k * Math.min(...sxs);
    const oy = H - m.bottom - (H - m.top - m.bottom - k * (Math.max(...sys) - Math.min(...sys))) / 2 + k * Math.min(...sys);
    const toScreen = (p) => {
      const q = project(p, state.view);
      return [ox + k * q[0], oy - k * q[1], q[2]];
    };

    // Nodes.
    const N = nx * ny;
    const PX = new Float64Array(N);
    const PY = new Float64Array(N);
    const PD = new Float64Array(N);
    const ok = new Uint8Array(N);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const id = j * nx + i;
      const v = z[id];
      if (!Number.isFinite(v)) continue;
      const s = toScreen([nxv(x[i]), nyv(y[j]), nzv(v)]);
      PX[id] = s[0];
      PY[id] = s[1];
      PD[id] = s[2];
      ok[id] = 1;
    }

    // Floor grid and axes (behind the surface).
    const line = token('--line', '#E4E4E0');
    const muted = token('--muted', '#6B6B6B');
    const fz = -Z_HEIGHT / 2;
    const xt = niceTicks(x0, x1, 6);
    const yt = niceTicks(y0, y1, 6);
    const seg = (a, b, cls, parent = gGrid) => {
      const p = toScreen(a);
      const q = toScreen(b);
      return svgEl('line', { x1: p[0], y1: p[1], x2: q[0], y2: q[1], class: cls, stroke: line }, parent);
    };
    for (const v of xt) seg([nxv(v), -0.5, fz], [nxv(v), 0.5, fz], 's3-gridline');
    for (const v of yt) seg([-0.5, nyv(v), fz], [0.5, nyv(v), fz], 's3-gridline');

    // Axis edges: x along the front floor edge, y along the other front floor edge, z on the
    // leftmost vertical edge.
    const depthOf = (p) => project(p, state.view)[2];
    const yFront = depthOf([0, -0.5, fz]) < depthOf([0, 0.5, fz]) ? -0.5 : 0.5;
    const xFront = depthOf([-0.5, 0, fz]) < depthOf([0.5, 0, fz]) ? -0.5 : 0.5;
    const cornersXY = [[-0.5, -0.5], [-0.5, 0.5], [0.5, -0.5], [0.5, 0.5]];
    const zc = cornersXY.reduce((best, c) => (toScreen([c[0], c[1], 0])[0] < toScreen([best[0], best[1], 0])[0] ? c : best));
    const centre = toScreen([0, 0, 0]);
    // Tick labels sit outside the box (away from its centre); the floor axes take their title
    // beyond the labels, the vertical axis takes it above its top end (never over a label).
    const axis = (from, to, ticks, at, title, format, vertical = false) => {
      seg(from, to, 's3-axis', gAxes);
      const mid = toScreen([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2]);
      let dx = mid[0] - centre[0];
      let dy = vertical ? 0 : mid[1] - centre[1];
      const len = Math.hypot(dx, dy) || 1;
      dx /= len;
      dy /= len;
      const anchor = Math.abs(dx) < 0.3 ? 'middle' : dx > 0 ? 'start' : 'end';
      for (const v of ticks) {
        const s = toScreen(at(v));
        svgEl('line', { x1: s[0], y1: s[1], x2: s[0] + 5 * dx, y2: s[1] + 5 * dy, stroke: line, class: 's3-tick' }, gAxes);
        const t = svgEl('text', { x: s[0] + 10 * dx, y: s[1] + 10 * dy + 4, 'text-anchor': anchor, class: 's3-ticklabel', fill: muted }, gAxes);
        t.textContent = format(v);
      }
      const top = toScreen(to);
      const tt = vertical
        ? svgEl('text', { x: top[0], y: top[1] - 14, 'text-anchor': 'middle', class: 's3-title', fill: muted }, gAxes)
        : svgEl('text', { x: mid[0] + 44 * dx, y: mid[1] + 44 * dy + 4, 'text-anchor': anchor, class: 's3-title', fill: muted }, gAxes);
      tt.textContent = title;
    };
    axis([-0.5, yFront, fz], [0.5, yFront, fz], xt.filter((v) => v >= x0 && v <= x1), (v) => [nxv(v), yFront, fz], state.xLabel, tickFormatter(x0, x1, 6));
    axis([xFront, -0.5, fz], [xFront, 0.5, fz], yt.filter((v) => v >= y0 && v <= y1), (v) => [xFront, nyv(v), fz], state.yLabel, tickFormatter(y0, y1, 6));
    // The vertical axis skips a tick on the floor: that corner already carries a floor label.
    const zSpan = zr[1] - zr[0];
    const zt = niceTicks(zr[0], zr[1], 5).filter((v) => v >= zr[0] + 0.04 * zSpan && v <= zr[1]);
    axis([zc[0], zc[1], -Z_HEIGHT / 2], [zc[0], zc[1], Z_HEIGHT / 2], zt, (v) => [zc[0], zc[1], nzv(v)], state.zLabel, tickFormatter(zr[0], zr[1], 5), true);

    // Quads, painted from the farthest.
    const accent = token('--accent', '#2F5BEA');
    const neg = token('--neg', '#C2362F');
    const pos = token('--pos', '#1F8A4C');
    const bg = token('--bg', '#FAFAF8');
    const d3 = window.d3;
    const ramp = state.mode === 'diverging'
      ? (t) => (t < 0.5 ? d3.interpolateRgb(neg, '#F2F2EE')(t * 2) : d3.interpolateRgb('#F2F2EE', pos)((t - 0.5) * 2))
      : d3.interpolateRgb(d3.interpolateRgb(bg, accent)(0.08), accent);
    const quads = [];
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      const b = a + 1;
      const c = a + nx + 1;
      const d = a + nx;
      if (!(ok[a] && ok[b] && ok[c] && ok[d])) continue;
      const zm = (clip(z[a]) + clip(z[b]) + clip(z[c]) + clip(z[d])) / 4;
      quads.push({ ids: [a, b, c, d], depth: (PD[a] + PD[b] + PD[c] + PD[d]) / 4, t: (zm - zr[0]) / (zr[1] - zr[0]) });
    }
    const order = sortQuads(quads);
    while (paths.length < order.length) paths.push(svgEl('path', { class: 's3-quad', stroke: line, 'stroke-width': 0.5 }, gQuads));
    for (let q = 0; q < paths.length; q++) {
      const p = paths[q];
      if (q >= order.length) {
        p.style.display = 'none';
        continue;
      }
      const [a, b, c, d] = order[q].ids;
      p.style.display = '';
      p.setAttribute('d', `M${PX[a].toFixed(1)},${PY[a].toFixed(1)}L${PX[b].toFixed(1)},${PY[b].toFixed(1)}L${PX[c].toFixed(1)},${PY[c].toFixed(1)}L${PX[d].toFixed(1)},${PY[d].toFixed(1)}Z`);
      p.setAttribute('fill', ramp(Math.min(Math.max(order[q].t, 0), 1)));
    }

    // Overlay lines (exercise boundary), drawn on top.
    for (const L of state.lines) {
      const pts = L.points.filter((p) => p.every(Number.isFinite)).map((p) => toScreen([nxv(p[0]), nyv(p[1]), nzv(p[2])]));
      if (pts.length < 2) continue;
      svgEl('path', { d: 'M' + pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('L'), class: `s3-line ${L.style || ''}`, fill: 'none', stroke: L.style === 'boundary' ? token('--ink', '#111111') : accent, 'stroke-width': 2 }, gLines);
    }

    geo = { order, PX, PY, ok, nx };
    state.lastRenderMs = performance.now() - t0;
  }

  // Hover: the frontmost quad under the pointer, then its nearest corner.
  function inQuad(px, py, ids) {
    let inside = false;
    for (let a = 0, b = 3; a < 4; b = a++) {
      const xa = geo.PX[ids[a]], ya = geo.PY[ids[a]], xb = geo.PX[ids[b]], yb = geo.PY[ids[b]];
      if ((ya > py) !== (yb > py) && px < ((xb - xa) * (py - ya)) / (yb - ya) + xa) inside = !inside;
    }
    return inside;
  }
  function hover(e) {
    if (!geo || drag) return;
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) * state.width) / r.width;
    const py = ((e.clientY - r.top) * state.height) / r.height;
    let hit = null;
    for (let q = geo.order.length - 1; q >= 0; q--) {
      if (inQuad(px, py, geo.order[q].ids)) {
        hit = geo.order[q].ids;
        break;
      }
    }
    if (!hit) return unhover();
    const id = hit.reduce((best, n) => (Math.hypot(geo.PX[n] - px, geo.PY[n] - py) < Math.hypot(geo.PX[best] - px, geo.PY[best] - py) ? n : best));
    showAt(id);
    state.onHover?.(id % geo.nx, Math.floor(id / geo.nx));
  }
  function showAt(id) {
    const r = svg.getBoundingClientRect();
    const i = id % geo.nx;
    const j = Math.floor(id / geo.nx);
    dot.style.display = '';
    dot.setAttribute('cx', geo.PX[id]);
    dot.setAttribute('cy', geo.PY[id]);
    const xv = state.x[i];
    const yv = state.y[j];
    const zv = state.z[id];
    const out = state.readout ? state.readout(xv, yv, zv) : `${state.xLabel} ${fmt(xv, 2)} · ${state.yLabel} ${fmt(yv, 2)} · ${state.zLabel} ${fmt(zv, 4)}`;
    if (typeof out === 'string') {
      tip.innerHTML = `<div class="head">${out}</div>`;
    } else {
      tip.innerHTML = `<div class="head">${out.head}</div>` + (out.rows || []).map(([lab, val]) => `<div class="row"><span class="sw"></span><span class="lab">${lab}</span><span class="val">${val}</span></div>`).join('');
    }
    tip.style.maxWidth = `${0.4 * state.width}px`;
    const left = geo.PX[id] + 14 + tip.offsetWidth > state.width ? geo.PX[id] - 14 - tip.offsetWidth : geo.PX[id] + 14;
    tip.style.left = `${(left * r.width) / state.width}px`;
    tip.style.top = `${(Math.max(0, geo.PY[id] - 40) * r.height) / state.height}px`;
    tip.classList.add('show');
  }
  function unhover() {
    dot.style.display = 'none';
    tip.classList.remove('show');
    state.onHover?.(null);
  }

  // Rotation.
  let drag = null;
  svg.addEventListener('pointerdown', (e) => {
    drag = { x: e.clientX, y: e.clientY, view: { ...state.view } };
    svg.setPointerCapture?.(e.pointerId);
    unhover();
  });
  svg.addEventListener('pointermove', (e) => {
    if (!drag) return hover(e);
    state.view.azimuth = drag.view.azimuth - (e.clientX - drag.x) * 0.4;
    state.view.elevation = Math.min(80, Math.max(10, drag.view.elevation + (e.clientY - drag.y) * 0.3));
    draw();
    state.onView?.({ ...state.view });
  });
  const end = () => {
    drag = null;
  };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
  svg.addEventListener('pointerleave', () => !drag && unhover());
  svg.addEventListener('dblclick', () => {
    state.view = { ...DEFAULT_VIEW };
    draw();
    state.onView?.({ ...state.view });
  });

  const resize = () => {
    const w = Math.round(box.clientWidth);
    if (!w || w === state.width) return;
    state.width = w;
    draw();
  };
  new ResizeObserver(() => requestAnimationFrame(resize)).observe(box); // next frame: no loop error in Safari
  resize();

  return {
    update(next = {}) {
      if (next.x) state.x = Array.from(next.x);
      if (next.y) state.y = Array.from(next.y);
      if (next.z) state.z = flatten(next.z, state.x.length, state.y.length);
      if (next.lines) state.lines = next.lines;
      if (next.mode) state.mode = next.mode;
      if ('zClip' in next) state.zClip = next.zClip;
      if (next.zLabel) state.zLabel = next.zLabel;
      draw();
    },
    // For a linked surface: show node (i, j), or hide the marker with null; follow a view.
    // Neither calls back, so two linked surfaces cannot loop.
    showNode(i, j) {
      if (!geo || drag) return;
      if (i == null || i >= geo.nx || j >= geo.PX.length / geo.nx || !Number.isFinite(state.z[j * geo.nx + i])) {
        dot.style.display = 'none';
        tip.classList.remove('show');
        return;
      }
      showAt(j * geo.nx + i);
    },
    setView(view) {
      state.view = { ...view };
      draw();
    },
    get lastRenderMs() {
      return state.lastRenderMs;
    },
    get view() {
      return { ...state.view };
    },
    node: box,
  };
}
