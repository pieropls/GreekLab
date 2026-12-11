// A 3D surface on a plain 2D canvas (no dependency): z = f(x, y) on a grid, seen in an
// orthographic projection that the reader rotates (drag, or the arrow keys), zooms (wheel, or
// + and -) and resets (double click, or 0). Quads are drawn back to front (painter's
// algorithm), each filled with the colour of its mean value and shaded by the orientation of
// its facet; grid lines in a darker shade of the fill; optional points (market quotes) sorted
// with the quads; an optional highlighted line (setLine); axes on the edges facing the reader, with ticks and titles. Hovering reads
// the nearest node. setData() with ms > 0 morphs the values from the previous grid.
// Used by volatility/surface.html (steps 8 and 9).

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = (t) => 1 - (1 - t) ** 3;

export class Surface3D {
  // o: { color(t) -> css colour for t in [0, 1], x: {title, ticks: [[value, label]]},
  //      y: {title, ticks}, z: {title, format}, tip(node) -> html, aria }
  constructor(mount, o) {
    this.o = o;
    this.el = document.createElement('div');
    this.el.className = 's3d';
    this.el.tabIndex = 0;
    this.el.setAttribute('role', 'img');
    this.el.setAttribute('aria-label', o.aria || '3D surface');
    this.canvas = document.createElement('canvas');
    this.el.appendChild(this.canvas);
    this.tip = document.createElement('div');
    this.tip.className = 'tip';
    this.el.appendChild(this.tip);
    this.hint = document.createElement('div');
    this.hint.className = 'hint';
    this.hint.innerHTML = 'drag or arrow keys to rotate · scroll or + − to zoom · double click or 0 to reset · views: <button type="button" data-v="corner">corner</button> <button type="button" data-v="smiles">smiles</button> <button type="button" data-v="term">term structure</button>';
    this.hint.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => this.glide(Surface3D.VIEWS[b.dataset.v])));
    mount.appendChild(this.el);
    mount.appendChild(this.hint);
    this.ctx = this.canvas.getContext('2d');
    this.view = { az: -0.6, el: 0.5, zoom: 1 };
    this.home = { ...this.view };
    this.showGrid = true;
    this.points = [];
    this.bind();
    new ResizeObserver(() => requestAnimationFrame(() => this.resize())).observe(this.el); // next frame: no loop error in Safari
  }

  bind() {
    const el = this.el;
    let drag = null;
    el.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, ...this.view }; el.setPointerCapture(e.pointerId); this.hideTip(); });
    el.addEventListener('pointermove', (e) => {
      if (drag) {
        this.view.az = drag.az + (e.clientX - drag.x) * 0.008;
        this.view.el = clamp(drag.el + (e.clientY - drag.y) * 0.006, 0.08, 1.45);
        this.request();
      } else this.hover(e);
    });
    el.addEventListener('pointerup', () => { drag = null; });
    el.addEventListener('pointerleave', () => { if (!drag) this.hideTip(); });
    el.addEventListener('wheel', (e) => { e.preventDefault(); this.view.zoom = clamp(this.view.zoom * Math.exp(-e.deltaY * 0.0012), 0.6, 2.6); this.request(); }, { passive: false });
    el.addEventListener('dblclick', () => this.reset());
    el.addEventListener('keydown', (e) => {
      const k = e.key;
      if (k === 'ArrowLeft') this.view.az -= 0.09;
      else if (k === 'ArrowRight') this.view.az += 0.09;
      else if (k === 'ArrowUp') this.view.el = clamp(this.view.el + 0.06, 0.08, 1.45);
      else if (k === 'ArrowDown') this.view.el = clamp(this.view.el - 0.06, 0.08, 1.45);
      else if (k === '+' || k === '=') this.view.zoom = clamp(this.view.zoom * 1.12, 0.6, 2.6);
      else if (k === '-' || k === '_') this.view.zoom = clamp(this.view.zoom / 1.12, 0.6, 2.6);
      else if (k === '0') return this.reset();
      else return;
      e.preventDefault();
      this.request();
    });
  }

  reset() { this.glide(this.home); }

  // Turn to a view over 400 ms (the presets: from a corner, along maturity, along moneyness).
  glide(to) {
    const from = { ...this.view }, t0 = performance.now();
    cancelAnimationFrame(this.turn);
    const step = (now) => {
      const t = ease(Math.min(1, Math.max(0, now - t0) / 400));
      for (const k of ['az', 'el', 'zoom']) this.view[k] = from[k] + t * ((to[k] ?? from[k]) - from[k]);
      this.request();
      if (t < 1) this.turn = requestAnimationFrame(step);
    };
    this.turn = requestAnimationFrame(step);
  }
  setView(v) { Object.assign(this.view, v); this.request(false); }

  resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.W = w; this.H = h; this.dpr = dpr;
    this.request();
  }

  // data: { xs, ys (grid coordinates, any units, increasing), z: [ny][nx] (NaN allowed),
  // zDomain: [lo, hi], points: [{x, y, z}] in the same units, nodes for the readout carry
  // {i, j} }. xPos / yPos map a coordinate to [0, 1] along its axis (default: by index).
  setData(data, ms = 0) {
    const prev = this.data && this.cur && this.data.z.length === data.z.length && this.data.z[0].length === data.z[0].length ? { z: this.cur, dom: this.curDom } : null;
    this.data = data;
    this.points = data.points || [];
    if (prev && ms > 0) {
      const t0 = performance.now();
      const from = prev.z, fromDom = prev.dom;
      const step = (now) => {
        const t = ease(Math.min(1, Math.max(0, now - t0) / ms));
        this.cur = data.z.map((row, j) => row.map((v, i) => { const a = from[j][i]; return Number.isFinite(a) && Number.isFinite(v) ? a + t * (v - a) : v; }));
        this.curDom = [fromDom[0] + t * (data.zDomain[0] - fromDom[0]), fromDom[1] + t * (data.zDomain[1] - fromDom[1])];
        this.draw();
        if (t < 1) this.anim = requestAnimationFrame(step);
      };
      cancelAnimationFrame(this.anim);
      this.anim = requestAnimationFrame(step);
    } else {
      this.cur = data.z.map((r) => r.slice());
      this.curDom = data.zDomain.slice();
      this.request();
    }
  }

  // Redraw on the next frame; a change of view is passed on to a linked view (onView).
  request(tell = true) {
    if (tell && this.onView) this.onView(this.view);
    if (this.pending) return;
    this.pending = requestAnimationFrame(() => { this.pending = null; this.draw(); });
  }

  // World: X, Y in [-1, 1], Z in [0, 1.1]; orthographic view with azimuth and elevation.
  project(X, Y, Z) {
    const { az, el, zoom } = this.view;
    const c = Math.cos(az), s = Math.sin(az), ce = Math.cos(el), se = Math.sin(el);
    const u = X * c - Y * s;
    const yy = X * s + Y * c;
    const v = Z * ce + yy * se;
    const depth = yy * ce - Z * se;
    // The box's highest point, whatever the azimuth (Z = 1.1 at a corner, depth sqrt 2), sits 46 px
    // below the top of the canvas (room for the vertical axis's title); at the default elevation
    // the box is 2.321 scales tall, and its labels need 60 px under it: the scale fits both.
    const scale = Math.min(this.W * 0.3, (this.H - 106) / 2.321) * zoom;
    const vTop = 1.1 * ce + Math.SQRT2 * se;
    return [this.W * 0.5 + scale * u, 46 + scale * (vTop - v), depth];
  }

  world(i, j, v) {
    const d = this.data, [lo, hi] = this.curDom;
    const fx = d.xPos ? d.xPos(d.xs[i]) : i / (d.xs.length - 1);
    const fy = d.yPos ? d.yPos(d.ys[j]) : j / (d.ys.length - 1);
    return [-1 + 2 * fx, -1 + 2 * fy, 1.1 * clamp((v - lo) / (hi - lo), 0, 1)];
  }

  draw() {
    if (!this.W || !this.data) return;
    const ctx = this.ctx, d = this.data, z = this.cur, [lo, hi] = this.curDom;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.W, this.H);
    const nx = d.xs.length, ny = d.ys.length;
    // Project every node once
    const P = [];
    for (let j = 0; j < ny; j++) { const row = []; for (let i = 0; i < nx; i++) { const v = z[j][i]; row.push(Number.isFinite(v) ? [...this.project(...this.world(i, j, v)), v] : null); } P.push(row); }
    this.P = P;
    this.drawFloor(ctx);
    this.drawBackAxis(ctx);
    // Items: quads and points, back to front
    const items = [];
    const L = this.light();
    for (let j = 0; j + 1 < ny; j++) for (let i = 0; i + 1 < nx; i++) {
      const a = P[j][i], b = P[j][i + 1], c = P[j + 1][i + 1], e = P[j + 1][i];
      if (!a || !b || !c || !e) continue;
      const mean = (a[3] + b[3] + c[3] + e[3]) / 4;
      // facet normal in world space for the shading
      const wa = this.world(i, j, a[3]), wb = this.world(i + 1, j, b[3]), we = this.world(i, j + 1, e[3]);
      const ux = wb[0] - wa[0], uy = wb[1] - wa[1], uz = wb[2] - wa[2];
      const vx = we[0] - wa[0], vy = we[1] - wa[1], vz = we[2] - wa[2];
      let nxv = uy * vz - uz * vy, nyv = uz * vx - ux * vz, nzv = ux * vy - uy * vx;
      const nl = Math.hypot(nxv, nyv, nzv) || 1;
      nxv /= nl; nyv /= nl; nzv /= nl;
      if (nzv < 0) { nxv = -nxv; nyv = -nyv; nzv = -nzv; }
      const shade = 0.72 + 0.28 * Math.max(0, nxv * L[0] + nyv * L[1] + nzv * L[2]);
      items.push({ q: [a, b, c, e], depth: (a[2] + b[2] + c[2] + e[2]) / 4, t: (mean - lo) / (hi - lo), shade });
    }
    // A highlighted line on the surface (the selected expiry's smile), segment by segment
    if (this.line) for (let n = 0; n + 1 < this.line.length; n++) {
      const a = this.line[n], b = this.line[n + 1];
      if (!Number.isFinite(a.z) || !Number.isFinite(b.z)) continue;
      const pa = this.project(-1 + 2 * a.fx, -1 + 2 * a.fy, 1.1 * clamp((a.z - lo) / (hi - lo), 0, 1));
      const pb = this.project(-1 + 2 * b.fx, -1 + 2 * b.fy, 1.1 * clamp((b.z - lo) / (hi - lo), 0, 1));
      items.push({ seg: [pa, pb], depth: (pa[2] + pb[2]) / 2 - 0.01 });
    }
    if (this.showPoints) for (const p of this.points) {
      const X = -1 + 2 * p.fx, Y = -1 + 2 * p.fy, Z = 1.1 * clamp((p.z - lo) / (hi - lo), 0, 1);
      if (p.fx < 0 || p.fx > 1 || p.fy < 0 || p.fy > 1) continue;
      const [sx, sy, dep] = this.project(X, Y, Z);
      items.push({ pt: [sx, sy], depth: dep - 0.004 });
    }
    items.sort((m, n) => n.depth - m.depth);
    ctx.lineJoin = 'round';
    for (const it of items) {
      if (it.seg) {
        ctx.beginPath();
        ctx.moveTo(it.seg[0][0], it.seg[0][1]);
        ctx.lineTo(it.seg[1][0], it.seg[1][1]);
        ctx.strokeStyle = this.lineColor || '#111111';
        ctx.lineWidth = 2.5;
        ctx.lineCap = 'round';
        ctx.stroke();
        continue;
      }
      if (it.pt) {
        ctx.beginPath();
        ctx.arc(it.pt[0], it.pt[1], 1.6, 0, TAU);
        ctx.fillStyle = 'rgba(17,17,17,0.85)';
        ctx.fill();
        continue;
      }
      const col = rgbOf(this.o.color(clamp(it.t, 0, 1)));
      const f = it.shade;
      ctx.beginPath();
      ctx.moveTo(it.q[0][0], it.q[0][1]);
      for (let k = 1; k < 4; k++) ctx.lineTo(it.q[k][0], it.q[k][1]);
      ctx.closePath();
      ctx.fillStyle = `rgb(${Math.round(col[0] * f)},${Math.round(col[1] * f)},${Math.round(col[2] * f)})`;
      ctx.fill();
      // seal the hairline gaps between neighbouring quads with the fill itself; grid lines darker
      ctx.lineWidth = this.showGrid ? 0.6 : 0.5;
      ctx.strokeStyle = this.showGrid ? `rgba(${Math.round(col[0] * f * 0.55)},${Math.round(col[1] * f * 0.55)},${Math.round(col[2] * f * 0.55)},0.55)` : ctx.fillStyle;
      ctx.stroke();
    }
    this.drawAxes(ctx);
    if (this.hoverNode) this.markNode(ctx, this.hoverNode);
  }

  light() {
    // from the upper left of the reader, a little towards them
    const az = this.view.az - 0.8, el = 0.9;
    return [Math.cos(el) * Math.sin(-az), Math.cos(el) * Math.cos(-az) * -1, Math.sin(el)].map((v, _, a) => v / Math.hypot(...a));
  }

  drawFloor(ctx) {
    const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([X, Y]) => this.project(X, Y, 0));
    ctx.beginPath();
    ctx.moveTo(c[0][0], c[0][1]);
    for (let k = 1; k < 4; k++) ctx.lineTo(c[k][0], c[k][1]);
    ctx.closePath();
    ctx.fillStyle = 'rgba(228,228,224,0.35)';
    ctx.fill();
    ctx.strokeStyle = '#E4E4E0';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // Axes on the floor edges nearest the reader, the vertical axis at the back-left corner.
  drawAxes(ctx) {
    const d = this.data, o = this.o;
    ctx.font = '11px "JetBrains Mono", monospace';
    ctx.fillStyle = '#6B6B6B';
    ctx.strokeStyle = '#B3B3AE';
    ctx.lineWidth = 1;
    const near = (pts) => (this.project(...pts[0])[2] < this.project(...pts[1])[2] ? pts[0] : pts[1]);
    // x axis: along X at the Y edge nearest the reader
    const Yx = near([[0, -1, 0], [0, 1, 0]])[1];
    const Xy = near([[-1, 0, 0], [1, 0, 0]])[0];
    const label = (txt, X, Y, Z, dx, dy, align = 'center') => { const [sx, sy] = this.project(X, Y, Z); ctx.textAlign = align; ctx.fillText(txt, sx + dx, sy + dy); };
    const out = (X, Y) => { const [cx, cy] = this.project(0, 0, 0), [sx, sy] = this.project(X, Y, 0); const l = Math.hypot(sx - cx, sy - cy) || 1; return [(sx - cx) / l, (sy - cy) / l]; };
    const line = (a, b) => { const p = this.project(...a), q = this.project(...b); ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); };
    line([-1, Yx, 0], [1, Yx, 0]);
    line([Xy, -1, 0], [Xy, 1, 0]);
    const ox = out(0, Yx), oy = out(Xy, 0);
    // An axis seen edge on (under 140 px on screen) keeps its line but drops its labels.
    const span = (a2, b2) => { const p = this.project(...a2), q = this.project(...b2); return Math.hypot(p[0] - q[0], p[1] - q[1]); };
    const showX = span([-1, Yx, 0], [1, Yx, 0]) > 140, showY = span([Xy, -1, 0], [Xy, 1, 0]) > 140;
    const xt = showX ? o.x.ticks : [], yt = showY ? o.y.ticks : [];
    xt.forEach(([v, txt]) => { const X = -1 + 2 * (d.xPos ? d.xPos(v) : v); line([X, Yx, 0], [X, Yx + 0.04 * Math.sign(Yx), 0]); if (Math.abs(X - Xy) > 0.05) label(txt, X, Yx, 0, ox[0] * 22, ox[1] * 22 + 4); });
    yt.forEach(([v, txt]) => { const Y = -1 + 2 * (d.yPos ? d.yPos(v) : v); line([Xy, Y, 0], [Xy + 0.04 * Math.sign(Xy), Y, 0]); if (Math.abs(Y - Yx) > 0.05) label(txt, Xy, Y, 0, oy[0] * 24, oy[1] * 24 + 4); });
    ctx.fillStyle = '#6B6B6B';
    ctx.font = '12px "JetBrains Mono", monospace';
    if (showX) label(o.x.title, 0, Yx, 0, ox[0] * 64, ox[1] * 64 + 10);
    if (showY) label(o.y.title, Xy, 0, 0, oy[0] * 68, oy[1] * 68 + 10);
  }

  // The vertical axis, at the corner furthest from the reader, behind the surface.
  drawBackAxis(ctx) {
    const o = this.o;
    ctx.strokeStyle = '#B3B3AE';
    ctx.fillStyle = '#6B6B6B';
    ctx.lineWidth = 1;
    const label = (txt, X, Y, Z, dx, dy, align = 'center') => { const [sx, sy] = this.project(X, Y, Z); ctx.textAlign = align; ctx.fillText(txt, sx + dx, sy + dy); };
    const line = (a, b) => { const p = this.project(...a), q = this.project(...b); ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); };
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([X, Y]) => ({ X, Y, p: this.project(X, Y, 0) }));
    const back = corners.sort((a, b) => b.p[2] - a.p[2])[0];
    const [lo, hi] = this.curDom;
    // faint horizontal guides on the two back walls
    const walls = corners.filter((c) => c !== back && (c.X === back.X || c.Y === back.Y));
    ctx.strokeStyle = '#E4E4E0';
    for (const v of niceTicks(lo, hi, 5)) {
      const Z = 1.1 * (v - lo) / (hi - lo);
      if (Z < -1e-9 || Z > 1.1001) continue;
      for (const w of walls) line([back.X, back.Y, Z], [w.X, w.Y, Z]);
    }
    for (const w of walls) line([w.X, w.Y, 0], [w.X, w.Y, 1.1]);
    ctx.strokeStyle = '#B3B3AE';
    line([back.X, back.Y, 0], [back.X, back.Y, 1.1]);
    ctx.font = '11px "JetBrains Mono", monospace';
    const ticks = niceTicks(lo, hi, 5);
    for (const v of ticks) {
      const Z = 1.1 * (v - lo) / (hi - lo);
      if (Z < -1e-9 || Z > 1.1001) continue;
      line([back.X, back.Y, Z], [back.X - 0.04 * back.X, back.Y - 0.04 * back.Y, Z]);
      label(o.z.format(v), back.X, back.Y, Z, -8, 4, 'right');
    }
    ctx.font = '12px "JetBrains Mono", monospace';
    const [tx, ty] = this.project(back.X, back.Y, 1.1);
    ctx.textAlign = 'center';
    ctx.fillText(o.z.title, tx, Math.max(14, ty - 28));
  }

  hover(e) {
    if (!this.P) return;
    const r = this.el.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    let best = null, bd = 18 * 18;
    for (let j = 0; j < this.P.length; j++) for (let i = 0; i < this.P[j].length; i++) {
      const p = this.P[j][i];
      if (!p) continue;
      const dd = (p[0] - mx) ** 2 + (p[1] - my) ** 2;
      if (dd < bd || (best && Math.abs(dd - bd) < 30 && p[2] < best.p[2])) { bd = Math.min(bd, dd); best = { i, j, p }; }
    }
    if (!best) return this.hideTip();
    this.hoverNode = best;
    this.draw();
    this.tip.innerHTML = this.o.tip({ i: best.i, j: best.j, value: this.cur[best.j][best.i] });
    this.tip.classList.add('show');
    const tw = this.tip.offsetWidth;
    this.tip.style.left = `${Math.min(this.W - tw, best.p[0] + (best.p[0] < this.W / 2 ? 14 : -14 - tw))}px`;
    this.tip.style.top = `${Math.max(0, best.p[1] - 40)}px`;
  }

  markNode(ctx, n) {
    const p = this.P[n.j]?.[n.i];
    if (!p) return;
    ctx.beginPath();
    ctx.arc(p[0], p[1], 4.5, 0, TAU);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#111111';
    ctx.stroke();
  }

  hideTip() {
    this.tip.classList.remove('show');
    if (this.hoverNode) { this.hoverNode = null; this.request(); }
  }
}

Surface3D.VIEWS = {
  corner: { az: -0.6, el: 0.5, zoom: 1 },
  smiles: { az: 0, el: 0.12, zoom: 1.1 },          // along maturity: every smile edge on
  term: { az: -Math.PI / 2, el: 0.12, zoom: 1.1 }, // along moneyness: the term structure
};

const cache = new Map();
function rgbOf(css) {
  let c = cache.get(css);
  if (!c) {
    if (css.startsWith('#')) { const h = css.slice(1); c = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; } else c = (css.match(/\d+(\.\d+)?/g) || [0, 0, 0]).map(Number).slice(0, 3);
    cache.set(css, c);
  }
  return c;
}

export function niceTicks(lo, hi, n) {
  const span = hi - lo;
  if (!(span > 0)) return [lo];
  const step0 = span / n, mag = 10 ** Math.floor(Math.log10(step0)), r = step0 / mag;
  const step = (r < 1.5 ? 1 : r < 3 ? 2 : r < 7 ? 5 : 10) * mag;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-12; v += step) out.push(+v.toPrecision(12));
  return out;
}
