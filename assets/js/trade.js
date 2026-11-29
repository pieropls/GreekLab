// The Trade page (trade/index.html): a systematic option strategy built the way a desk
// builds one, tested on the underlying's daily surface (_gen/trade/<key>-*), cash in
// T-bills (_gen/trade/tbill.json). Every number comes from the engine (backtest.js); the
// shelf, the search grid, the sentence and the rulebook from trade-strategies.js. No
// per-strategy code: a strategy is data.

import { injectHeader, renderMath, toc, fmt, fmtSigned } from './ui.js';
import { Plot, C, el, chip, setOn } from './charts.js';
import { CATALOGUE } from './legs.js';
import { UNDERLYINGS } from './trade-underlyings.js';
import {
  loadSurface, withCash, backtest, run, metrics, factsheet, regimes, moves, events, impliedRealised, fmtDate, dayNumber, isoOf, halfSpread, PARTS as PART_IDS,
} from './backtest.js';
import { SHELF, FAMILIES, sentence, rulebook, encode, decode, fromVanilla, strikeWords } from './trade-strategies.js';

const d3 = window.d3;
const GEN = new URL('../../_gen/trade/', import.meta.url).href;
const GREY = '#C9C9C4';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const clone = (x) => JSON.parse(JSON.stringify(x));
const q1 = (sel, root = document) => root.querySelector(sel);

// ---------------------------------------------------------------------------
// Formats: returns in % with one decimal and a sign (daily averages two); a missing value
// is n/a with the reason on hover; dates 12 Mar 2026.

