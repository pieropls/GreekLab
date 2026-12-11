// The autocall pages (Athena, Phoenix): the Monte Carlo of assets/js/mc.js, run in a Web
// Worker (assets/js/mc-worker.js), and what the pages draw from it: the payoff panel
// (redemption at maturity and value today, simulated paths, outcome bar), the Greek charts
// and tiles, and the exposure tags. Greeks at issue only: the
// observation schedule is fixed at issue, so nothing rolls the maturity.

import { toDesk } from './bs.js';
import { classifyZones, tagsOfZones } from './legs.js';
import { maturityValue, levelsOf, autocallCurves, autocallStats, samplePaths } from './mc.js';
import { Plot, C, el, chip, setOn, fmtValue } from './charts.js';
import { controlRow, fmt, renderMath } from './ui.js';

const d3 = window.d3;

export { maturityValue, levelsOf };

// Paths per run (the outcome statistics and the value use the same normals).
export const PATHS = 50000;

// Worker client: one worker per page; each caller keeps the latest of its requests.
let worker = null;
let seq = 0;
let inline = false;
const waiting = new Map();
// What mc-worker.js computes, on this thread: the fallback when the worker cannot start (a
// stale cache, a failed request). Slower, same numbers.
const compute = ({ id, contract, sigma, r, N, paths }) => ({ id, curves: autocallCurves(contract, { sigma, r, N }), stats: autocallStats(contract, { sigma, r, N }), paths: paths ? samplePaths(contract, { sigma, r, N }) : null });
export function runAutocall(contract, { sigma, r, paths = false }) {
  const msg = { id: ++seq, contract, sigma, r, N: PATHS, paths };
  if (inline) return new Promise((resolve) => setTimeout(() => resolve(compute(msg))));
  if (!worker) {
    worker = new Worker(new URL('./mc-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      waiting.get(data.id)?.resolve(data);
      waiting.delete(data.id);
    };
    worker.onerror = (e) => {
      e.preventDefault();
      inline = true;
      for (const w of waiting.values()) setTimeout(() => w.resolve(compute(w.msg)));
      waiting.clear();
    };
  }
  return new Promise((resolve) => {
    waiting.set(msg.id, { resolve, msg });
    worker.postMessage(msg);
  });
}

// Runs the Monte Carlo when sigma or r change (debounced), passing only the latest result on.
function runner(contract, paths, onResult) {
  let timer = null;
  let last = 0;
  return (state) => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const mine = ++last;
      const res = await runAutocall(contract, { sigma: state.sigma / 100, r: state.r / 100, paths });
      if (mine === last) onResult(res);
    }, 120);
  };
}

const SPECS = [
  { key: 'sigma', label: 'σ', title: 'volatility', min: 5, max: 80, step: 0.5, unit: '%' },
  { key: 'r', label: 'r', title: 'risk-free rate', min: 0, max: 10, step: 0.25, unit: '%' },
];

// Exposure tags of one Greek from its curve at issue: zones split at the contract's levels
// ('below 60', '60 to 100', 'above 100'; 'far below 60' for a deep part), by the
// classifier's rules on the 41-point curve.
export function autocallTags(c, curves, key) {
  const lv = levelsOf(c);
  const n = lv.length + 1;
  const label = ({ zLo, zHi, deep }) => {
    const base = zLo === 0 ? `below ${lv[zHi]}` : zHi === n - 1 ? `above ${lv[zLo - 1]}` : `${lv[zLo - 1]} to ${lv[zHi]}`;
    return deep ? `far ${base}` : base;
  };
  return tagsOfZones(classifyZones(curves.spots, [curves[key]], lv, label));
}

// A Greek's curve at issue, in desk units.
export const deskCurve = (curves, key) => curves.spots.map((_, i) => toDesk({ [key]: curves[key][i] })[key]);

// ---------------------------------------------------------------------------
// Payoff panel: controls (sigma, r) and three parts.

