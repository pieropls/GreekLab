// Shared by the Trade pages (the guide, trade-guide.js; the builder, trade.js) and the notes
// (notes.js): number and date formats, date axes, small tables and controls, the five metrics,
// the search outputs. Needs D3 (vendor/d3, loaded before the modules).

import { chip, el, setOn } from './charts.js';
import { fmt, fmtSigned } from './ui.js';
import { isoOf, dayNumber, fmtDate } from './backtest.js';

const d3 = window.d3;
export const GEN = new URL('../../_gen/trade/', import.meta.url).href;
export const GREY = '#C9C9C4';
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const clone = (x) => JSON.parse(JSON.stringify(x));
export const q1 = (sel, root = document) => root.querySelector(sel);

// ---------------------------------------------------------------------------
// Formats: returns in % with one decimal and a sign (daily averages two); a missing value
// is n/a with the reason on hover; dates 12 Mar 2026.

export const na = (why) => `<span class="na" title="${why}">n/a</span>`;
export const pctS = (v, dp = 1, why = 'not defined for this run') => (Number.isFinite(v) ? `${fmtSigned(v, dp)}%` : na(why));
export const pct = (v, dp = 1, why = 'not defined for this run') => (Number.isFinite(v) ? `${fmt(v, dp)}%` : na(why));
export const num = (v, dp = 2, why = 'not defined for this run') => (Number.isFinite(v) ? fmt(v, dp) : na(why));
export const signCls = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
export const monthText = (ym) => `${MONTHS[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;
export const shortDate = (iso) => `${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
export const plural = (n, w, ws = `${w}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? w : ws}`;
export const pts = (v) => (Number.isFinite(v) ? v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '–');
export const level = (v) => v.toLocaleString('en-US', { maximumFractionDigits: 0 });

// Dates typed as "3 Mar 2026" or "2026-03-03".
export function parseDate(text) {
  const t = text.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const m = t.match(/^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})$/);
  if (!m) return null;
  const mo = MONTHS.findIndex((x) => x.toLowerCase() === m[2].toLowerCase());
  return mo < 0 ? null : `${m[3]}-${String(mo + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

// Axis ticks for a span of day numbers: years, quarters, months or weeks.
export function dateTicks([a, b]) {
  const span = b - a;
  const out = [];
  if (span <= 120) {
    const every = span <= 45 ? 1 : 2;
    let n = 0;
    for (let d = Math.ceil(a); d <= b; d++) if ((d + 3) % 7 === 0 && n++ % every === 0) out.push(d);
    return { ticks: out, format: (d) => { const x = isoOf(d); return `${+x.slice(8)} ${MONTHS[+x.slice(5, 7) - 1]}`; } };
  }
  const step = span > 6 * 365 ? 24 : span > 3 * 365 ? 12 : span > 500 ? 3 : 1;
  let [y, m] = isoOf(a).slice(0, 7).split('-').map(Number);
  m -= 1;
  for (;;) {
    const d = Date.UTC(y, m, 1) / 86400000;
    if (d > b) break;
    if (d >= a && (step >= 12 ? m === 0 && (y % (step / 12) === 0) : m % step === 0)) out.push(d);
    if (++m === 12) [y, m] = [y + 1, 0];
  }
  return { ticks: out, format: (d) => (step >= 12 ? isoOf(d).slice(0, 4) : shortDate(isoOf(d))) };
}
export const xsOf = (dates) => dates.map(dayNumber);
export const snapper = (xs) => (v) => xs[Math.max(0, Math.min(xs.length - 1, d3.bisector((x) => x).center(xs, v)))];
export const yRange = (series, [a, b]) => d3.extent(series.flatMap((s) => s.points.filter((p) => p[0] >= a && p[0] <= b).map((p) => p[1])));
// Log-scale ticks: the sparsest of three ladders (1-2-5, then finer) that puts at least
// four ticks inside the range.
export function logTicks([lo, hi]) {
  const LADDERS = [[1, 2, 5], [1, 1.5, 2, 3, 5, 7], [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8]];
  let out = [];
  for (const steps of LADDERS) {
    out = [];
    for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) for (const k of steps) out.push(+(k * 10 ** e).toPrecision(6));
    out = out.filter((v) => v >= lo && v <= hi);
    if (out.length >= 4) break;
  }
  return out;
}
export const table = (cols, head, rows, cls = '') => el('div', 'table-wrap', `<table class="${cls}"><colgroup>${cols.map((w) => `<col style="width: ${w}%">`).join('')}</colgroup>` +
  `<thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`);

// A legend of chips that toggle series: [{id, label, color, ...}], shown (object), onToggle.
export function legend(items, shown, onToggle) {
  const row = el('div', 'ctl-chips');
  for (const it of items) {
    const b = chip(it.label, shown[it.id], () => {
      shown[it.id] = !shown[it.id];
      setOn(b, shown[it.id]);
      onToggle();
    }, it);
    b.title = it.title || `Show or hide ${it.label}`;
    row.appendChild(b);
  }
  return row;
}
export function select(options, value, title, onChange, width = null) {
  const wrap = el('span', 'sel');
  const s = el('select');
  s.title = title;
  if (width) s.style.width = `${width}ch`;
  for (const o of options) s.appendChild(Object.assign(el('option', null, o.label), { value: o.value }));
  s.value = value;
  s.addEventListener('change', () => onChange(s.value));
  wrap.appendChild(s);
  return wrap;
}
export function numberInput(value, title, onChange, { width = 4, min = -Infinity, max = Infinity, integer = true } = {}) {
  const i = el('input', 'num');
  Object.assign(i, { type: 'text', value, title, inputmode: 'decimal', autocomplete: 'off', spellcheck: false });
  i.style.width = `${width + 0.5}ch`;
  const read = () => {
    const v = parseFloat(i.value.replace(',', '.'));
    return Number.isFinite(v) ? (integer ? Math.round(v) : v) : NaN;
  };
  i.addEventListener('input', () => {
    const v = read();
    if (v >= min && v <= max) onChange(v);
  });
  i.addEventListener('change', () => {
    let v = read();
    if (!Number.isFinite(v)) v = +value;
    v = Math.min(max, Math.max(min, v));
    i.value = v;
    value = v;
    onChange(v);
  });
  return i;
}
// A collapsed box with its toggle as the first line (the Data and method style).
export function foldBox(label, body, onOpen = null) {
  const box = el('div', 'method-box fold');
  const t = el('button', 'formula-toggle method-toggle', `${label} ↓`);
  t.type = 'button';
  t.setAttribute('aria-expanded', 'false');
  const inner = el('div', 'method-body');
  inner.hidden = true;
  inner.appendChild(body);
  t.addEventListener('click', () => {
    inner.hidden = !inner.hidden;
    t.setAttribute('aria-expanded', String(!inner.hidden));
    t.textContent = `${label} ${inner.hidden ? '↓' : '↑'}`;
    if (!inner.hidden && onOpen) onOpen();
  });
  box.append(t, inner);
  return box;
}

export const METRICS = [
  { id: 'annual', name: 'Annual return', def: 'Compounded growth of the strategy per year: (NAV end / NAV start)^(1/years) − 1.', f: (m) => pctS(100 * m.annual) },
  { id: 'vol', name: 'Volatility', def: 'How much the daily returns swing, annualised: standard deviation of daily returns × √252.', f: (m) => pct(100 * m.vol) },
  { id: 'sharpe', name: 'Sharpe ratio', def: 'Return earned above cash per unit of risk: (annual return − T-bill return) / volatility.', f: (m) => num(m.sharpe, 2, 'cash has no return above cash') },
  { id: 'maxDrawdown', name: 'Max drawdown', def: 'Largest fall from a peak to a later low of the strategy\'s value.', f: (m) => pctS(100 * m.maxDrawdown) },
  { id: 'beta', name: 'Beta to the index', def: 'How much the strategy moves with the index: 0.5 means it behaves, on average, like half the index.', f: (m) => num(m.beta, 2, 'not defined: the index does not move') },
];
// Five metrics from monthly returns (decimals): r strategy, c cash, x index.
export function monthlyMetrics(r, c, x) {
  const n = r.length;
  const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  const std = (a) => { const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, a.length - 1)); };
  let nav = 1, peak = 1, mdd = 0, g = 1;
  for (const v of r) {
    g *= 1 + v;
    nav = g;
    peak = Math.max(peak, nav);
    mdd = Math.min(mdd, nav / peak - 1);
  }
  const ex = r.map((v, k) => v - c[k]);
  const sx = std(ex);
  const mr = mean(r), mx = mean(x);
  let cov = 0, vx = 0;
  for (let k = 0; k < n; k++) { cov += (r[k] - mr) * (x[k] - mx); vx += (x[k] - mx) ** 2; }
  return { annual: g ** (12 / n) - 1, vol: std(r) * Math.sqrt(12), sharpe: sx > 1e-12 ? (mean(ex) * 12) / (sx * Math.sqrt(12)) : NaN, maxDrawdown: mdd, beta: vx > 0 ? cov / vx : NaN };
}
// The whole months of [start, end], as indices of the search's month list: those whose
// first and last trading days are inside it (and whole in the data).
export function monthsIn(S, start, end) {
  const out = [];
  S.months.forEach((m, k) => { if (S.whole[k] && start <= S.first[k] && S.last[k] <= end) out.push(k); });
  return out;
}
// The search outputs: month list, cash and index rows, one row per strategy.
export async function loadSearch(key) {
  try {
    const [meta, buf] = await Promise.all([fetch(`${GEN}${key}-search.json`).then((r) => (r.ok ? r.json() : null)), fetch(`${GEN}${key}-search.bin`).then((r) => (r.ok ? r.arrayBuffer() : null))]);
    if (!meta || !buf) return null;
    const M = meta.months.length;
    const view = new DataView(buf);
    const row = (j) => Float64Array.from({ length: M }, (_, k) => view.getFloat32(4 * (j * M + k), true));
    return {
      months: meta.months, first: meta.first, last: meta.last, whole: meta.whole, cash: row(0), index: row(1),
      list: meta.strategies.map((x, j) => ({ ...x, r: row(2 + j), refused: new Set(x.refused) })),
    };
  } catch {
    return null;
  }
}


// Timeline of the first trading days of a run (the builder's and the guide's): one row per
// line (slices of a ladder packed into rows), a bar from entry to exit with its strike, a dot
// at each entry; hover for the trade. res: a run with its trade log; legs: its strategy's.
export const timelineText = (res, days) => (res.ladder
  ? `The first ${days} trading days: each bar is one slice, from the day it is opened to its expiry, its strike written on it. ${res.L} slices are alive once the ladder is built.`
  : `The first ${days} trading days: each bar is one option, from the day it is opened to the day it expires or is rolled, its strike written on it; a dot marks each entry.`);
export function drawTimeline(mount, res, legs, maxDays = 60) {
  mount.replaceChildren();
  const days = Math.min(maxDays, res.dates.length);
  const bars = res.timeline.filter((b) => b.from < days);
  if (!bars.length && !legs.some((L) => L.type === 'index')) return mount.appendChild(el('p', 'muted', 'No option was opened in these days.'));
  // Rows: per line, the bars packed into the first row free at their start.
  const rows = [];
  const byLeg = d3.group(bars, (b) => b.leg);
  for (const [n, list] of [...byLeg.entries()].sort((a, b) => a[0] - b[0])) {
    const mine = [];
    for (const b of list.sort((a, c) => a.from - c.from)) {
      let r = mine.find((x) => x.end <= b.from);
      if (!r) {
        r = { leg: n, end: -1, bars: [], first: !mine.length };
        mine.push(r);
      }
      r.bars.push(b);
      r.end = b.to ?? Infinity;
    }
    rows.push(...mine);
  }
  const idx = legs.findIndex((L) => L.type === 'index');
  if (idx >= 0) rows.unshift({ leg: idx, index: true, first: true, bars: [] });
  const W = Math.max(600, mount.clientWidth || 1000);
  const rowH = res.ladder ? 15 : 22;
  const left = 150, right = 12, top = 4;
  const H = top + rows.length * rowH + 28;
  const x = d3.scaleLinear().domain([0, days]).range([left, W - right]);
  const svg = d3.select(mount).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', 'Timeline of the first trades');
  const label = (L) => (L.type === 'index' ? `${L.side > 0 ? 'holds' : 'shorts'} the index` : `${L.side > 0 ? 'buys' : 'sells'} ${L.type} ${L.strike.delta != null ? `Δ${L.strike.delta}` : `${+L.strike.pct}%`}`);
  const tip = d3.select(mount).append('div').attr('class', 'tip tl-tip');
  rows.forEach((r, k) => {
    const y = top + k * rowH;
    const L = legs[r.leg];
    if (r.first) svg.append('text').attr('class', 'tl-label').attr('x', 0).attr('y', y + rowH / 2).attr('dy', '0.32em').text(label(L));
    svg.append('line').attr('class', 'tl-row').attr('x1', left).attr('x2', W - right).attr('y1', y + rowH / 2).attr('y2', y + rowH / 2);
    if (r.index) {
      svg.append('rect').attr('class', 'tl-bar index').attr('x', x(0)).attr('y', y + 3).attr('width', x(days) - x(0)).attr('height', rowH - 6);
      return;
    }
    for (const b of r.bars) {
      const x0 = x(b.from), x1 = x(Math.min(days, b.to ?? days));
      const g = svg.append('g').attr('class', `tl-item ${b.side > 0 ? 'bought' : 'sold'}`);
      g.append('rect').attr('class', 'tl-bar').attr('x', x0).attr('y', y + 3).attr('width', Math.max(2, x1 - x0 - 1)).attr('height', rowH - 6);
      if (x1 - x0 > 44) g.append('text').attr('class', 'tl-strike').attr('x', x0 + 8).attr('y', y + rowH / 2).attr('dy', '0.32em').text(level(b.K));
      if (!res.ladder) g.append('circle').attr('class', 'tl-dot').attr('cx', x0).attr('cy', y + rowH / 2).attr('r', 3.5);
      g.on('pointerenter', (ev) => {
        const verb = b.side > 0 ? 'Bought' : 'Sold';
        const exit = b.to == null ? 'still held at the end of the period' : `${b.end === 'settle' ? 'settled' : 'closed'} on ${fmtDate(res.dates[b.to])} at ${pts(b.exitPrice)}`;
        tip.html(`<div class="head">${res.ladder ? `slice ${b.slice}` : `position ${b.slice}`}</div><div>${verb} the ${b.type} at strike ${level(b.K)} on ${fmtDate(res.dates[b.from])}, at ${pts(b.price)}; expiry ${fmtDate(b.expiry)}; ${exit}.</div>`)
          .classed('show', true);
        const [px] = d3.pointer(ev, mount);
        const tw = tip.node().offsetWidth;
        tip.style('left', `${Math.max(0, Math.min(px + 12, W - tw))}px`).style('top', `${y + rowH + 6}px`);
      }).on('pointerleave', () => tip.classed('show', false));
    }
  });
  const t = dateTicks([dayNumber(res.dates[0]), dayNumber(res.dates[days - 1])]);
  const xs = res.dates.slice(0, days).map(dayNumber);
  const ax = svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${top + rows.length * rowH + 4})`);
  const xd = d3.scaleLinear().domain([0, days]).range([left, W - right]);
  ax.call(d3.axisBottom(xd).tickValues(t.ticks.map((d) => xs.findIndex((v) => v >= d)).filter((k) => k >= 0)).tickFormat((k) => t.format(xs[k])).tickSize(4).tickPadding(6));
}