const na = (why) => `<span class="na" title="${why}">n/a</span>`;
const pctS = (v, dp = 1, why = 'not defined for this run') => (Number.isFinite(v) ? `${fmtSigned(v, dp)}%` : na(why));
const pct = (v, dp = 1, why = 'not defined for this run') => (Number.isFinite(v) ? `${fmt(v, dp)}%` : na(why));
const num = (v, dp = 2, why = 'not defined for this run') => (Number.isFinite(v) ? fmt(v, dp) : na(why));
const signCls = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
const monthText = (ym) => `${MONTHS[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;
const shortDate = (iso) => `${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
const plural = (n, w, ws = `${w}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? w : ws}`;
const pts = (v) => (Number.isFinite(v) ? v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '–');
const level = (v) => v.toLocaleString('en-US', { maximumFractionDigits: 0 });

// Dates typed as "3 Mar 2026" or "2026-03-03".
function parseDate(text) {
  const t = text.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const m = t.match(/^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})$/);
  if (!m) return null;
  const mo = MONTHS.findIndex((x) => x.toLowerCase() === m[2].toLowerCase());
  return mo < 0 ? null : `${m[3]}-${String(mo + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

// Axis ticks for a span of day numbers: years, quarters, months or weeks.
function dateTicks([a, b]) {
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
const xsOf = (dates) => dates.map(dayNumber);
const snapper = (xs) => (v) => xs[Math.max(0, Math.min(xs.length - 1, d3.bisector((x) => x).center(xs, v)))];
const yRange = (series, [a, b]) => d3.extent(series.flatMap((s) => s.points.filter((p) => p[0] >= a && p[0] <= b).map((p) => p[1])));
// Log-scale ticks: the sparsest of three ladders (1-2-5, then finer) that puts at least
// four ticks inside the range.
function logTicks([lo, hi]) {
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
const table = (cols, head, rows, cls = '') => el('div', 'table-wrap', `<table class="${cls}"><colgroup>${cols.map((w) => `<col style="width: ${w}%">`).join('')}</colgroup>` +
  `<thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`);

// A legend of chips that toggle series: [{id, label, color, ...}], shown (object), onToggle.
function legend(items, shown, onToggle) {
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
function select(options, value, title, onChange, width = null) {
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
function numberInput(value, title, onChange, { width = 4, min = -Infinity, max = Infinity, integer = true } = {}) {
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
function foldBox(label, body, onOpen = null) {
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

// ---------------------------------------------------------------------------
// State and the URL

const LIVE = UNDERLYINGS.filter((u) => u.live);
const VANILLAS = Object.fromEntries(CATALOGUE.filter((e) => e.section === 'vanillas' && e.live).map((e) => [e.slug, e]));
const state = {
  u: LIVE[0].key, period: 'all', from: null, to: null,
  st: clone(SHELF[0].strategy), src: { kind: 'shelf', id: SHELF[0].id }, family: SHELF[0].family,
  nums: { before: 5, every: 21, ladder: 1, fridays: [2, 'last'] },
  rank: 'sharpe', filter: 'all', log: null, variant: null, // log: null = automatic (on beyond five years)
};
const data = { tbill: null, surf: {}, meta: {}, val: {}, search: {} };
let surf = null;
let last = null; // the last valid run
const underlying = () => UNDERLYINGS.find((u) => u.key === state.u);
const shelfOf = (id) => SHELF.find((s) => s.id === id);
const same = (a, b) => JSON.stringify(encode(a)) === JSON.stringify(encode(b));

function readURL() {
  const q = new URLSearchParams(location.search);
  if (q.get('u') && LIVE.some((u) => u.key === q.get('u'))) state.u = q.get('u');
  if (q.get('shelf') && shelfOf(q.get('shelf'))) {
    const s = shelfOf(q.get('shelf'));
    Object.assign(state, { st: clone(s.strategy), src: { kind: 'shelf', id: s.id }, family: s.family });
  } else if (q.get('s') && VANILLAS[q.get('s')]) {
    Object.assign(state, { st: fromVanilla(VANILLAS[q.get('s')].strategy), src: { kind: 'vanilla', slug: q.get('s') }, family: null });
  } else if (q.get('legs') != null) {
    Object.assign(state, { st: decode({ legs: q.get('legs'), sched: q.get('r'), n: q.get('n'), h: q.get('h') }), src: { kind: 'link' }, family: q.get('f') && FAMILIES[q.get('f')] ? q.get('f') : null });
  }
  if (q.get('p') && PERIODS.some((p) => p.id === q.get('p'))) state.period = q.get('p');
  if (q.get('from') || q.get('to')) Object.assign(state, { period: 'custom', from: q.get('from'), to: q.get('to') });
  rememberNums();
}
function writeURL() {
  const q = new URLSearchParams();
  if (state.u !== LIVE[0].key) q.set('u', state.u);
  const sh = state.src.kind === 'shelf' && shelfOf(state.src.id);
  if (sh && same(sh.strategy, state.st)) q.set('shelf', sh.id);
  else if (state.src.kind === 'vanilla' && same(fromVanilla(VANILLAS[state.src.slug].strategy), state.st)) q.set('s', state.src.slug);
  else {
    const e = encode(state.st);
    q.set('legs', e.legs);
    q.set('r', e.sched);
    if (e.n !== '100') q.set('n', e.n);
    if (e.h === '1') q.set('h', '1');
    if (state.family) q.set('f', state.family);
  }
  if (state.period === 'custom') {
    if (state.from) q.set('from', state.from);
    if (state.to) q.set('to', state.to);
  } else if (state.period !== 'all') q.set('p', state.period);
  history.replaceState(null, '', `${location.pathname}?${q.toString()}`);
}
// The numbers typed in the roll rules, kept when switching rule.
function rememberNums() {
  const sc = state.st.schedule;
  if (sc.mode === 'ladder') state.nums.ladder = sc.every;
  else if (sc.roll.before != null) state.nums.before = sc.roll.before;
  else if (sc.roll.every != null) state.nums.every = sc.roll.every;
  else if (sc.roll.fridays) state.nums.fridays = [...sc.roll.fridays];
}

// ---------------------------------------------------------------------------
// Periods: the whole data, three market episodes, the last three years and the last year,
// or two dates; each clamped to the data built.

const PERIODS = [
  { id: 'all', label: 'All' },
  { id: '2013-19', label: '2013–19', from: '2013-01-01', to: '2019-12-31' },
  { id: '2020', label: '2020', from: '2020-01-01', to: '2020-12-31' },
  { id: '2022', label: '2022', from: '2022-01-01', to: '2022-12-31' },
  { id: '3y', label: 'Last 3Y', years: 3 },
  { id: '1y', label: 'Last 1Y', years: 1 },
];
function rangeOf(p, s = surf) {
  const first = s.dates[0], lastDay = s.dates[s.n - 1];
  let a = first, b = lastDay;
  if (p.from) [a, b] = [p.from, p.to];
  if (p.years) {
    const d = new Date(`${lastDay}T00:00:00Z`);
    d.setUTCFullYear(d.getUTCFullYear() - p.years);
    d.setUTCDate(d.getUTCDate() + 1);
    a = d.toISOString().slice(0, 10);
  }
  a = a < first ? first : a;
  b = b > lastDay ? lastDay : b;
  return { start: a, end: b, ok: s.dates.filter((x) => x >= a && x <= b).length >= 20 };
}
function periodDates() {
  if (state.period === 'custom') return { start: state.from || surf.dates[0], end: state.to || surf.dates[surf.n - 1] };
  return rangeOf(PERIODS.find((p) => p.id === state.period));
}
const strategy = () => ({ ...state.st, underlying: state.u, ...periodDates() });
const periodText = () => {
  const p = periodDates();
  return `From ${fmtDate(p.start)} to ${fmtDate(p.end)}`;
};

// ---------------------------------------------------------------------------
// The top bar: underlying, period, Find the best

const BAR = {};
function bar(mount) {
  mount.hidden = false;
  const r1 = el('div', 'bar-row');
  BAR.u = UNDERLYINGS.map((u) => {
    const b = chip(u.live ? u.label : `${u.label} <span class="soon">soon</span>`, u.key === state.u, () => {
      if (!u.live || u.key === state.u) return;
      state.u = u.key;
      BAR.u.forEach((c, i) => setOn(c, UNDERLYINGS[i].key === state.u));
      load();
    });
    b.title = u.live ? `Options on the ${u.name}` : `${u.name}: its data is not built yet`;
    if (!u.live) {
      b.disabled = true;
      b.classList.add('off');
    }
    return b;
  });
  const uBox = el('div', 'bar-group');
  uBox.append(...BAR.u);
  BAR.p = PERIODS.map((p) => {
    const b = chip(p.label, state.period === p.id, () => {
      if (b.disabled) return;
      state.period = p.id;
      periodChanged();
    });
    return b;
  });
  const pBox = el('div', 'bar-group');
  pBox.append(el('span', 'blabel', 'Period'), ...BAR.p);
  r1.append(uBox, pBox);
  const r2 = el('div', 'bar-row');
  const dateInput = (which) => {
    const i = el('input', 'num date');
    Object.assign(i, { type: 'text', autocomplete: 'off', spellcheck: false });
    i.addEventListener('change', () => {
      const v = parseDate(i.value);
      if (!v) return syncBar();
      const clamped = v < surf.dates[0] ? surf.dates[0] : v > surf.dates[surf.n - 1] ? surf.dates[surf.n - 1] : v;
      const cur = periodDates();
      Object.assign(state, { period: 'custom', from: which === 'from' ? clamped : cur.start, to: which === 'to' ? clamped : cur.end });
      periodChanged();
    });
    return i;
  };
  BAR.from = dateInput('from');
  BAR.to = dateInput('to');
  BAR.span = el('span', 'muted small');
  const dBox = el('div', 'bar-group');
  dBox.append(el('span', 'muted', 'or from'), BAR.from, el('span', 'muted', 'to'), BAR.to, BAR.span);
  BAR.best = el('button', 'chip go', 'Find the best strategy');
  BAR.best.type = 'button';
  BAR.best.title = 'Rank every strategy of the search on this underlying and period, in section 07';
  BAR.best.addEventListener('click', () => {
    renderBest();
    q1('#best').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  r2.append(dBox, BAR.best);
  mount.append(r1, r2);
}
function syncBar() {
  PERIODS.forEach((p, i) => {
    const r = rangeOf(p);
    const b = BAR.p[i];
    b.disabled = !r.ok;
    b.classList.toggle('off', !r.ok);
    setOn(b, state.period === p.id);
    b.title = r.ok ? `${fmtDate(r.start)} to ${fmtDate(r.end)}` : `Outside the ${underlying().label} data built (${fmtDate(surf.dates[0])} to ${fmtDate(surf.dates[surf.n - 1])})`;
  });
  const p = periodDates();
  BAR.from.value = fmtDate(p.start);
  BAR.to.value = fmtDate(p.end);
  const range = `between ${fmtDate(surf.dates[0])} and ${fmtDate(surf.dates[surf.n - 1])}`;
  BAR.from.title = `First day of the test, ${range} (type a date like 3 Mar 2016)`;
  BAR.to.title = `Last day of the test, ${range}`;
  BAR.span.textContent = `data ${shortDate(surf.dates[0])} to ${shortDate(surf.dates[surf.n - 1])}`;
}

// ---------------------------------------------------------------------------
// 01 Strategy shelf: ten cards, each with its value over the period and its Sharpe ratio.

const SH = {};
function shelfMount(mount) {
  SH.grid = el('div', 'shelf');
  SH.cards = SHELF.map((s) => {
    const b = el('button', 'shelf-card');
    b.type = 'button';
    b.innerHTML = `<span class="name">${s.name}</span><span class="text">${s.text}</span><span class="spark-box"></span><span class="foot"><span class="sr muted">…</span><span class="arrow">→</span></span>`;
    b.title = sentence(s.strategy);
    b.addEventListener('click', () => {
      Object.assign(state, { st: clone(s.strategy), src: { kind: 'shelf', id: s.id }, family: s.family, variant: null });
      rememberNums();
      strategyChanged(true);
      q1('#strategy').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    SH.grid.appendChild(b);
    return b;
  });
  mount.appendChild(SH.grid);
}
function markShelf() {
  SHELF.forEach((s, i) => SH.cards[i].classList.toggle('on', state.src.kind === 'shelf' && state.src.id === s.id && same(s.strategy, state.st)));
}
let shelfJob = 0;
// The cards' runs, one per frame (the page stays responsive).
function renderShelf() {
  const job = ++shelfJob;
  const p = periodDates();
  SHELF.forEach((s, i) => {
    q1('.sr', SH.cards[i]).textContent = '…';
    q1('.spark-box', SH.cards[i]).innerHTML = '';
  });
  let i = 0;
  const step = () => {
    if (job !== shelfJob || i >= SHELF.length) return;
    const card = SH.cards[i];
    const res = run(surf, { ...SHELF[i].strategy, ...p }, { step: underlying().strikeStep, log: false });
    const ok = !res.error && res.entries.length;
    if (ok) {
      const m = metrics(res.nav, res.cash, res.index, res.dates.map(dayNumber), { start: 100 });
      q1('.sr', card).innerHTML = `Sharpe ${num(m.sharpe)} <span class="sep">·</span> ${pctS(100 * m.annual)} a year`;
      q1('.spark-box', card).innerHTML = spark(res.nav, res.index);
    } else q1('.sr', card).innerHTML = na(res.error || (res.refused[0] && res.refused[0].error) || 'no entry in the period');
    i++;
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
// The strategy's value (ink) over the index with dividends (grey), on one log scale.
function spark(nav, index, w = 200, h = 40) {
  const n = nav.length;
  const k = Math.max(1, Math.floor(n / 160));
  const pick = (a) => Array.from({ length: Math.ceil(n / k) }, (_, j) => a[Math.min(n - 1, j * k)]);
  const a = pick(nav), b = pick(index);
  const lo = Math.min(...a, ...b), hi = Math.max(...a, ...b);
  const x = d3.scaleLinear().domain([0, a.length - 1]).range([0, w]);
  const y = d3.scaleLog().domain([lo, hi === lo ? lo * 1.01 : hi]).range([h - 2, 2]);
  const line = d3.line().x((_, j) => x(j)).y((v) => y(v));
  return `<svg class="spark wide" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><line x1="0" x2="${w}" y1="${y(100)}" y2="${y(100)}"/><path class="bench" d="${line(b)}"/><path d="${line(a)}"/></svg>`;
}

// ---------------------------------------------------------------------------
// 02 Your strategy: four blocks with their definition, then the sentence, the rulebook
// and the timeline.

const DEF = {
  trade: 'Each line is one option bought or sold. Expiry: when the option ends ("monthly" is the third Friday, the listed contract desks trade). Strike: where it starts paying, in % of the index or by delta. Quantity: options per unit of notional; "pays for the others" sizes this line so the position costs nothing to open.',
  single: 'You hold one position; on each roll date it is closed and a new one is opened at the strikes of that day.',
  ladder: 'Every N days a new slice is opened and held to its expiry; slices overlap, so the strategy never depends on one day\'s prices.',
  size: 'How much index exposure the options cover, as a share of the strategy\'s value. 100% means a put-write could, at worst, buy the index with all its cash.',
  hedge: 'Daily delta hedge: each day, trade the index to cancel the position\'s exposure to small moves, so what is left is the bet on volatility.',
};
const ROLLS = [
  { id: 'atExpiry', label: 'at expiry', title: 'Hold the options to expiry; open the next ones the day the first one expires' },
  { id: 'before', label: 'days before expiry', title: 'Close and reopen when the first option has N calendar days left' },
  { id: 'weekday', label: 'every Friday', title: 'Close and reopen every Friday (the next trading day when it is a holiday)' },
  { id: 'fridays', label: 'on chosen Fridays', title: 'Close and reopen on the chosen Fridays of each month (the next trading day when one is a holiday)' },
  { id: 'every', label: 'every N trading days', title: 'Close and reopen every N trading days' },
];
// The 'nextRoll' expiry needs a Friday roll: leaving one, those options become monthly,
// and a muted line says so until the next change.
function dropNextRoll() {
  let n = 0;
  state.st.legs.forEach((L) => {
    if (L.expiry && L.expiry.listed === 'nextRoll') {
      L.expiry = { listed: 'monthly', minDays: 20 };
      n++;
    }
  });
  if (n) BL.info.textContent = `"Next roll date" needs one position rolled on Fridays, so ${n === 1 ? 'that option now expires' : 'those options now expire'} monthly, on the third Friday at least 20 days away.`;
}
const rollId = (r) => (r.atExpiry ? 'atExpiry' : r.before != null ? 'before' : r.weekday ? 'weekday' : r.fridays ? 'fridays' : 'every');
const BL = {};

function builderMount(mount) {
  const box = el('div', 'builder');
  mount.appendChild(box);
  const block = (title, def) => {
    const b = el('div', 'block');
    b.append(el('h3', null, title));
    if (def) b.append(el('p', 'def', def));
    box.appendChild(b);
    return b;
  };
  // 1. What you trade
  const b1 = block('What you trade', DEF.trade);
  BL.note = el('p', 'muted small loaded-note');
  const wrap = el('div', 'table-wrap');
  BL.table = el('table', 'legs');
  BL.table.innerHTML = '<colgroup><col style="width: 11%"><col style="width: 13%"><col style="width: 30%"><col style="width: 22%"><col style="width: 20%"><col style="width: 4%"></colgroup>' +
    '<thead><tr><th title="Buy the option or sell it">Side</th><th title="A call, a put, or the index itself">Option</th><th title="When the option ends: a number of days after entry, a listed expiry, or the next roll date">Expiry</th><th title="The strike in % of the index on the entry day, or by delta">Strike</th><th title="Options per unit of index notional, or sized so the position costs nothing to open">Quantity</th><th></th></tr></thead><tbody></tbody>';
  wrap.appendChild(BL.table);
  BL.error = el('p', 'builder-error');
  BL.error.setAttribute('role', 'alert');
  BL.info = el('p', 'muted small builder-info');
  BL.add = chip('+ line', false, () => {
    const opts = state.st.legs.filter((L) => L.type !== 'index');
    const lastLeg = opts.at(-1);
    state.st.legs.push(opts.length >= 4 ? { side: 1, type: 'index', qty: 1 } : lastLeg ? { ...clone(lastLeg), qty: lastLeg.qty === 'pays' ? 1 : lastLeg.qty } : { side: -1, type: 'put', expiry: { listed: 'monthly', minDays: 20 }, strike: { pct: 90 }, qty: 1 });
    edited();
  });
  BL.add.title = 'Add a line: a copy of the last option line, to change';
  const add = el('div', 'brow add');
  add.append(BL.add, el('span', 'muted small', 'at most 4 options and the index'));
  b1.append(BL.note, wrap, BL.error, BL.info, add);

  // 2. When you trade
  const b2 = block('When you trade', null);
  const choice = (id, label, def) => {
    const r = el('div', 'choice');
    const lab = el('label', 'chip roll');
    const radio = Object.assign(el('input'), { type: 'radio', name: 'mode', value: id });
    lab.append(radio, document.createTextNode(label));
    lab.title = def;
    radio.addEventListener('change', () => {
      state.st.schedule = id === 'ladder' ? { mode: 'ladder', every: state.nums.ladder } : { mode: 'single', roll: { atExpiry: true } };
      dropNextRoll();
      edited(true, true);
    });
    const ctl = el('span', 'bctl');
    const rules = el('div', 'rules-row');
    r.append(lab, ctl, ...(id === 'single' ? [rules] : []), el('p', 'def', def));
    b2.appendChild(r);
    return { lab, radio, ctl, rules };
  };
  BL.single = choice('single', 'One position, re-struck', DEF.single);
  BL.ladder = choice('ladder', 'A ladder of slices', DEF.ladder);
  // 3. Size
  const b3 = block('Size', null);
  BL.notional = numberInput(100, 'Index exposure of the options, in % of the strategy\'s value, 1 to 500', (v) => {
    state.st.notional = v;
    edited(false);
  }, { width: 3, min: 1, max: 500 });
  const sz = el('div', 'brow');
  sz.append(el('span', null, 'Notional'), BL.notional, el('span', 'muted', '% of the strategy\'s value'));
  b3.append(sz, el('p', 'def', DEF.size));
  // 4. Hedge
  const b4 = block('Hedge', null);
  BL.hedge = [false, true].map((h) => {
    const b = chip(h ? 'daily' : 'off', state.st.hedge === h, () => {
      state.st.hedge = h;
      edited(false);
    });
    b.title = h ? 'Each day at the snapshot, hold minus the position\'s delta in the index' : 'No hedge: the strategy keeps the delta of its options';
    return b;
  });
  const hz = el('div', 'brow');
  hz.append(...BL.hedge);
  b4.append(hz, el('p', 'def', DEF.hedge));

  // The three views.
  const views = el('div', 'views');
  views.append(el('h3', null, 'In one sentence'));
  BL.sentence = el('p', 'sentence');
  BL.refused = el('p', 'muted small refused');
  views.append(BL.sentence, BL.refused);
  BL.rules = el('ol', 'rules');
  views.appendChild(foldBox('Rules', BL.rules));
  views.append(el('h3', null, 'Timeline'));
  BL.tlText = el('p', 'muted small');
  BL.timeline = el('div', 'timeline');
  views.append(BL.tlText, BL.timeline);
  box.appendChild(views);
  syncBuilder();
}

// The controls from the state (after any change of structure).
function syncBuilder() {
  const st = state.st;
  const sc = st.schedule;
  const ladder = sc.mode === 'ladder';
  BL.single.radio.checked = !ladder;
  BL.ladder.radio.checked = ladder;
  BL.single.lab.classList.toggle('on', !ladder);
  BL.ladder.lab.classList.toggle('on', ladder);
  // Roll rules of the single position: five chips, numbers inline.
  const r = ladder ? null : sc.roll;
  const id = ladder ? null : rollId(r);
  const setRoll = (roll) => {
    state.st.schedule = { mode: 'single', roll };
    if (!roll.fridays && !roll.weekday) dropNextRoll();
    edited(true, true);
  };
  const ruleOf = (k) => (k === 'atExpiry' ? { atExpiry: true } : k === 'before' ? { before: state.nums.before } : k === 'weekday' ? { weekday: 'fri' } : k === 'fridays' ? { fridays: [...state.nums.fridays] } : { every: state.nums.every });
  BL.single.rules.replaceChildren(...ROLLS.map((x) => {
    const lab = el('label', `chip roll${x.id === id ? ' on' : ''}`);
    lab.title = x.title;
    const radio = Object.assign(el('input'), { type: 'radio', name: 'rule', value: x.id, checked: x.id === id });
    radio.addEventListener('change', () => setRoll(ruleOf(x.id)));
    lab.appendChild(radio);
    const num = (v, title, key, max) => numberInput(v, title, (n) => {
      state.nums[key] = n;
      if (state.st.schedule.mode === 'single' && rollId(state.st.schedule.roll) === key) {
        state.st.schedule.roll = { [key]: n };
        edited(false);
      }
    }, { width: 2, min: 1, max });
    if (x.id === 'before') lab.append(num(state.nums.before, 'Calendar days left on the first option when the position is rolled', 'before', 365), document.createTextNode(' days before expiry'));
    else if (x.id === 'every') lab.append(document.createTextNode('every '), num(state.nums.every, 'Trading days between two rolls', 'every', 500), document.createTextNode(' trading days'));
    else if (x.id === 'fridays') {
      const ORD = [{ value: '1', label: '1st' }, { value: '2', label: '2nd' }, { value: '3', label: '3rd' }, { value: '4', label: '4th' }, { value: 'last', label: 'last' }];
      const f = state.nums.fridays;
      const pick = (k) => select(k ? [{ value: '', label: '—' }, ...ORD] : ORD, f[k] != null ? String(f[k]) : '', k ? 'A second Friday of the month, or none' : 'A Friday of the month', (v) => {
        const nf = [...f];
        if (v === '') nf.splice(k, 1);
        else nf[k] = v === 'last' ? 'last' : +v;
        state.nums.fridays = [...new Set(nf.filter((z) => z != null))];
        setRoll({ fridays: state.nums.fridays.length ? [...state.nums.fridays] : [2] });
      }, 6.5);
      lab.append(document.createTextNode('on the '), pick(0), document.createTextNode(' and '), pick(1), document.createTextNode(' Friday'));
    } else lab.append(document.createTextNode(x.label));
    return lab;
  }));
  BL.single.rules.classList.toggle('off', ladder);
  BL.ladder.ctl.replaceChildren();
  if (ladder) BL.ladder.ctl.append(el('span', 'muted', 'a new slice every'), numberInput(sc.every, 'Trading days between two slices', (v) => { state.nums.ladder = v; state.st.schedule.every = v; edited(false); }, { width: 2, min: 1, max: 250 }), el('span', 'muted', 'trading days'));
  BL.notional.value = st.notional;
  BL.hedge.forEach((c, i) => setOn(c, st.hedge === [false, true][i]));
  legsTable();
  markShelf();
}

// One row per line, read left to right: sells · put · monthly, ≥ 20 days · 90 % of spot · 1.
function legsTable() {
  const body = q1('tbody', BL.table);
  body.replaceChildren();
  const legs = state.st.legs;
  const opts = legs.filter((L) => L.type !== 'index').length;
  const hasIndex = legs.some((L) => L.type === 'index');
  const calendar = state.st.schedule.mode === 'single' && (state.st.schedule.roll.fridays || state.st.schedule.roll.weekday);
  legs.forEach((L, i) => {
    const tr = el('tr');
    const td = () => tr.appendChild(el('td'));
    td().appendChild(select([{ value: '1', label: 'buys' }, { value: '-1', label: 'sells' }], String(L.side), 'Buy the option or sell it', (v) => { L.side = +v; edited(); }, 7.5));
    const types = [{ value: 'call', label: 'call' }, { value: 'put', label: 'put' }, { value: 'index', label: 'the index' }]
      .filter((t) => t.value === L.type || (t.value === 'index' ? !hasIndex : L.type !== 'index' || opts < 4));
    td().appendChild(select(types, L.type, 'A call, a put, or the index itself (for buy-writes and collars)', (v) => {
      if (v === 'index') legs[i] = { side: 1, type: 'index', qty: L.qty === 'pays' ? 1 : L.qty };
      else if (L.type === 'index') legs[i] = { side: L.side, type: v, expiry: { listed: 'monthly', minDays: 20 }, strike: { pct: 100 }, qty: L.qty };
      else L.type = v;
      edited();
    }, 10));
    if (L.type === 'index') {
      td().innerHTML = na('The index has no expiry: it is held for as long as the strategy runs (re-sized at each roll)');
      td().innerHTML = na('The index has no strike');
    } else {
      // Expiry: N days, monthly ≥ N days, Friday ≥ N days, or the next roll date.
      const e = L.expiry;
      const kind = e.days != null ? 'days' : e.listed;
      const cell = td();
      const kinds = [{ value: 'days', label: 'days' }, { value: 'monthly', label: 'monthly' }, { value: 'weekly', label: 'Friday' }, ...(calendar ? [{ value: 'nextRoll', label: 'next roll date' }] : [])];
      const ks = select(kinds, kind, 'Days after entry; a listed expiry (monthly: the third Friday; Friday: the weekly); or the next roll date of a Friday roll', (v) => {
        L.expiry = v === 'days' ? { days: 30 } : v === 'nextRoll' ? { listed: 'nextRoll' } : { listed: v, minDays: v === 'monthly' ? 20 : 5 };
        edited();
      }, kind === 'nextRoll' ? 17 : 9.5);
      if (kind === 'days') cell.append(numberInput(e.days, 'Calendar days from entry to expiry, 7 to 730', (v) => { L.expiry.days = v; edited(false); }, { width: 3, min: 7, max: 730 }), ks);
      else if (kind === 'nextRoll') cell.append(ks);
      else cell.append(ks, el('span', 'muted', ', ≥'), numberInput(e.minDays ?? 0, `The first ${kind === 'monthly' ? 'third Friday' : 'Friday'} at least this many days after entry`, (v) => { L.expiry.minDays = v; edited(false); }, { width: 2, min: 0, max: 365 }), el('span', 'unit', 'days'));
      // Strike: % of spot or delta.
      const sc = td();
      const sk = L.strike.delta != null ? 'delta' : 'pct';
      sc.append(numberInput(sk === 'delta' ? L.strike.delta : L.strike.pct, sk === 'delta' ? 'The call delta for a call, the absolute put delta for a put, 1 to 99; solved on each entry day, rounded to the strike grid' : 'Strike in % of the index on each entry day, rounded to the strike grid', (x) => {
        L.strike = sk === 'delta' ? { delta: x } : { pct: x };
        edited(false);
      }, sk === 'delta' ? { width: 3, min: 1, max: 99 } : { width: 4, min: 1, max: 300, integer: false }),
      select([{ value: 'pct', label: '% of spot' }, { value: 'delta', label: 'delta' }], sk, 'Set the strike in % of the index, or by its delta', (k) => {
        L.strike = k === 'delta' ? { delta: 25 } : { pct: 100 };
        edited();
      }, 11));
    }
    // Quantity: a number, or pays for the others.
    const qc = td();
    const pays = L.qty === 'pays';
    if (L.type !== 'index') qc.appendChild(select([{ value: 'n', label: 'number' }, { value: 'pays', label: 'pays for the others' }], pays ? 'pays' : 'n', 'A number of options per unit of notional, or sized at each entry so that the position costs nothing to open', (k) => {
      L.qty = k === 'pays' ? 'pays' : 1;
      edited();
    }, pays ? 21 : 8.5));
    if (!pays) qc.appendChild(numberInput(L.qty, L.type === 'index' ? 'Units of the index per unit of notional' : 'Options per unit of index notional: 1 is one option for each unit of the index the notional covers', (x) => { L.qty = x; edited(false); }, { width: 3, min: 0.01, max: 10, integer: false }));
    const rc = td();
    rc.className = 'rm';
    if (legs.length > 1) {
      const x = el('button', 'remove', '×');
      x.type = 'button';
      x.title = 'Remove this line';
      x.setAttribute('aria-label', 'Remove this line');
      x.addEventListener('click', () => { legs.splice(i, 1); edited(); });
      rc.appendChild(x);
    }
    body.appendChild(tr);
  });
  const full = opts >= 4 && hasIndex;
  BL.add.disabled = full;
  BL.add.classList.toggle('off', full);
  syncNote();
}
// Where the strategy comes from, while it is unchanged.
function syncNote() {
  const src = state.src;
  const sh = src.kind === 'shelf' && shelfOf(src.id);
  BL.note.innerHTML = sh && same(sh.strategy, state.st) ? `From the shelf: <em>${sh.name}</em>.`
    : src.kind === 'vanilla' && same(fromVanilla(VANILLAS[src.slug].strategy), state.st) ? `The legs of the <a href="../vanillas/${src.slug}.html">${VANILLAS[src.slug].name}</a> page, strikes in % of spot, on listed monthly expiries.`
    : src.kind === 'search' && data.search[state.u] && same(data.search[state.u].list[src.id].strategy, state.st) ? `From the search: <em>${data.search[state.u].list[src.id].name}</em>.` : '';
}

// Rules, sentence, timeline: the three views of the strategy.
function renderViews(bt) {
  const st = strategy();
  BL.sentence.innerHTML = sentence(st).replace(/T-bills/g, '<span class="nw">T-bills</span>');
  BL.rules.innerHTML = rulebook(st, underlying(), bt ? bt.main : null).map((r) => `<li>${r}</li>`).join('');
  const res = bt.main;
  const nRef = res.refused.length;
  const why = nRef ? res.refused[0].error.replace(/ on \d{1,2} [A-Z][a-z]{2} \d{4}/, '').replace(/\.$/, '').replace(/^The /, 'the ') : '';
  BL.refused.innerHTML = nRef ? `${plural(nRef, 'entry', 'entries')} of ${(res.entries.length + nRef).toLocaleString('en-US')} could not be made, ${nRef === 1 ? 'on' : 'the first on'} ${fmtDate(res.refused[0].date)} (${why}). ${res.ladder ? `${nRef === 1 ? 'That slice' : 'Those slices'} stayed in cash.` : `On ${nRef === 1 ? 'that day' : 'those days'} the strategy stayed in cash until the next entry.`}` : '';
  timeline(res);
}

// Timeline: the first 60 trading days; one row per line (slices of a ladder packed into
// rows), a bar from entry to exit with its strike, a dot at each entry; hover for the trade.
function timeline(res) {
  const mount = BL.timeline;
  mount.replaceChildren();
  const days = Math.min(60, res.dates.length);
  const bars = res.timeline;
  const legs = state.st.legs;
  BL.tlText.textContent = res.ladder
    ? `The first ${days} trading days: each bar is one slice, from the day it is opened to its expiry, its strike written on it. ${res.L} slices are alive once the ladder is built.`
    : `The first ${days} trading days: each bar is one option, from the day it is opened to the day it expires or is rolled, its strike written on it; a dot marks each entry.`;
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

// ---------------------------------------------------------------------------
// 03 Factsheet

const METRICS = [
  { id: 'annual', name: 'Annual return', def: 'Compounded growth of the strategy per year: (NAV end / NAV start)^(1/years) − 1.', f: (m) => pctS(100 * m.annual) },
  { id: 'vol', name: 'Volatility', def: 'How much the daily returns swing, annualised: standard deviation of daily returns × √252.', f: (m) => pct(100 * m.vol) },
  { id: 'sharpe', name: 'Sharpe ratio', def: 'Return earned above cash per unit of risk: (annual return − T-bill return) / volatility.', f: (m) => num(m.sharpe, 2, 'cash has no return above cash') },
  { id: 'maxDrawdown', name: 'Max drawdown', def: 'Largest fall from a peak to a later low of the strategy\'s value.', f: (m) => pctS(100 * m.maxDrawdown) },
  { id: 'beta', name: 'Beta to the index', def: 'How much the strategy moves with the index: 0.5 means it behaves, on average, like half the index.', f: (m) => num(m.beta, 2, 'not defined: the index does not move') },
];
const VALUE = {
  strategy: { id: 'strategy', label: 'strategy', color: C.ink, width: 2 },
  index: { id: 'index', label: 'index with dividends', color: GREY, width: 2 },
  cash: { id: 'cash', label: 'T-bills', color: GREY, width: 1.5, dash: '5 4' },
};
const F = {};
function factsheetMount(mount) {
  F.kpis = el('div', 'kpis five');
  mount.appendChild(F.kpis);
  F.shown = { strategy: true, index: true, cash: true };
  const ctl = legend(Object.values(VALUE).map((v) => ({ ...v, title: v.id === 'strategy' ? 'The strategy\'s value, 100 at the start' : v.id === 'index' ? 'The index with its dividends reinvested, 100 at the start' : 'Cash in 3-month T-bills, 100 at the start' })), F.shown, () => drawValue());
  F.log = chip('log scale', false, () => {
    state.log = !logOn();
    drawValue();
  });
  F.log.title = 'Equal distances for equal percentage changes: compare growth over a long period';
  F.log.classList.add('group');
  F.events = el('span', 'events');
  F.reset = chip('reset zoom', false, () => zoom(null));
  F.reset.title = 'Show the whole period again';
  F.reset.hidden = true;
  ctl.append(F.log, F.events, F.reset);
  mount.appendChild(ctl);
  const fig = el('figure', 'chart equity');
  mount.appendChild(fig);
  F.value = new Plot(fig, { height: 380, highlight: false, onZoom: (z) => zoom(z), ariaLabel: 'Value of the strategy, the index with dividends and T-bills' });
  F.dd = new Plot(fig, { height: 170, highlight: false, onZoom: (z) => zoom(z), ariaLabel: 'Drawdown of the strategy' });
  F.caption = el('p', 'muted small plot-caption');
  fig.appendChild(F.caption);
  mount.append(el('h3', null, 'Calendar years'));
  F.years = el('div');
  mount.appendChild(F.years);
  mount.append(el('h3', null, 'Monthly returns'));
  F.months = el('div', 'month-map');
  F.monthRead = el('p', 'muted small map-read');
  mount.append(F.months, F.monthRead);
  F.logBody = el('div');
  mount.appendChild(foldBox('Trade log', F.logBody, () => renderLog()));
  F.zoom = null;
}
// The value chart's scale: the user's choice, or log beyond five years (growth over a long
// period reads better on equal percentage steps).
const logOn = () => state.log ?? (last && last.sheet.years > 5);
function zoom(z) {
  F.zoom = z;
  F.reset.hidden = !z;
  for (const c of F.events.children) setOn(c, !!z && Math.abs(dayNumber(c.dataset.from) - z[0]) < 1e-9);
  drawValue();
}
function drawValue() {
  const res = last.main;
  const xs = xsOf(res.dates);
  const dom = F.zoom || [xs[0], xs.at(-1)];
  const series = [];
  if (F.shown.cash) series.push({ ...VALUE.cash, points: xs.map((x, k) => [x, res.cash[k]]) });
  if (F.shown.index) series.push({ ...VALUE.index, points: xs.map((x, k) => [x, res.index[k]]) });
  if (F.shown.strategy) series.push({ ...VALUE.strategy, points: xs.map((x, k) => [x, res.nav[k]]) });
  const big = moves(surf, res).slice(0, 5);
  const bigAt = new Map(big.map((m) => [xs[m.k], m]));
  const t = dateTicks(dom);
  let range = series.length ? yRange(series, dom) : [99, 101];
  if (range[0] == null) range = [99, 101];
  const log = logOn();
  setOn(F.log, log);
  const y = log
    ? { domain: [Math.min(range[0], 100) / 1.03, Math.max(range[1], 100) * 1.03], log: true, ticks: logTicks([Math.min(range[0], 100) / 1.03, Math.max(range[1], 100) * 1.03]), format: (v) => String(v), label: 'value (100 = start, log scale)' }
    : { domain: range, label: 'value (100 = start)' };
  F.value.render({
    x: { domain: dom, label: '', ticks: t.ticks, format: t.format, snap: snapper(xs) },
    y, base: 100,
    tip: {
      head: (v) => fmtDate(isoOf(v)), val: (v) => fmt(v, 1), order: ['strategy', 'index', 'cash'],
      extra: (v) => {
        const m = bigAt.get(v);
        return m ? `<div class="row"><span class="sw"></span><span class="lab">${underlying().label} move that day</span><span class="val">${pctS(m.move)}</span></div><div class="row"><span class="sw"></span><span class="lab">strategy that day</span><span class="val">${pctS(m.ret, 2)}</span></div>` : '';
      },
    },
    series: series.length ? series : [{ id: 'none', label: '', color: 'transparent', points: [[dom[0], 100], [dom[1], 100]], noTip: true }],
    ticks: F.shown.strategy ? big.map((m) => ({ id: m.date, x: xs[m.k], y: res.nav[m.k], cls: m.move > 0 ? 'up' : 'down' })) : [],
  });
  const dd = { id: 'dd', label: 'drawdown', color: C.neg, width: 1.5, points: xs.map((x, k) => [x, 100 * last.sheet.drawdown[k]]) };
  const ddr = yRange([dd], dom);
  F.dd.render({
    x: { domain: dom, label: 'date', ticks: t.ticks, format: t.format, snap: snapper(xs) },
    y: { domain: [Math.min(ddr[0] ?? 0, -0.1), 0], label: 'drawdown (%)' },
    tip: { head: (v) => fmtDate(isoOf(v)), val: (v) => pctS(v) },
    series: [dd], fill: 'dd',
  });
}
function renderFactsheet() {
  const bt = last, res = bt.main, sh = bt.sheet;
  const u = underlying();
  const m = sh.strategy, ix = sh.index, cs = sh.cash;
  q1('[data-live="factsheet"]').innerHTML = `${periodText()}, the strategy returned <span class="${signCls(m.annual)}">${pct(100 * m.annual)}</span> a year against ${pct(100 * ix.annual)} for the ${u.name} with dividends and ${pct(100 * cs.annual)} for T-bills, with a Sharpe ratio of ${num(m.sharpe)}.`
    .replace(/returned <span class="([a-z]*)">−/, 'lost <span class="$1">');
  F.kpis.innerHTML = METRICS.map((k) => `<div class="kpi"><span class="v ${k.id === 'annual' ? signCls(m.annual) : ''}">${k.f(m)}</span><span class="vs">index ${k.f(ix)}</span><span class="l">${k.name}</span><span class="d">${k.def}</span></div>`).join('');
  const ev = events(surf, res, u.events);
  F.events.replaceChildren(...ev.map((e) => {
    const b = chip(e.name, false, () => zoom(F.zoom && Math.abs(F.zoom[0] - dayNumber(e.from)) < 1e-9 ? null : [dayNumber(e.from), dayNumber(e.to)]));
    b.dataset.from = e.from;
    b.title = `Zoom to ${fmtDate(e.from)} to ${fmtDate(e.to)} (click again to reset)`;
    return b;
  }));
  F.zoom = null;
  F.reset.hidden = true;
  drawValue();
  F.caption.textContent = `All three start at 100. Ticks mark the five largest daily moves of the ${u.label} in the period; hover one for that day. Drag across a chart to zoom, double-click to reset.`;
  // Calendar years.
  const yrs = sh.calendar;
  F.years.replaceChildren(table([28, 24, 24, 24], ['Year', 'Strategy', `${u.label} with dividends`, 'Difference'], yrs.map((y, k) => {
    const part = k === 0 && res.dates[0].slice(5) > '01-05' ? ` <span class="muted">from ${fmtDate(res.dates[0]).replace(/ \d{4}$/, '')}</span>`
      : k === yrs.length - 1 && res.dates.at(-1).slice(5) < '12-24' ? ` <span class="muted">to ${fmtDate(res.dates.at(-1)).replace(/ \d{4}$/, '')}</span>` : '';
    const diff = 100 * (y.strategy - y.index);
    return [`${y.key}${part}`, pctS(100 * y.strategy), pctS(100 * y.index), `<span class="${signCls(diff)}">${pctS(diff)}</span>`];
  }), 'years r2 r3 r4'));
  renderMonths(sh.months);
  if (!F.logBody.parentElement.hidden) renderLog();
}
// Years x months, cells shaded from --neg to --pos by the month's return.
function renderMonths(months) {
  const byYear = d3.group(months, (m) => m.key.slice(0, 4));
  const big = d3.quantile(months.map((m) => Math.abs(m.strategy)).sort(d3.ascending), 0.95) || 0.01;
  const shade = (v) => {
    const a = Math.min(1, Math.abs(v) / big) * 0.55;
    return v >= 0 ? `rgba(31, 138, 76, ${a.toFixed(3)})` : `rgba(194, 54, 47, ${a.toFixed(3)})`;
  };
  const head = `<tr><th></th>${MONTHS.map((m) => `<th>${m}</th>`).join('')}</tr>`;
  const rows = [...byYear.entries()].map(([y, list]) => `<tr><th>${y}</th>${MONTHS.map((_, i) => {
    const m = list.find((x) => +x.key.slice(5) === i + 1);
    if (!m) return '<td class="none"></td>';
    const text = `${monthText(m.key)}: strategy ${pctS(100 * m.strategy)}, index ${pctS(100 * m.index)}${m.days < 15 ? ` (${m.days} trading days in the period)` : ''}`;
    return `<td style="background: ${shade(m.strategy)}" data-read="${text}" title="${text}"></td>`;
  }).join('')}</tr>`).join('');
  F.months.innerHTML = `<table class="months"><thead>${head}</thead><tbody>${rows}</tbody></table>`;
  const def = `Each cell is one month, green when the strategy gained and red when it lost; the stronger the colour, the larger the move (full colour at ${pct(100 * big)}). Hover a cell for its value.`;
  F.monthRead.textContent = def;
  F.months.onmouseover = (e) => { if (e.target.dataset.read) F.monthRead.textContent = e.target.dataset.read; };
  F.months.onmouseleave = () => { F.monthRead.textContent = def; };
}
// The trade log, one year at a time.
let logYear = null;
function renderLog() {
  const res = last.main;
  const legs = state.st.legs;
  const years = [...new Set(res.trades.map((t) => t.date.slice(0, 4)))];
  if (!years.includes(logYear)) logYear = years[0];
  const chips = el('div', 'ctl-chips');
  for (const y of years) {
    const b = chip(y, y === logYear, () => { logYear = y; renderLog(); });
    b.title = `The trades of ${y}`;
    chips.appendChild(b);
  }
  const verb = (t) => (t.type === 'index' ? (t.what === 'open' ? (t.side > 0 ? 'buys' : 'sells') : t.side > 0 ? 'sells' : 'buys back') : t.what === 'settle' ? 'settles' : t.what === 'open' ? (t.side > 0 ? 'buys' : 'sells') : t.side > 0 ? 'sells' : 'buys back');
  const rows = res.trades.filter((t) => t.date.startsWith(logYear)).map((t) => {
    const L = legs[t.leg];
    const what = t.type === 'index' ? 'the index' : `${t.type} ${L ? strikeWords(L) : ''}`;
    return [fmtDate(t.date), String(t.slice), verb(t), what, t.K == null ? na('The index has no strike') : level(t.K), t.expiry ? fmtDate(t.expiry) : na('The index has no expiry'),
      pct(Math.abs(t.notional)), pts(t.price), t.type === 'index' ? na('The index trades at no cost here') : t.what === 'settle' ? '0.00' : pts(t.cost)];
  });
  F.logBody.replaceChildren(el('p', 'muted small', `Every trade of ${logYear}: ${res.ladder ? 'slice' : 'position'} number, notional in % of the strategy's value that day, price and half-spread cost per option in index points.`), chips,
    table([12, 10, 9, 15, 8, 13, 10, 11, 12], ['Date', res.ladder ? 'Slice' : 'Position', 'Trade', 'Option', 'Strike', 'Expiry', 'Notional', 'Price', 'Cost'], rows, 'log r2 r5 r7 r8 r9'));
}