export function autocallPanel(mount, { strategy, state, onResult }) {
  const c = strategy.autocall;
  const T = c.dates.at(-1);
  const controls = el('div', 'controls');
  mount.appendChild(controls);
  const run = runner(c, true, (res) => {
    draw(res);
    onResult?.(res);
  });
  controlRow(controls, SPECS, state, () => run(state));

  // 1. Redemption at maturity, if not called before, and the value today.
  mount.appendChild(el('p', 'panel-title', 'Redemption at maturity and value today'));
  const fig = el('figure', 'chart');
  mount.appendChild(fig);
  const plot = new Plot(fig, { right: 72, highlight: false, endLabels: true, clearLabels: true, ariaLabel: 'Redemption and value chart' });
  // 2. Simulated paths.
  mount.appendChild(el('p', 'panel-title', 'Simulated paths'));
  const legend = el('p', 'muted small panel-legend',
    [['called', C.pos, 'autocalled'], ['returned', '#6B6B6B', 'capital returned at maturity'], ['loss', C.neg, 'loss']]
      .map(([, col, txt]) => `<span><svg width="18" height="8" aria-hidden="true"><line x1="1" y1="4" x2="17" y2="4" stroke="${col}" stroke-width="2"/></svg>${txt}</span>`).join(''));
  mount.appendChild(legend);
  const pathsBox = el('figure', 'chart paths');
  mount.appendChild(pathsBox);
  // 3. Outcome bar.
  mount.appendChild(el('p', 'panel-title', 'Outcomes'));
  const bar = el('div', 'outcome');
  mount.appendChild(bar);

  const xs = [];
  for (let S = 50; S <= 150 + 1e-9; S += 0.5) xs.push(S);
  // The redemption jumps at the levels: draw each jump vertically.
  const grid = [...new Set([...xs, ...levelsOf(c).flatMap((L) => [L, L * (1 - 1e-9)])])].sort((a, b) => a - b);

  function draw({ curves, stats, paths }) {
    const mat = grid.map((S) => [S, maturityValue(c, S)]);
    const today = curves.spots.map((S, i) => [S, curves.value[i]]);
    const hi = curves.spots.map((S, i) => [S, curves.value[i] + 2 * curves.se[i]]);
    const lo = curves.spots.map((S, i) => [S, curves.value[i] - 2 * curves.se[i]]);
    const ys = [...mat, ...hi, ...lo].map((q) => q[1]);
    const lvl = (v, label) => ({ id: label, axis: 'x', value: v, label: `${label} ${v}`, pos: 'top', anchor: 'start' });
    plot.render({
      x: { domain: [50, 150], tex: 'S,\\ S_T' },
      y: { domain: [d3.min(ys), d3.max(ys)], label: 'value (% of notional)' },
      base: 100,
      tip: { head: (v) => `value · S = ${v.toFixed(2)}`, val: (v) => fmt(v, 2), order: ['today', 'maturity'] },
      series: [
        { id: 'maturity', label: 'maturity', color: C.ink, width: 2, points: mat },
        { id: 'today', label: 'today', color: C.accent, width: 2, points: today },
        { id: 'hi', label: '', color: C.accent, points: hi, tipOnly: true, noTip: true },
        { id: 'lo', label: '', color: C.accent, points: lo, tipOnly: true, noTip: true },
      ],
      band: { a: 'hi', b: 'lo', color: C.accent, opacity: 0.15 },
      markers: [
        lvl(c.capital, 'capital'),
        ...(c.coupon.kind === 'phoenix' ? [lvl(c.coupon.barrier, 'coupon')] : []),
        lvl(c.trigger, 'trigger'),
      ],
    });
    drawPaths(pathsBox, c, paths, T);
    drawOutcomes(bar, c, stats);
  }

  run(state);
}

// Paths: x in years, y the spot; each path coloured by its outcome and stopped at its
// autocall date. Trigger (solid, thin), coupon barrier (dotted), capital barrier (dashed,
// a short segment at maturity only).
function drawPaths(box, c, paths, T) {
  const W = Math.round(box.clientWidth) || 800;
  const H = 280;
  const m = { top: 16, right: 16, bottom: 44, left: 60 };
  const iw = W - m.left - m.right;
  const ih = H - m.top - m.bottom;
  const all = paths.flatMap((p) => p.s);
  const x = d3.scaleLinear().domain([0, T]).range([0, iw]);
  const y = d3.scaleLinear().domain([Math.min(d3.min(all), c.capital) * 0.95, Math.max(d3.max(all), c.trigger) * 1.03]).nice(5).range([ih, 0]);
  const col = { called: C.pos, returned: '#6B6B6B', loss: C.neg };
  const pathD = (p) => d3.line().x((_, i) => x(p.t[i])).y((v) => y(v))(p.s);
  const hline = (v, x0, x1, dash, label) =>
    `<line class="level" x1="${x(x0)}" x2="${x(x1)}" y1="${y(v)}" y2="${y(v)}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>` +
    `<text class="marker-label" x="${x(x1) - 4}" y="${y(v) - 6}" text-anchor="end">${label}</text>`;
  const yt = y.ticks(5);
  const xt = c.dates;
  box.innerHTML =
    `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Simulated paths"><g transform="translate(${m.left},${m.top})">` +
    yt.map((v) => `<line class="gridline" x1="0" x2="${iw}" y1="${y(v)}" y2="${y(v)}"/><text class="tick" x="-8" y="${y(v)}" dy="0.32em" text-anchor="end">${v}</text>`).join('') +
    xt.map((t) => `<line class="gridline" x1="${x(t)}" x2="${x(t)}" y1="0" y2="${ih}"/>`).join('') +
    `<line class="axisline" x1="0" x2="${iw}" y1="${ih}" y2="${ih}"/>` +
    xt.filter((t, i) => xt.length <= 4 || (i + 1) % 4 === 0).map((t) => `<text class="tick" x="${x(t)}" y="${ih + 18}" text-anchor="middle">${+t.toFixed(2)}</text>`).join('') +
    `<text class="tick" x="0" y="${ih + 18}" text-anchor="middle">0</text>` +
    paths.map((p) => `<path class="sim" stroke="${col[p.outcome]}" d="${pathD(p)}"/>`).join('') +
    hline(c.trigger, 0, T, null, `trigger ${c.trigger}`) +
    (c.coupon.kind === 'phoenix' ? hline(c.coupon.barrier, 0, T, '2 3', `coupon barrier ${c.coupon.barrier}`) : '') +
    hline(c.capital, T - 0.12 * T, T, '6 4', `capital barrier ${c.capital}`) +
    `</g></svg><div class="axis-title" style="right:${m.right}px;top:${H - 18}px">years</div>` +
    `<div class="axis-title" style="left:${m.left - 40}px;top:0px">S</div>`;
}