// ---------------------------------------------------------------------------
// 04 Why: the Greek split, and implied against realised volatility

const PARTS = [
  { id: 'delta', label: 'delta', color: C.ink, width: 2, what: 'direction: delta times the move of the index' },
  { id: 'gamma', label: 'gamma', color: '#2F5BEA', width: 2, what: 'half gamma times the move squared' },
  { id: 'vega', label: 'vega', color: '#7490E8', width: 2, dash: '6 4', what: 'vega times the change of each option\'s implied vol' },
  { id: 'theta', label: 'theta', color: '#0B1F66', width: 2, dash: '2 3', what: 'time: theta times the days passed, with the interest on cash and the dividends' },
  { id: 'costs', label: 'costs', color: C.neg, width: 2, what: 'half the bid-ask spread, paid on every trade' },
  { id: 'residual', label: 'residual', color: GREY, width: 2, what: 'the rest: large moves, the smile and the curve moving' },
];
const W4 = {};
function whyMount(mount) {
  W4.shown = Object.fromEntries(PARTS.map((p) => [p.id, true]));
  mount.appendChild(legend(PARTS.map((p) => ({ ...p, title: `Show or hide the part from ${p.label}` })), W4.shown, () => drawGreeks()));
  const fig = el('figure', 'chart');
  mount.appendChild(fig);
  W4.plot = new Plot(fig, { height: 320, highlight: true, ariaLabel: 'Cumulative return by Greek' });
  W4.table = el('div');
  mount.appendChild(W4.table);
  mount.append(el('h3', null, 'Implied against realised'));
  W4.ivText = el('p');
  mount.appendChild(W4.ivText);
  W4.ivShown = { iv: true, rv: true };
  mount.appendChild(legend([{ id: 'iv', label: '30-day implied vol', color: C.ink, width: 2, title: 'The at-the-money implied vol of 30-day options on each day' }, { id: 'rv', label: 'realised over the next 30 days', color: C.accent, width: 1.5, title: 'How much the index actually moved over the 30 days that followed, annualised' }], W4.ivShown, () => drawIV()));
  const fig2 = el('figure', 'chart');
  mount.appendChild(fig2);
  W4.iv = new Plot(fig2, { height: 300, highlight: false, ariaLabel: 'Implied against realised volatility' });
}
function drawGreeks() {
  const res = last.main;
  const xs = xsOf(res.dates);
  const series = PARTS.filter((p) => W4.shown[p.id]).map((p) => {
    let c = 0;
    return { ...p, points: xs.map((x, k) => [x, (c += res.parts[p.id][k])]) };
  });
  const dom = [xs[0], xs.at(-1)];
  const t = dateTicks(dom);
  W4.plot.render({
    x: { domain: dom, label: 'date', ticks: t.ticks, format: t.format, snap: snapper(xs) },
    y: { domain: series.length ? yRange(series, dom) : [-1, 1], label: 'summed daily return (% of value)' },
    tip: { head: (v) => `summed to ${fmtDate(isoOf(v))}`, val: (v) => pctS(v), order: PARTS.map((p) => p.id) },
    series: series.length ? series : [{ id: 'none', label: '', color: 'transparent', points: [[dom[0], 0], [dom[1], 0]], noTip: true }],
  });
}
function drawIV() {
  const res = last.main;
  const xs = xsOf(res.dates);
  const ir = last.ivrv;
  const series = [];
  if (W4.ivShown.rv) series.push({ id: 'rv', label: 'realised, next 30 days', color: C.accent, width: 1.5, points: xs.map((x, k) => [x, 100 * ir.rv[k]]) });
  if (W4.ivShown.iv) series.push({ id: 'iv', label: '30-day implied', color: C.ink, width: 2, points: xs.map((x, k) => [x, 100 * ir.iv[k]]) });
  const dom = [xs[0], xs.at(-1)];
  const t = dateTicks(dom);
  W4.iv.render({
    x: { domain: dom, label: 'date', ticks: t.ticks, format: t.format, snap: snapper(xs) },
    y: { domain: [0, Math.max(10, ...series.flatMap((s) => s.points.map((p) => p[1])).filter(Number.isFinite))], label: 'volatility (%)' },
    tip: { head: (v) => fmtDate(isoOf(v)), val: (v) => pct(v, 1, 'the 30 days after are not in the data yet'), order: ['iv', 'rv'] },
    series: series.length ? series : [{ id: 'none', label: '', color: 'transparent', points: [[dom[0], 0], [dom[1], 0]], noTip: true }],
  });
}
function renderWhy() {
  const sh = last.sheet;
  const parts = PARTS.map((p) => ({ ...p, v: sh.parts[p.id] }));
  const main = parts.filter((p) => ['delta', 'gamma', 'vega', 'theta'].includes(p.id)).sort((a, b) => Math.abs(b.v) - Math.abs(a.v));
  const did = (p) => `${p.label} ${p.v >= 0 ? 'made' : 'lost'} ${pct(Math.abs(p.v / sh.years))}`;
  q1('[data-live="why"]').innerHTML = `The two largest parts, a year: ${did(main[0])} of the value, ${did(main[1])}.`;
  drawGreeks();
  const total = parts.reduce((v, p) => v + p.v, 0);
  W4.table.replaceChildren(table([16, 14, 14, 56], ['Part', 'Summed', 'A year', 'What it is'], [
    ...parts.map((p) => [p.label, pctS(p.v), pctS(p.v / sh.years), p.what]),
    ['<em>total</em>', pctS(total), pctS(total / sh.years), 'the daily returns summed: the parts add up to them exactly'],
  ], 'parts r2 r3'));
  const ir = (last.ivrv = impliedRealised(surf, last.main.i0, last.main.i1));
  const gap = 100 * (ir.iv0 - ir.rv0);
  W4.ivText.innerHTML = !ir.days ? 'The period is too short to compare: the 30 days after it are not in the data.'
    : `On average, 30-day options were priced at ${pct(100 * ir.iv0)} volatility and the index then moved at ${pct(100 * ir.rv0)}: ` +
      (Math.abs(gap) < 0.1 ? 'in this period options were priced at almost exactly the moves that followed, so neither side was paid for the risk.'
        : gap > 0 ? `option sellers were paid ${num(gap, 1)} points for the risk, and buyers paid it.`
        : `in this period the index moved more than priced: buyers gained ${num(-gap, 1)} points, and sellers paid them.`) +
      ' Options usually cost more than the moves they insure, which is why selling them tends to earn and buying them tends to lose, until a crash makes the index move more than anyone priced.';
  drawIV();
}

// ---------------------------------------------------------------------------
// 05 When it pays: by volatility regime, by direction, the big days, the events

const R5 = {};
function whenMount(mount) {
  R5.regimes = el('div');
  R5.direction = el('div');
  R5.events = el('div');
  mount.append(R5.regimes, el('p', null, `And by the direction of the index that day:`), R5.direction, R5.events);
}
function renderWhen() {
  const res = last.main;
  const u = underlying();
  const rg = regimes(surf, res);
  const rows = rg.rows;
  const has = rows.filter((r) => r.days);
  const best = has.reduce((x, y) => (y.mean > x.mean ? y : x));
  const worst = has.reduce((x, y) => (y.mean < x.mean ? y : x));
  const whenText = (r) => (r.name === 'middle' ? 'in the middle' : r.name);
  q1('[data-live="when"]').innerHTML = `It does best when volatility is ${whenText(best)} (${pctS(best.mean, 2)} a day on average) and worst when it is ${whenText(worst)} (${pctS(worst.mean, 2)}).`;
  const cut = rg.cuts.map((c) => pct(100 * c));
  const band = [`below ${cut[0]}`, `${cut[0]} to ${cut[1]}`, `above ${cut[1]}`];
  R5.regimes.replaceChildren(table([12, 20, 10, 20, 22, 16], ['Volatility', '30-day ATM vol', 'Days', 'Average daily return', 'Volatility of daily return', 'Positive days'],
    rows.map((r, i) => [r.name, band[i], r.days.toLocaleString('en-US'), pctS(r.mean, 2, 'no day in this regime'), pct(r.vol, 2, 'fewer than two days in this regime'), pct(100 * r.positive, 0, 'no day in this regime')]), 'regime r3 r4 r5 r6'));
  const mv = moves(surf, res);
  const group = (list) => ({ days: list.length, move: list.length ? d3.mean(list, (m) => m.move) : NaN, ret: list.length ? d3.mean(list, (m) => m.ret) : NaN });
  const up = group(mv.filter((m) => m.move > 0)), down = group(mv.filter((m) => m.move < 0));
  const top = mv.slice(0, 10);
  R5.direction.replaceChildren(
    table([34, 14, 26, 26], ['Days', 'Count', `Average ${u.label} move`, 'Average return of the strategy'], [
      [`${u.label} up`, up.days.toLocaleString('en-US'), pctS(up.move, 2), pctS(up.ret, 2)],
      [`${u.label} down`, down.days.toLocaleString('en-US'), pctS(down.move, 2), pctS(down.ret, 2)],
    ], 'direction r2 r3 r4'),
    el('p', null, `The ${top.length} largest ${u.label} moves of the period, one by one (average return of the strategy on them: ${pctS(d3.mean(top, (m) => m.ret), 2)}):`),
    table([48, 26, 26], ['Day', `${u.label} move`, 'Return of the strategy'], top.map((m) => [fmtDate(m.date), pctS(m.move, 2), pctS(m.ret, 2)]), 'direction r2 r3'),
  );
  const ev = events(surf, res, u.events);
  R5.events.replaceChildren(...(ev.length ? [el('p', null, 'Over the market events inside the period:'), table([34, 22, 22, 22], ['Event', 'Window', 'Strategy', `${u.label} with dividends`],
    ev.map((e) => [e.name, `${fmtDate(e.from)} to ${fmtDate(e.to)}`, pctS(e.ret), pctS(e.index)]), 'events r3 r4')] : []));
}