// Outcome bar: one stacked bar, autocall at each date (shades of --pos, darker earlier),
// capital returned (--muted), loss (--neg); each segment labelled with its probability
// (inside when it fits, and in the list under the bar); then the expected life and coupons.
function drawOutcomes(box, c, st) {
  const n = c.dates.length;
  const quarterly = n > 4;
  const name = (i) => (quarterly ? `quarter ${i + 1}` : `year ${c.dates[i]}`);
  const shade = d3.interpolateRgb('#0E4F2B', '#9CD3B0');
  const segs = [
    ...st.called.map((p, i) => ({ p, color: shade(n > 1 ? i / (n - 1) : 0), label: `called at ${name(i)}`, dark: i < n / 2 })),
    { p: st.returned, color: '#6B6B6B', label: 'capital returned', dark: true },
    { p: st.loss, color: C.neg, label: 'loss', dark: true },
  ];
  const pct = (p) => `${(100 * p).toFixed(1)}%`;
  box.innerHTML =
    `<div class="outcome-bar">${segs.map((s) => `<span style="width:${100 * s.p}%;background:${s.color}" title="${s.label} ${pct(s.p)}">` +
      `<b style="color:${s.dark ? '#fff' : 'var(--ink)'}">${s.p >= 0.06 ? pct(s.p) : ''}</b></span>`).join('')}</div>` +
    `<p class="muted small outcome-list">${segs.map((s) => `<span><i style="background:${s.color}"></i>${s.label} ${pct(s.p)}</span>`).join('')}</p>` +
    `<p class="small outcome-summary">expected life ${st.life.toFixed(2)} years · expected coupons ${st.coupons.toFixed(2)}</p>`;
}

// ---------------------------------------------------------------------------
// Greek chart (Greek pages of the autocalls): the Greek at issue against the spot, from the
// Monte Carlo, with sigma and r controls; no maturity chips.

export function autocallGreekChart(mount, greek, { strategy, state, onChange, onResult }) {
  const c = strategy.autocall;
  const controls = el('div', 'controls');
  mount.appendChild(controls);
  controls.appendChild(el('p', 'muted small', 'Greeks at issue: the observation schedule is fixed at issue, so the charts do not roll the maturity.'));
  const run = runner(c, false, (res) => {
    draw(res);
    onResult?.(res);
  });
  controlRow(controls, SPECS, state, () => {
    onChange?.(state);
    run(state);
  });
  const plot = new Plot(mount, { height: 400, ariaLabel: `${greek.name} chart` });
  const head = [greek.name.toLowerCase(), greek.readoutUnit].filter(Boolean).join(' ');
  function draw({ curves }) {
    const ys = deskCurve(curves, greek.key);
    plot.render({
      x: { domain: [50, 150], tex: 'S' },
      y: greek.symbol ? { tex: greek.symbol } : { label: greek.name.toLowerCase() },
      tip: { head: (v) => `${head} · S = ${v.toFixed(2)}`, val: fmtValue },
      series: [{ id: 'issue', label: 'at issue', color: '#1E3FA8', width: 2, points: curves.spots.map((S, i) => [S, ys[i]]) }],
      markers: levelsOf(c).map((v, i) => ({ id: `L${i}`, axis: 'x', value: v, label: String(v), pos: 'top' })),
    });
  }
  run(state);
  renderMath(controls);
}