// ---------------------------------------------------------------------------
// 06 Delta hedging: the same strategy with the hedge off and on

const H6 = {};
const HEDGE = { plain: { color: C.ink, width: 2 }, hedged: { color: C.accent, width: 2 } };
function hedgingMount(mount) {
  H6.shown = { plain: true, hedged: true };
  mount.appendChild(legend([{ id: 'plain', label: 'not hedged', ...HEDGE.plain, title: 'The strategy keeping the delta of its options' }, { id: 'hedged', label: 'hedged daily', ...HEDGE.hedged, title: 'The same strategy, its delta hedged with the index every day' }], H6.shown, () => drawHedging()));
  const fig = el('figure', 'chart');
  mount.appendChild(fig);
  H6.plot = new Plot(fig, { height: 320, highlight: false, ariaLabel: 'Value with and without the delta hedge' });
  H6.table = el('div');
  mount.appendChild(H6.table);
}
function drawHedging() {
  const xs = xsOf(last.plain.dates);
  const series = [];
  if (H6.shown.plain) series.push({ id: 'plain', label: 'not hedged', ...HEDGE.plain, points: xs.map((x, k) => [x, last.plain.nav[k]]) });
  if (H6.shown.hedged) series.push({ id: 'hedged', label: 'hedged daily', ...HEDGE.hedged, points: xs.map((x, k) => [x, last.hedged.nav[k]]) });
  const dom = [xs[0], xs.at(-1)];
  const t = dateTicks(dom);
  H6.plot.render({
    x: { domain: dom, label: 'date', ticks: t.ticks, format: t.format, snap: snapper(xs) },
    y: { domain: series.length ? yRange(series, dom) : [99, 101], label: 'value (100 = start)' },
    base: 100,
    tip: { head: (v) => fmtDate(isoOf(v)), val: (v) => fmt(v, 1), order: ['plain', 'hedged'] },
    series: series.length ? series : [{ id: 'none', label: '', color: 'transparent', points: [[dom[0], 100], [dom[1], 100]], noTip: true }],
  });
}
function renderHedging() {
  const a = last.sheets.plain, b = last.sheets.hedged;
  drawHedging();
  H6.table.replaceChildren(table([40, 30, 30], ['Metric', 'Not hedged', 'Hedged daily'], [
    ...METRICS.map((k) => [`<span title="${k.def}">${k.name}</span>`, k.f(a.strategy), k.f(b.strategy)]),
    ...['delta', 'gamma', 'vega', 'theta'].map((k) => [`From ${k}, a year`, pctS(a.parts[k] / a.years), pctS(b.parts[k] / b.years)]),
  ], 'stats r2 r3'));
}

// ---------------------------------------------------------------------------
// 07 Find the best: the stored month-end returns of every strategy of the grid, ranked on
// the period's whole months; the twelve months after; the strike x expiry map.

const B7 = {};
const RANKS = [{ id: 'sharpe', label: 'Sharpe ratio' }, { id: 'annual', label: 'annual return' }, { id: 'maxDrawdown', label: 'smallest drawdown' }];
const FILTERS = [{ id: 'all', label: 'all' }, { id: 'sells', label: 'sells volatility' }, { id: 'buys', label: 'buys volatility' }, { id: 'hedged', label: 'delta hedged' }];
function bestMount(mount) {
  const c1 = el('div', 'ctl-chips');
  c1.append(el('span', 'blabel', 'Rank by'));
  B7.rank = RANKS.map((r) => {
    const b = chip(r.label, state.rank === r.id, () => { state.rank = r.id; renderBest(); });
    b.title = r.id === 'maxDrawdown' ? 'The smallest fall from a peak first' : `The highest ${r.label} first`;
    c1.appendChild(b);
    return b;
  });
  B7.filters = FILTERS.map((f) => {
    const b = chip(f.label, state.filter === f.id, () => { state.filter = f.id; renderBest(); });
    b.title = f.id === 'all' ? 'Every strategy of the search' : f.id === 'sells' ? 'Strategies that sell options: put-writes, buy-writes, straddles, strangles, put spreads' : f.id === 'buys' ? 'Strategies that buy options: tail hedges, call spreads, the long straddle' : 'Strategies hedged with the index every day';
    if (f.id === 'all') b.classList.add('group');
    c1.appendChild(b);
    return b;
  });
  B7.after = el('p');
  B7.table = el('div');
  B7.mapHead = el('h3', null, 'Strike × expiry');
  B7.mapText = el('p');
  B7.variants = el('div', 'ctl-chips');
  B7.map = el('div');
  mount.append(c1, B7.table, B7.after, B7.mapHead, B7.mapText, B7.variants, B7.map);
}
// Five metrics from monthly returns (decimals): r strategy, c cash, x index.
function monthlyMetrics(r, c, x) {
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
function monthsIn(S, start, end) {
  const out = [];
  S.months.forEach((m, k) => { if (S.whole[k] && start <= S.first[k] && S.last[k] <= end) out.push(k); });
  return out;
}
function ranking() {
  const S = data.search[state.u];
  const p = periodDates();
  const ks = monthsIn(S, p.start, p.end);
  const after = ks.length ? Array.from({ length: 12 }, (_, j) => ks.at(-1) + 1 + j).filter((k) => k < S.months.length) : [];
  const col = (row, idx) => idx.map((k) => row[k]);
  const cash = col(S.cash, ks), index = col(S.index, ks);
  const keep = S.list.filter((x) => state.filter === 'all' || (state.filter === 'hedged' ? x.strategy.hedge : FAMILIES[x.family][state.filter]));
  let excluded = 0;
  const rows = [];
  for (const x of keep) {
    if (ks.some((k) => x.refused.has(k) || !Number.isFinite(x.r[k]))) { excluded++; continue; }
    const m = monthlyMetrics(col(x.r, ks), cash, index);
    const okAfter = after.length === 12 && after.every((k) => !x.refused.has(k) && Number.isFinite(x.r[k]));
    const ma = okAfter ? monthlyMetrics(col(x.r, after), col(S.cash, after), col(S.index, after)) : null;
    rows.push({ x, m, after: ma });
  }
  const key = state.rank;
  rows.sort((a, b) => (Number.isFinite(b.m[key]) ? b.m[key] : -Infinity) - (Number.isFinite(a.m[key]) ? a.m[key] : -Infinity));
  return { rows, ks, after, excluded, total: keep.length, S };
}
function renderBest() {
  const S = data.search[state.u];
  B7.rank.forEach((b, i) => setOn(b, state.rank === RANKS[i].id));
  B7.filters.forEach((b, i) => setOn(b, state.filter === FILTERS[i].id));
  const head = q1('[data-live="best"]');
  if (!S) {
    head.textContent = `The search is not built for the ${underlying().label} yet.`;
    [B7.table, B7.after, B7.map, B7.variants].forEach((x) => x.replaceChildren());
    B7.mapText.textContent = '';
    return;
  }
  const t0 = performance.now();
  const rk = ranking();
  B7.ms = performance.now() - t0;
  const { rows, ks, excluded, total } = rk;
  if (!ks.length || !rows.length) {
    head.textContent = !ks.length ? 'The period holds no whole month: choose a longer one to rank the strategies.' : 'No strategy of this filter can run on every month of the period.';
    [B7.table, B7.after].forEach((x) => x.replaceChildren());
    renderMap(rk);
    return;
  }
  const rankName = RANKS.find((r) => r.id === state.rank).label;
  const w = rows[0];
  head.innerHTML = `From ${monthText(S.months[ks[0]])} to ${monthText(S.months[ks.at(-1)])}, the best of ${total.toLocaleString('en-US')} strategies by ${rankName} is <em>${w.x.name}</em>: ${pctS(100 * w.m.annual)} a year, Sharpe ratio ${num(w.m.sharpe)}, max drawdown ${pctS(100 * w.m.maxDrawdown)}.` +
    (excluded ? ` ${plural(excluded, 'strategy', 'strategies')} could not run on every month of the period (a strike outside the data on some entry) and ${excluded === 1 ? 'is' : 'are'} left out.` : '') +
    ' The ranking uses month-end values, so its numbers differ a little from the factsheet\'s daily ones.';
  const top = rows.slice(0, 10);
  const loadBtn = (x) => `<button type="button" class="chip load" data-id="${x.id}" title="Load it into 02 and rerun everything">Load</button>`;
  const cur = (x) => same(x.strategy, state.st);
  const tbl = table([5, 25, 9, 11, 8, 9, 7, 9, 9, 8], ['', 'Strategy', 'Annual return', 'Volatility', 'Sharpe', 'Max drawdown', 'Beta', '<span title="Annual return over the 12 months after the period">After: return</span>', '<span title="Sharpe ratio over the 12 months after the period">After: Sharpe</span>', ''],
    top.map((r, i) => [String(i + 1), `${r.x.name}${cur(r.x) ? ' <span class="tag live">loaded</span>' : ''}`, pctS(100 * r.m.annual), pct(100 * r.m.vol), num(r.m.sharpe), pctS(100 * r.m.maxDrawdown), num(r.m.beta),
      r.after ? pctS(100 * r.after.annual) : na('the data ends before the twelve months after the period'), r.after ? num(r.after.sharpe) : na('the data ends before the twelve months after the period'), loadBtn(r.x)]), 'best r3 r4 r5 r6 r7 r8 r9');
  B7.table.replaceChildren(tbl);
  for (const b of B7.table.querySelectorAll('button.load')) b.addEventListener('click', () => {
    const x = S.list[+b.dataset.id];
    Object.assign(state, { st: clone(x.strategy), src: { kind: 'search', id: x.id }, family: x.family, variant: x.map.variant });
    rememberNums();
    strategyChanged(true);
    q1('#strategy').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  const withAfter = top.filter((r) => r.after);
  const avg = (f) => d3.mean(withAfter, f);
  B7.after.innerHTML = `The best of ${total.toLocaleString('en-US')} backtests is partly luck. This column shows how each winner did in the twelve months that followed. ` +
    (withAfter.length ? `On average, the ${withAfter.length === top.length ? `${top.length} winners` : `${withAfter.length} winners with those months in the data`} returned ${pctS(100 * avg((r) => r.m.annual))} a year in the period and ${pctS(100 * avg((r) => r.after.annual))} in the twelve months after (Sharpe ratio ${num(avg((r) => r.m.sharpe))}, then ${num(avg((r) => r.after.sharpe))}).`
      : 'The data ends before the twelve months after this period: choose an earlier period to see them.');
  renderMap(rk);
}
// Sharpe ratios of the loaded family on a grid of strike (rows) by expiry (columns), for
// one variant (schedule and hedge); the loaded strategy's cell outlined.
function renderMap(rk) {
  const S = data.search[state.u];
  const fam = state.family && FAMILIES[state.family] ? state.family : null;
  B7.variants.replaceChildren();
  if (!fam || !rk.ks.length) {
    B7.mapText.textContent = fam ? '' : 'The map shows a family of the search: load a strategy from the shelf or from the ranking.';
    B7.map.replaceChildren();
    return;
  }
  const list = S.list.filter((x) => x.family === fam);
  const variants = [...new Set(list.map((x) => x.map.variant))];
  const loaded = list.find((x) => same(x.strategy, state.st));
  const variant = variants.includes(state.variant) ? state.variant : loaded ? loaded.map.variant : variants[0];
  if (variants.length > 1) for (const v of variants) {
    const b = chip(v, v === variant, () => { state.variant = v; renderMap(rk); });
    b.title = `The ${FAMILIES[fam].name.toLowerCase()} strategies ${v === 'at expiry' ? 'held to expiry' : v}`;
    B7.variants.appendChild(b);
  }
  const cells = list.filter((x) => x.map.variant === variant);
  const strikes = [...new Set(cells.map((x) => x.map.strike))];
  const exps = [...new Set(cells.map((x) => x.map.expiry))];
  const cash = rk.ks.map((k) => S.cash[k]), index = rk.ks.map((k) => S.index[k]);
  const val = new Map(cells.map((x) => {
    const bad = rk.ks.some((k) => x.refused.has(k) || !Number.isFinite(x.r[k]));
    return [x.id, bad ? NaN : monthlyMetrics(rk.ks.map((k) => x.r[k]), cash, index).sharpe];
  }));
  const all = [...val.values()].filter(Number.isFinite);
  const big = Math.max(0.25, ...all.map(Math.abs));
  const shade = (v) => (!Number.isFinite(v) ? 'transparent' : v >= 0 ? `rgba(31, 138, 76, ${(0.5 * Math.min(1, v / big)).toFixed(3)})` : `rgba(194, 54, 47, ${(0.5 * Math.min(1, -v / big)).toFixed(3)})`);
  B7.mapText.innerHTML = `The Sharpe ratio of every ${FAMILIES[fam].name.toLowerCase()} of the search over the same months, by strike and expiry${loaded ? ', the loaded one outlined' : ''}. A good result surrounded by good results is more trustworthy than a lone one.`;
  const head = `<tr><th>${fam === 'strangle' || fam === 'riskreversal' ? 'Delta' : 'Strike'}</th>${exps.map((e) => `<th>${e}</th>`).join('')}</tr>`;
  const body = strikes.map((k) => `<tr><th>${k}</th>${exps.map((e) => {
    const x = cells.find((c) => c.map.strike === k && c.map.expiry === e);
    if (!x) return '<td class="none"></td>';
    const v = val.get(x.id);
    return `<td class="${loaded && loaded.id === x.id ? 'loaded' : ''}" style="background: ${shade(v)}" title="${x.name}">${Number.isFinite(v) ? fmt(v, 2) : na('refused on some entry of the period')}</td>`;
  }).join('')}</tr>`).join('');
  B7.map.innerHTML = `<table class="smap"><thead>${head}</thead><tbody>${body}</tbody></table>`;
}

// ---------------------------------------------------------------------------
// 08 Data and method

function renderMethod() {
  const meta = surf.meta, val = data.val[state.u];
  const u = underlying();
  const core = val.core;
  const hs = Array.from({ length: surf.n }, (_, i) => halfSpread(surf, i, 30 / 365, 1)).filter(Number.isFinite).sort((a, b) => a - b);
  q1('[data-live="method"]').innerHTML = `Yes, within its limits: near the money (strikes from 80% to 120% of the forward, 7 days to 1 year), the ${u.label} surface reprices the real quotes within ${num(core.vol_err)} vol points (median). ` +
    `The bid-ask is tighter still (about ${num(200 * hs[hs.length >> 1])} vol points wide at one month), so ${pct(100 * core.inside, 0)} of the repriced mids fall inside it.`;
  const tb = data.tbill;
  q1('[data-live="sources"]').innerHTML = LIVE.map((x) => {
    const m = data.meta[x.key];
    return m ? `<li><em>${x.label} options</em>: Databento OPRA (${m.dataset}, the best bid and offer across exchanges, one record a minute), ${m.roots.join(' and ')}, from ${fmtDate(m.range[0])} to ${fmtDate(m.range[1])}, ${plural(m.dates.length, 'trading day')}, ${m.quotes.total.toLocaleString('en-US')} out-of-the-money quotes (${m.quotes.median.toLocaleString('en-US')} on a median day). One snapshot a day at ${m.snapshot}.</li>` : '';
  }).join('') +
    (surf.cash === 'tbill' ? `<li><em>T-bills</em>: FRED, series DTB3 (3-month Treasury bill, secondary market, discount basis), daily from ${fmtDate(tb.dates[0])} to ${fmtDate(tb.dates.at(-1))}, retrieved ${fmtDate(tb.retrieved)}; later days keep the last rate.</li>`
      : '<li><em>Cash</em>: the T-bill file could not be loaded, so cash earns the short rate implied by put-call parity on the surface.</li>') +
    '<li><em>Dividends</em>: implied from the option forwards and discount factors of each day; no dividend data is used.</li>';
  q1('[data-live="grid"]').textContent = `${meta.tenors.length} tenors from ${meta.tenors[0]} to ${meta.tenors.at(-1)} days, ${meta.moneyness.length} strikes from ${pct(100 * meta.moneyness[0], 0)} to ${pct(100 * meta.moneyness.at(-1), 0)} of the forward, every day; the forward and discount curves on the same tenors`;
  valKey = state.u;
  validationTable();
}
let valMetric = 0, valKey = null;
// The validation table of each live underlying (chips), by expiry and moneyness bucket.
async function validationTable() {
  const mount = q1('[data-mount="validation"]');
  if (!LIVE.some((x) => x.key === valKey)) valKey = state.u;
  if (!data.val[valKey]) data.val[valKey] = await fetch(`${GEN}${valKey}-validation.json`).then((r) => r.json());
  const val = data.val[valKey];
  const uChips = el('div', 'ctl-chips');
  if (LIVE.length > 1) for (const x of LIVE) {
    const b = chip(x.label, x.key === valKey, () => { valKey = x.key; validationTable(); });
    b.title = `The validation of the ${x.label} surface`;
    uChips.appendChild(b);
  }
  const METRIC = [
    ['vol_err', 'error in vol points', 'Median |surface vol - quote implied vol|, in vol points, out-of-the-money quotes', (c) => num(c.vol_err, 2, 'no out-of-the-money quote in this bucket')],
    ['px_err', 'error in % of mid', 'Median |model price - mid| / mid, in %', (c) => pct(c.px_err, 1, 'no quote in this bucket')],
    ['inside', 'inside the bid-ask', 'Share of repriced mids between the bid and the ask', (c) => pct(c.inside == null ? NaN : 100 * c.inside, 0, 'no quote in this bucket')],
  ];
  const chips = el('div', 'ctl-chips');
  METRIC.forEach(([, label, title], i) => {
    const b = chip(label, i === valMetric, () => { valMetric = i; validationTable(); });
    b.title = title;
    chips.appendChild(b);
  });
  const f = METRIC[valMetric][3];
  const rows = val.tenor_buckets.map((t) => [t, ...val.moneyness_buckets.map((m) => {
    const c = val.cells.find((x) => x.tenor === t && x.moneyness === m);
    return c && c.quotes ? f(c) : na('no quote in this bucket');
  })]);
  mount.replaceChildren(uChips, el('p', 'muted small', `${UNDERLYINGS.find((x) => x.key === valKey).label}: ${val.days.length} random days, ${val.all.quotes.toLocaleString('en-US')} quotes; near the money (80% to 120%, 7 days to 1 year) the median error is ${num(val.core.vol_err)} vol points.`), chips,
    table([20, 16, 16, 16, 16, 16], ['Expiry', ...val.moneyness_buckets.map((m) => `K/F ${m}`)], rows, 'validation r2 r3 r4 r5 r6'));
}

// ---------------------------------------------------------------------------
// Runs

let timer = null;
// A change of structure (rebuild the controls) or of a number (keep them, so the field
// being typed in keeps its focus).
function edited(structure = true, keepInfo = false) {
  if (!keepInfo) BL.info.textContent = '';
  if (structure) syncBuilder();
  else {
    markShelf();
    syncNote();
  }
  clearTimeout(timer);
  timer = setTimeout(() => runNow(false), 150);
}
function strategyChanged() {
  syncBuilder();
  runNow(false);
}
function periodChanged() {
  syncBar();
  runNow(true);
}
function runNow(periodToo) {
  syncBar();
  writeURL();
  const bt = backtest(surf, strategy(), { step: underlying().strikeStep });
  if (bt.error) {
    BL.error.textContent = bt.error;
    if (!last) return;
  } else {
    BL.error.textContent = '';
    last = bt;
  }
  renderViews(last);
  renderFactsheet();
  renderWhy();
  renderWhen();
  renderHedging();
  if (periodToo) {
    renderShelf();
    renderBest();
  } else if (data.search[state.u]) renderBest();
}

// The search outputs: month list, cash and index rows, one row per strategy.
async function loadSearch(key) {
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

async function load() {
  const u = underlying();
  const loading = q1('[data-loading]');
  loading.textContent = `Loading the ${u.label} surface…`;
  loading.hidden = false;
  try {
    if (!data.tbill) data.tbill = await fetch(`${GEN}tbill.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (!data.surf[u.key]) {
      const [s, val, search] = await Promise.all([loadSurface(GEN, u.key), fetch(`${GEN}${u.key}-validation.json`).then((r) => r.json()), loadSearch(u.key)]);
      data.surf[u.key] = withCash(s, data.tbill);
      data.meta[u.key] = s.meta;
      data.val[u.key] = val;
      data.search[u.key] = search;
    }
    await Promise.all(LIVE.filter((x) => !data.meta[x.key]).map((x) => fetch(`${GEN}${x.key}-meta.json`).then((r) => r.json()).then((m) => { data.meta[x.key] = m; }).catch(() => null)));
    surf = data.surf[u.key];
    if (state.period !== 'custom' && !rangeOf(PERIODS.find((p) => p.id === state.period)).ok) state.period = 'all';
    if (!BL.table) {
      bar(q1('[data-mount="bar"]'));
      shelfMount(q1('[data-mount="shelf"]'));
      builderMount(q1('[data-mount="builder"]'));
      factsheetMount(q1('[data-mount="factsheet"]'));
      whyMount(q1('[data-mount="why"]'));
      whenMount(q1('[data-mount="when"]'));
      hedgingMount(q1('[data-mount="hedging"]'));
      bestMount(q1('[data-mount="best"]'));
      const toggle = q1('#method .method-toggle');
      const body = q1('#method-body');
      toggle.addEventListener('click', () => {
        body.hidden = !body.hidden;
        toggle.setAttribute('aria-expanded', String(!body.hidden));
        toggle.textContent = `Data and method ${body.hidden ? '↓' : '↑'}`;
      });
      renderMath(q1('#method'));
    }
    loading.hidden = true;
    for (const s of document.querySelectorAll('main.trade > section')) s.hidden = false;
    last = null;
    renderMethod();
    runNow(true);
    if (!last) {
      // The link asked for a strategy the data cannot run: say why, start from the shelf.
      const why = BL.error.textContent;
      const s0 = SHELF[0];
      Object.assign(state, { st: clone(s0.strategy), src: { kind: 'shelf', id: s0.id }, family: s0.family });
      syncBuilder();
      runNow(true);
      BL.error.textContent = `The strategy in the link could not run (${why.replace(/\.$/, '')}), so the page starts from ${s0.name}.`;
    }
  } catch (e) {
    loading.textContent = `The ${u.label} data could not be loaded (${e.message}).`;
    loading.classList.add('builder-error');
  }
}

injectHeader();
readURL();
toc(q1('.toc'), [
  { id: 'shelf', n: '01', label: 'Strategy shelf' }, { id: 'strategy', n: '02', label: 'Your strategy' }, { id: 'factsheet', n: '03', label: 'Factsheet' },
  { id: 'why', n: '04', label: 'Why' }, { id: 'when', n: '05', label: 'When it pays' }, { id: 'hedging', n: '06', label: 'Delta hedging' },
  { id: 'best', n: '07', label: 'Find the best' }, { id: 'method', n: '08', label: 'Data and method' },
]);
load();
