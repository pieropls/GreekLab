// The Trade page (trade/index.html): the builder, then the backtest of the position on the
// underlying's surface (_gen/trade/<key>-*), every number from the engine (backtest.js).
// Strategy-agnostic: a strategy is data ({legs, roll, hedge, start, end}); presets come
// from the vanilla structures of CATALOGUE (legs.js) with no per-strategy code.

import { injectHeader, renderMath, toc, fmt, fmtSigned } from './ui.js';
import { Plot, C, el, chip, setOn } from './charts.js';
import { CATALOGUE } from './legs.js';
import { UNDERLYINGS } from './trade-underlyings.js';
import { loadSurface, backtest, stats, regimes, moves, events, fmtDate, halfSpread } from './backtest.js';

const d3 = window.d3;
const GEN = new URL('../../_gen/trade/', import.meta.url).href;
const DAY_MS = 86400000;
const GREY = '#C9C9C4';
const SHORTCUTS = [['1W', 7], ['1M', 30], ['3M', 91], ['6M', 182], ['1Y', 365]];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ---------------------------------------------------------------------------
// Formats: P&L in % of notional, one decimal and a sign; daily averages two decimals; a
// missing value is n/a with the reason on hover.

const na = (why) => `<span class="na" title="${why}">n/a</span>`;
const pctS = (v, dp = 1, why = 'not defined for this run') => (Number.isFinite(v) ? `${fmtSigned(v, dp)}%` : na(why));
const pct = (v, dp = 1, why = 'not defined for this run') => (Number.isFinite(v) ? `${fmt(v, dp)}%` : na(why));
const num = (v, dp = 2, why = 'not defined for this run') => (Number.isFinite(v) ? fmt(v, dp) : na(why));
const signCls = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
const monthText = (ym) => `${MONTHS[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;
const dayOf = (iso) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
const isoOf = (day) => new Date(day * DAY_MS).toISOString().slice(0, 10);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// Dates typed as "3 Mar 2026" or "2026-03-03".
function parseDate(text) {
  const t = text.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const m = t.match(/^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})$/);
  if (!m) return null;
  const mo = MONTHS.findIndex((x) => x.toLowerCase() === m[2].toLowerCase());
  return mo < 0 ? null : `${m[3]}-${String(mo + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

// Axis ticks for a span of days: years, quarters, months or weeks; labels as dates.
function dateTicks([a, b]) {
  const span = b - a;
  const out = [];
  const start = new Date(a * DAY_MS);
  if (span <= 120) {
    // Mondays, every week up to 45 days, every other week beyond.
    const every = span <= 45 ? 1 : 2;
    let n = 0;
    for (let d = Math.ceil(a); d <= b; d++) if (new Date(d * DAY_MS).getUTCDay() === 1 && n++ % every === 0) out.push(d);
    return { ticks: out, format: (d) => { const x = new Date(d * DAY_MS); return `${x.getUTCDate()} ${MONTHS[x.getUTCMonth()]}`; } };
  }
  const step = span > 3 * 365 ? 12 : span > 500 ? 3 : 1;
  let y = start.getUTCFullYear(), m = start.getUTCMonth();
  for (;;) {
    const d = Date.UTC(y, m, 1) / DAY_MS;
    if (d > b) break;
    if (d >= a && m % step === 0) out.push(d);
    m++;
    if (m === 12) { m = 0; y++; }
  }
  return { ticks: out, format: (d) => { const x = new Date(d * DAY_MS); return step === 12 ? String(x.getUTCFullYear()) : `${MONTHS[x.getUTCMonth()]} ${x.getUTCFullYear()}`; } };
}

// ---------------------------------------------------------------------------
// Strategies: the default (the user's example), the vanilla presets, the URL encoding.

const IDEA = {
  legs: [
    { side: 1, type: 'call', tenor: 30, strike: { pct: 102 }, qty: 1 },
    { side: -1, type: 'put', tenor: 182, strike: { delta: 25 }, qty: 'finance' },
  ],
  roll: { every: 5 }, hedge: false,
};
// A vanilla page's legs: reference strikes become % of spot (reference spot 100),
// maturities tenors in days (3M 91, 6M 182), stock an index leg, quantities stay; rolled at
// expiry, or 5 days before the near expiry when the legs expire on different dates.
function fromVanilla(entry) {
  const st = entry.strategy;
  const tenorOf = (T) => {
    const d = Math.round(T * 365);
    const near = SHORTCUTS.find(([, v]) => Math.abs(v - d) <= 1);
    return near ? near[1] : d;
  };
  const legs = st.legs.map((L) => ({ side: L.side, type: L.type, tenor: tenorOf(L.T), strike: { pct: L.K }, qty: L.qty }));
  if (st.stock) legs.unshift({ side: Math.sign(st.stock), type: 'index', qty: Math.abs(st.stock) });
  const several = new Set(st.legs.map((L) => L.T)).size > 1;
  return { legs, roll: several ? { before: 5 } : { atExpiry: true }, hedge: false };
}
const VANILLAS = CATALOGUE.filter((e) => e.section === 'vanillas' && e.live);
const PRESETS = { idea: IDEA, ...Object.fromEntries(VANILLAS.map((e) => [e.slug, fromVanilla(e)])) };
const clone = (x) => JSON.parse(JSON.stringify(x));
// Start from none: one plain leg to change, or to add others to.
const PLAIN = { side: 1, type: 'call', tenor: 30, strike: { pct: 100 }, qty: 1 };
const sameLegs = (a, b) => JSON.stringify({ l: a.legs, r: a.roll }) === JSON.stringify({ l: b.legs, r: b.roll });

// Legs in the URL: side (b, s) . type (c, p, i) . tenor . strike (p102, d25) . size (1, f).
const encodeLeg = (L) => [L.side > 0 ? 'b' : 's', L.type[0], ...(L.type === 'index' ? [] : [L.tenor, L.strike.delta != null ? `d${L.strike.delta}` : `p${L.strike.pct}`]), L.qty === 'finance' ? 'f' : L.qty].join('.');
function decodeLeg(t) {
  const p = t.split('.');
  const side = p[0] === 's' ? -1 : 1;
  const type = { c: 'call', p: 'put', i: 'index' }[p[1]];
  if (!type) return null;
  if (type === 'index') return { side, type, qty: +p[2] || 1 };
  const strike = p[3]?.[0] === 'd' ? { delta: +p[3].slice(1) } : { pct: +(p[3] || 'p100').slice(1) };
  return { side, type, tenor: +p[2] || 30, strike, qty: p[4] === 'f' ? 'finance' : +p[4] || 1 };
}
const encodeRoll = (r) => (r.atExpiry ? 'x' : r.every != null ? `e${r.every}` : `b${r.before}`);
const decodeRoll = (t) => (t?.[0] === 'e' ? { every: +t.slice(1) || 5 } : t?.[0] === 'b' ? { before: +t.slice(1) || 5 } : t === 'x' ? { atExpiry: true } : null);

// ---------------------------------------------------------------------------
// Page state

const state = { u: UNDERLYINGS.find((u) => u.live).key, preset: 'idea', ...clone(IDEA), rollN: { every: 5, before: 5 }, period: 'all', from: null, to: null };
let surf = null;
let last = null; // the last valid run

function readURL() {
  const q = new URLSearchParams(location.search);
  if (q.get('u') && UNDERLYINGS.some((u) => u.key === q.get('u') && u.live)) state.u = q.get('u');
  const s = q.get('s');
  if (s && PRESETS[s]) Object.assign(state, { preset: s, ...clone(PRESETS[s]) });
  else if (q.get('legs')) {
    const legs = q.get('legs').split('_').map(decodeLeg).filter(Boolean);
    if (legs.length) Object.assign(state, { preset: 'none', legs, roll: decodeRoll(q.get('roll')) || { atExpiry: true }, hedge: false });
  }
  if (q.get('hedge') === '1') state.hedge = true;
  if (q.get('roll') && s && PRESETS[s]) state.roll = decodeRoll(q.get('roll')) || state.roll;
  if (['6m', '3m'].includes(q.get('p'))) state.period = q.get('p');
  if (q.get('from') || q.get('to')) Object.assign(state, { period: 'custom', from: q.get('from'), to: q.get('to') });
  if (state.roll.every != null) state.rollN.every = state.roll.every;
  if (state.roll.before != null) state.rollN.before = state.roll.before;
}

function writeURL() {
  const q = new URLSearchParams();
  if (state.u !== UNDERLYINGS.find((u) => u.live).key) q.set('u', state.u);
  const preset = state.preset !== 'none' && sameLegs(state, PRESETS[state.preset]);
  if (preset) q.set('s', state.preset);
  else {
    q.set('legs', state.legs.map(encodeLeg).join('_'));
    q.set('roll', encodeRoll(state.roll));
  }
  if (state.hedge) q.set('hedge', '1');
  if (state.period === 'custom') {
    if (state.from) q.set('from', state.from);
    if (state.to) q.set('to', state.to);
  } else if (state.period !== 'all') q.set('p', state.period);
  history.replaceState(null, '', `${location.pathname}?${q.toString().replaceAll('%2C', ',')}`);
}

// The run's period: all the data built, its last 6 or 3 months, or two dates.
function periodDates() {
  const lastDay = surf.dates[surf.n - 1];
  if (state.period === 'custom') return { start: state.from || surf.dates[0], end: state.to || lastDay };
  if (state.period === 'all') return { start: surf.dates[0], end: lastDay };
  const months = state.period === '6m' ? 6 : 3;
  const d = new Date(`${lastDay}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - months);
  d.setUTCDate(d.getUTCDate() + 1);
  return { start: d.toISOString().slice(0, 10), end: lastDay };
}
const strategy = () => ({ legs: state.legs, roll: state.roll, hedge: state.hedge, ...periodDates() });
const underlying = () => UNDERLYINGS.find((u) => u.key === state.u);

// ---------------------------------------------------------------------------
// Small DOM helpers

const q1 = (sel, root = document) => root.querySelector(sel);
function select(options, value, title, onChange, width = null) {
  const wrap = el('span', 'sel');
  const s = el('select');
  s.title = title;
  if (width) s.style.width = `${width}ch`;
  for (const o of options) {
    if (o.group) {
      const g = el('optgroup');
      g.label = o.group;
      for (const x of o.options) g.appendChild(Object.assign(el('option', null, x.label), { value: x.value }));
      s.appendChild(g);
    } else s.appendChild(Object.assign(el('option', null, o.label), { value: o.value }));
  }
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
const row = (label, title, ...children) => {
  const r = el('div', 'brow');
  const l = el('span', 'blabel', label);
  l.title = title;
  const c = el('div', 'bctl');
  c.append(...children);
  r.append(l, c);
  return r;
};

// ---------------------------------------------------------------------------
// 01 Build

const B = {};
function builder(mount) {
  const box = el('div', 'builder');
  mount.appendChild(box);
  // Underlying: the live ones, then the others greyed with "soon".
  const uChips = UNDERLYINGS.map((u) => {
    const b = chip(u.live ? u.label : `${u.label} <span class="soon">soon</span>`, u.key === state.u, () => {
      if (!u.live || u.key === state.u) return;
      state.u = u.key;
      uChips.forEach((c, i) => setOn(c, UNDERLYINGS[i].key === state.u));
      load();
    });
    b.title = u.live ? `${u.name} options` : `${u.name}: not built yet`;
    if (!u.live) {
      b.disabled = true;
      b.classList.add('off');
    }
    return b;
  });
  box.appendChild(row('Underlying', 'The index the options are written on', ...uChips));

  // Start from: the user's idea or any of the 40 vanilla structures, by group.
  const groups = [...new Set(VANILLAS.map((e) => e.group))].map((g) => ({ group: g, options: VANILLAS.filter((e) => e.group === g).map((e) => ({ value: e.slug, label: e.name })) }));
  B.preset = select([{ value: 'none', label: 'none' }, { value: 'idea', label: 'Your idea' }, ...groups], state.preset,
    'Fill the legs from a structure of the Vanillas section or from the example; none starts from one plain leg', (v) => {
      state.preset = v;
      if (v !== 'none') Object.assign(state, clone(PRESETS[v]), { hedge: state.hedge });
      else state.legs = [clone(PLAIN)];
      syncRoll();
      legsTable();
      changed();
    });
  B.presetNote = el('span', 'muted small');
  box.appendChild(row('Start from', 'Fill the legs from a structure', B.preset, B.presetNote));

  // The legs.
  const wrap = el('div', 'table-wrap');
  B.table = el('table', 'legs');
  B.table.innerHTML = '<colgroup><col style="width: 11%"><col style="width: 11%"><col style="width: 31%"><col style="width: 23%"><col style="width: 19%"><col style="width: 5%"></colgroup>' +
    '<thead><tr><th title="Buy or sell the leg">Side</th><th title="Call, put, or the index itself">Type</th><th title="Calendar days to expiry when the leg is opened">Tenor</th><th title="Strike in % of the spot, or by delta">Strike</th><th title="Units per 100 of notional, or sized so the premiums net to zero">Size</th><th></th></tr></thead><tbody></tbody>';
  wrap.appendChild(B.table);
  B.error = el('p', 'builder-error');
  B.error.setAttribute('role', 'alert');
  box.append(wrap, B.error);
  // A new leg copies the last option leg (a straddle or a calendar is then one change away).
  B.add = chip('+ leg', false, () => {
    const options = state.legs.filter((L) => L.type !== 'index');
    const lastLeg = options.at(-1);
    state.legs.push(options.length >= 4 ? { side: 1, type: 'index', qty: 1 } : lastLeg ? { ...clone(lastLeg), qty: lastLeg.qty === 'finance' ? 1 : lastLeg.qty } : clone(PLAIN));
    state.preset = 'none';
    legsTable();
    changed();
  });
  B.add.title = 'Add a leg: a copy of the last option leg, to change';
  B.addNote = el('span', 'muted small', 'at most 4 option legs and 1 index leg');
  const add = el('div', 'brow add');
  add.append(B.add, B.addNote);
  box.appendChild(add);

  // Roll: at expiry, every N trading days, or N days before the shortest leg expires.
  const mode = (key, html, title) => {
    const lab = el('label', 'chip roll');
    lab.title = title;
    const radio = Object.assign(el('input'), { type: 'radio', name: 'roll', value: key });
    lab.appendChild(radio);
    lab.insertAdjacentHTML('beforeend', html);
    radio.addEventListener('change', () => {
      state.roll = key === 'atExpiry' ? { atExpiry: true } : { [key]: state.rollN[key] };
      syncRoll();
      changed();
    });
    return lab;
  };
  B.rollModes = {
    atExpiry: mode('atExpiry', 'at expiry', 'Hold until the shortest leg expires, then open the same legs again the next trading day'),
    every: mode('every', 'every <span data-n="every"></span> trading days', 'Close everything and open the same legs again every N trading days'),
    before: mode('before', '<span data-n="before"></span> days before expiry', 'Close everything and open the same legs again when the shortest leg has N calendar days left'),
  };
  for (const key of ['every', 'before']) {
    const n = numberInput(state.rollN[key], key === 'every' ? 'Trading days between two re-strikes' : 'Calendar days left on the shortest leg when it is rolled', (v) => {
      state.rollN[key] = v;
      if (state.roll[key] != null) {
        state.roll = { [key]: v };
        changed();
      }
    }, { width: 3, min: 1, max: 500 });
    q1(`[data-n="${key}"]`, B.rollModes[key]).replaceWith(n);
    B.rollModes[key].n = n;
  }
  box.appendChild(row('Roll', 'When the position is closed and opened again at the day\'s spot', ...Object.values(B.rollModes)));

  // Delta hedge: off or daily.
  B.hedge = [false, true].map((h) => {
    const b = chip(h ? 'daily' : 'off', state.hedge === h, () => {
      state.hedge = h;
      B.hedge.forEach((c, i) => setOn(c, state.hedge === [false, true][i]));
      changed();
    });
    b.title = h ? 'Every day at the snapshot, hold minus the position\'s delta in the index' : 'No hedge: the position keeps its delta';
    return b;
  });
  box.appendChild(row('Delta hedge', 'Hedge the position\'s delta with the index, every day', ...B.hedge));

  // Period: all the data built, the last 6 or 3 months, or two dates.
  const PERIODS = [['all', 'All'], ['6m', 'Last 6 months'], ['3m', 'Last 3 months']];
  B.period = PERIODS.map(([key, label]) => {
    const b = chip(label, state.period === key, () => {
      state.period = key;
      syncPeriod();
      changed();
    });
    b.title = key === 'all' ? 'Every day of the data built' : `The ${label.toLowerCase()} of the data built`;
    return b;
  });
  const dateInput = (which) => {
    const i = el('input', 'num date');
    Object.assign(i, { type: 'text', autocomplete: 'off', spellcheck: false });
    i.addEventListener('change', () => {
      const v = parseDate(i.value);
      if (!v) {
        syncPeriod();
        return;
      }
      const clamped = v < surf.dates[0] ? surf.dates[0] : v > surf.dates[surf.n - 1] ? surf.dates[surf.n - 1] : v;
      const cur = periodDates();
      Object.assign(state, { period: 'custom', from: which === 'from' ? clamped : cur.start, to: which === 'to' ? clamped : cur.end });
      syncPeriod();
      changed();
    });
    return i;
  };
  B.from = dateInput('from');
  B.to = dateInput('to');
  box.appendChild(row('Period', 'The days the backtest runs on', ...B.period, el('span', 'muted', 'or from'), B.from, el('span', 'muted', 'to'), B.to));

  B.time = el('p', 'muted small runtime');
  box.append(B.time);
  syncRoll();
  legsTable();
}

function syncRoll() {
  for (const [key, lab] of Object.entries(B.rollModes)) {
    const on = key === 'atExpiry' ? !!state.roll.atExpiry : state.roll[key] != null;
    lab.classList.toggle('on', on);
    q1('input[type=radio]', lab).checked = on;
    if (lab.n) lab.n.value = state.rollN[key];
  }
}
function syncPeriod() {
  B.period.forEach((c, i) => setOn(c, state.period === ['all', '6m', '3m'][i]));
  const p = periodDates();
  B.from.value = fmtDate(p.start);
  B.to.value = fmtDate(p.end);
  const range = `between ${fmtDate(surf.dates[0])} and ${fmtDate(surf.dates[surf.n - 1])}`;
  B.from.title = `First day of the backtest, ${range} (type a date like 3 Mar 2026)`;
  B.to.title = `Last day of the backtest, ${range}`;
}

// One row per leg, read left to right as a sentence: buys · call · 30 days · 102% of spot · size 1.
function legsTable() {
  const body = q1('tbody', B.table);
  body.replaceChildren();
  const options = state.legs.filter((L) => L.type !== 'index').length;
  const hasIndex = state.legs.some((L) => L.type === 'index');
  state.legs.forEach((L, i) => {
    const tr = el('tr');
    const td = () => tr.appendChild(el('td'));
    const edit = () => {
      state.preset = 'none';
      changed();
    };
    td().appendChild(select([{ value: '1', label: 'buys' }, { value: '-1', label: 'sells' }], String(L.side), 'Buy the leg or sell it', (v) => {
      L.side = +v;
      edit();
    }, 7.5));
    const types = [{ value: 'call', label: 'call' }, { value: 'put', label: 'put' }, { value: 'index', label: 'index' }]
      .filter((t) => t.value === L.type || (t.value === 'index' ? !hasIndex : L.type !== 'index' || options < 4));
    td().appendChild(select(types, L.type, 'A call, a put, or the index itself (for covered calls, collars, protective puts)', (v) => {
      if (v === 'index') state.legs[i] = { side: L.side, type: 'index', qty: L.qty === 'finance' ? 1 : L.qty };
      else if (L.type === 'index') state.legs[i] = { side: L.side, type: v, tenor: 30, strike: { pct: 100 }, qty: L.qty };
      else L.type = v;
      legsTable();
      edit();
    }, 7.5));
    if (L.type === 'index') {
      td().innerHTML = na('The index has no expiry: it is held until the position is struck again');
      td().innerHTML = na('The index has no strike');
    } else {
      // Tenor: days, with shortcuts.
      const cell = td();
      cell.className = 'tenor';
      const n = numberInput(L.tenor, 'Calendar days to expiry when the leg is opened, 7 to 730', (v) => {
        L.tenor = v;
        marks();
        edit();
      }, { width: 3, min: 7, max: 730 });
      const cuts = el('span', 'cuts');
      const marks = () => cuts.querySelectorAll('a').forEach((a) => a.classList.toggle('current', +a.dataset.d === L.tenor));
      for (const [label, d] of SHORTCUTS) {
        const a = el('a', null, label);
        a.href = '#';
        a.dataset.d = d;
        a.title = `${d} days`;
        a.addEventListener('click', (e) => {
          e.preventDefault();
          L.tenor = d;
          n.value = d;
          marks();
          edit();
        });
        cuts.appendChild(a);
      }
      cell.append(n, el('span', 'unit', 'days'), cuts);
      marks();
      // Strike: % of spot or delta.
      const sc = td();
      const kind = L.strike.delta != null ? 'delta' : 'pct';
      const v = numberInput(kind === 'delta' ? L.strike.delta : L.strike.pct, kind === 'delta' ? 'The call delta for a call, the absolute put delta for a put, 1 to 99; solved on each entry and rounded to the strike grid' : 'Strike in % of the spot on each entry day, rounded to the strike grid', (x) => {
        L.strike = kind === 'delta' ? { delta: x } : { pct: x };
        edit();
      }, kind === 'delta' ? { width: 3, min: 1, max: 99 } : { width: 4, min: 1, max: 1000, integer: false });
      sc.append(v, select([{ value: 'pct', label: '% of spot' }, { value: 'delta', label: 'delta' }], kind, 'Set the strike in % of spot, or by its delta', (k) => {
        L.strike = k === 'delta' ? { delta: 25 } : { pct: 100 };
        legsTable();
        edit();
      }, 11));
    }
    // Size: units per 100 of notional, or financed.
    const zc = td();
    const fin = L.qty === 'finance';
    zc.appendChild(select(L.type === 'index' ? [{ value: 'size', label: 'size' }] : [{ value: 'size', label: 'size' }, { value: 'finance', label: 'financed' }], fin ? 'finance' : 'size',
      'A size: 1 holds 100/S units, per 100 of notional. Financed: sized on each entry so that the premiums net to zero at mid', (k) => {
        L.qty = k === 'finance' ? 'finance' : 1;
        legsTable();
        edit();
      }, 10.5));
    if (!fin) zc.appendChild(numberInput(L.qty, 'Units per 100 of notional: 1 holds 100/S units of the option', (x) => {
      L.qty = x;
      edit();
    }, { width: 4, min: 0.01, max: 100, integer: false }));
    // Remove.
    const rc = td();
    rc.className = 'rm';
    if (state.legs.length > 1) {
      const x = el('button', 'remove', '×');
      x.type = 'button';
      x.title = 'Remove this leg';
      x.setAttribute('aria-label', 'Remove this leg');
      x.addEventListener('click', () => {
        state.legs.splice(i, 1);
        legsTable();
        edit();
      });
      rc.appendChild(x);
    }
    body.appendChild(tr);
  });
  const full = options >= 4 && hasIndex;
  B.add.disabled = full;
  B.add.classList.toggle('off', full);
  B.preset.firstChild.value = state.preset;
  const fresh = state.preset !== 'none' && PRESETS[state.preset] && sameLegs(state, PRESETS[state.preset]);
  const plain = state.preset === 'none' && state.legs.length === 1 && JSON.stringify(state.legs[0]) === JSON.stringify(PLAIN);
  B.presetNote.innerHTML = plain ? 'one plain leg: change it, or add legs with + leg' : !fresh ? '' : state.preset === 'idea' ? 'a 30-day call, paid for by selling a 182-day put'
    : `the legs of its <a href="../vanillas/${state.preset}.html">Vanillas page</a>, strikes in % of spot`;
}

// ---------------------------------------------------------------------------
// Charts and tables

const EQUITY = { position: { color: C.ink, width: 2 }, spx: { color: GREY, width: 2 } };
const PARTS = [
  { id: 'delta', label: 'delta', color: C.ink, width: 2, what: 'direction: delta times the move of the index' },
  { id: 'gamma', label: 'gamma', color: '#2F5BEA', width: 2, what: 'half gamma times the move squared' },
  { id: 'vega', label: 'vega', color: '#7490E8', width: 2, dash: '6 4', what: 'vega times the change of each leg\'s implied vol' },
  { id: 'theta', label: 'theta', color: '#0B1F66', width: 2, dash: '2 3', what: 'time: theta times the days passed, with the interest on cash' },
  { id: 'costs', label: 'costs', color: C.neg, width: 2, what: 'half the bid-ask spread, paid on every trade' },
  { id: 'residual', label: 'residual', color: GREY, width: 2, what: 'the rest: larger moves, the smile and the curve moving' },
];
const HEDGE = { plain: { color: C.ink, width: 2 }, hedged: { color: C.accent, width: 2 } };

// A legend of chips that toggle series: [{id, label, style}], shown (object), onToggle.
function legend(mount, items, shown, onToggle) {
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
  mount.appendChild(row);
  return row;
}
const xsOf = (dates) => dates.map(dayOf);
const snapper = (xs) => (v) => xs[Math.max(0, Math.min(xs.length - 1, d3.bisector((x) => x).center(xs, v)))];
// The y-range of the points inside the x-range (a zoom shows its own range).
const yRange = (series, [a, b]) => d3.extent(series.flatMap((s) => s.points.filter((p) => p[0] >= a && p[0] <= b).map((p) => p[1])));
const table = (cols, head, rows, cls = '') => el('div', 'table-wrap', `<table class="${cls}"><colgroup>${cols.map((w) => `<col style="width: ${w}%">`).join('')}</colgroup>` +
  `<thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`);

// 02 Performance: three numbers, the equity curve and its drawdown, the stats table.
const P = {};
function performanceMount(mount) {
  P.kpis = el('div', 'kpis');
  P.events = el('div', 'ctl-chips events');
  P.shown = { position: true, spx: true };
  mount.append(P.kpis, P.events);
  P.legend = legend(mount, [{ id: 'position', label: 'position', ...EQUITY.position, title: 'The position: 100 plus its cumulative P&L' }, { id: 'spx', label: 'SPX', ...EQUITY.spx, title: 'SPX rebased to 100' }], P.shown, () => drawPerformance());
  P.reset = chip('reset zoom', false, () => zoom(null));
  P.reset.title = 'Show the whole period again';
  P.reset.hidden = true;
  P.legend.appendChild(P.reset);
  const fig = el('figure', 'chart equity');
  mount.appendChild(fig);
  P.equity = new Plot(fig, { height: 360, highlight: false, onZoom: (z) => zoom(z), ariaLabel: 'Equity of the position and SPX' });
  P.drawdown = new Plot(fig, { height: 180, highlight: false, onZoom: (z) => zoom(z), ariaLabel: 'Drawdown of the position' });
  P.caption = el('p', 'muted small plot-caption');
  fig.appendChild(P.caption);
  P.table = el('div');
  mount.appendChild(P.table);
  P.zoom = null;
}
function zoom(z) {
  P.zoom = z;
  P.reset.hidden = !z;
  for (const c of P.events.children) setOn(c, !!z && c.dataset.from && Math.abs(dayOf(c.dataset.from) - z[0]) < 1e-9);
  drawPerformance();
}

function drawPerformance() {
  const bt = last;
  const res = bt.main;
  const st = bt.stats.main;
  const xs = xsOf(res.dates);
  const dom = P.zoom || [xs[0], xs.at(-1)];
  const series = [];
  if (P.shown.spx) series.push({ id: 'spx', label: 'SPX', ...EQUITY.spx, points: xs.map((x, k) => [x, res.bench[k]]) });
  if (P.shown.position) series.push({ id: 'position', label: 'position', ...EQUITY.position, points: xs.map((x, k) => [x, res.equity[k]]) });
  const big = moves(surf, res).slice(0, 5);
  const bigAt = new Map(big.map((m) => [xs[m.k], m]));
  const ticks = { ...dateTicks(dom) };
  const range = yRange(series, dom);
  P.equity.render({
    x: { domain: dom, label: '', ticks: ticks.ticks, format: ticks.format, snap: snapper(xs) },
    y: { domain: range[0] == null ? [99, 101] : range, label: 'equity (100 = start)' },
    base: 100,
    tip: {
      head: (v) => fmtDate(isoOf(v)), val: (v) => pctS(v - 100), order: ['position', 'spx'],
      extra: (v) => {
        const m = bigAt.get(v);
        return m ? `<div class="row"><span class="sw"></span><span class="lab">SPX move that day</span><span class="val">${pctS(m.move)}</span></div><div class="row"><span class="sw"></span><span class="lab">position that day</span><span class="val">${pctS(m.pnl, 2)}</span></div>` : '';
      },
    },
    series,
    ticks: P.shown.position ? big.map((m) => ({ id: m.date, x: xs[m.k], y: res.equity[m.k], cls: m.move > 0 ? 'up' : 'down' })) : [],
  });
  const dd = { id: 'dd', label: 'drawdown', color: C.neg, width: 1.5, points: xs.map((x, k) => [x, st.drawdown[k]]) };
  const ddRange = yRange([dd], dom);
  P.drawdown.render({
    x: { domain: dom, label: 'date', ticks: ticks.ticks, format: ticks.format, snap: snapper(xs) },
    y: { domain: [Math.min(ddRange[0] ?? 0, -0.1), 0], label: 'drawdown (%)' },
    tip: { head: (v) => fmtDate(isoOf(v)), val: (v) => pctS(v) },
    series: [dd],
    fill: 'dd',
  });
}

function renderPerformance() {
  const bt = last;
  const res = bt.main;
  const st = bt.stats.main;
  const spx = benchStats(res);
  const from = fmtDate(res.dates[0]), to = fmtDate(res.dates.at(-1));
  q1('[data-live="performance"]').innerHTML = `From ${from} to ${to}, the position ${st.total >= 0 ? 'made' : 'lost'} <span class="${signCls(st.total)}">${pct(Math.abs(st.total))}</span> of its notional ` +
    `(${pctS(st.perYear)} a year); SPX ${spx.total >= 0 ? 'rose' : 'fell'} ${pct(Math.abs(spx.total))} over the same days.`;
  const kpi = (v, label, title, cls = '') => `<div class="kpi" title="${title}"><span class="v ${cls}">${v}</span><span class="l">${label}</span></div>`;
  P.kpis.innerHTML = kpi(pctS(st.perYear), 'P&amp;L per year', 'Total P&L divided by the years of the period, in % of notional', signCls(st.perYear)) +
    kpi(pctS(st.maxDrawdown), 'max drawdown', 'The largest fall of the equity from a previous high') +
    kpi(num(st.ratio), 'P&amp;L / volatility', 'P&L per year divided by the annualised volatility of the daily P&L');
  // Events of the underlying inside the data built: chips that zoom to their window.
  const ev = events(surf, res, underlying().events);
  P.events.replaceChildren(...ev.map((e) => {
    const b = chip(e.name, false, () => zoom(P.zoom && Math.abs(P.zoom[0] - dayOf(e.from)) < 1e-9 ? null : [dayOf(e.from), dayOf(e.to)]));
    b.dataset.from = e.from;
    b.title = `Zoom to ${fmtDate(e.from)} to ${fmtDate(e.to)} (click again to reset)`;
    return b;
  }));
  P.events.hidden = !ev.length;
  P.zoom = null;
  P.reset.hidden = true;
  drawPerformance();
  P.caption.textContent = 'Per 100 of notional: the position is 100 plus its cumulative P&L, SPX is rebased to 100. Ticks mark the five largest SPX moves; hover one for that day. Drag across a chart to zoom, double-click to reset.';
  const ofMonths = (x) => (x.months ? `<span class="muted">${Math.round(x.positiveMonths * x.months)} of ${x.months}</span> ${pct(100 * x.positiveMonths, 0)}` : na('no month with 10 trading days in the period'));
  const months = ofMonths(st), spxMonths = ofMonths(spx);
  const worstMonth = (w) => (w ? `<span class="muted">${monthText(w.month)}</span> ${pctS(w.pnl)}` : na('no month with 10 trading days in the period'));
  P.table.replaceChildren(table([40, 30, 30], ['Measure', 'Position', '<span title="SPX rebased to 100: its changes in points of the 100 start, read like the position\'s P&amp;L per 100 of notional">SPX, rebased</span>'], [
    ['Total P&amp;L', pctS(st.total), pctS(spx.total)],
    ['P&amp;L per year', pctS(st.perYear), pctS(spx.perYear)],
    ['Volatility of daily P&amp;L, per year', pct(st.volYear), pct(spx.volYear)],
    ['P&amp;L / volatility', num(st.ratio), num(spx.ratio)],
    ['Max drawdown', pctS(st.maxDrawdown), pctS(spx.maxDrawdown)],
    ['Worst day', `<span class="muted">${fmtDate(st.worstDay.date)}</span> ${pctS(st.worstDay.pnl)}`, `<span class="muted">${fmtDate(spx.worstDay.date)}</span> ${pctS(spx.worstDay.pnl)}`],
    ['Worst month', worstMonth(st.worstMonth), worstMonth(spx.worstMonth)],
    ['Positive months', months, spxMonths],
    ['Costs paid per year', pct(st.costsPerYear), na('The index trades at no cost here')],
  ], 'stats r2 r3'));
}
// SPX as a run of its own: its daily change in points of the rebased index.
function benchStats(res) {
  const pnl = res.bench.map((v, k) => (k ? v - res.bench[k - 1] : 0));
  return stats(surf, { equity: res.bench, pnl, dates: res.dates, i0: res.i0, i1: res.i1, costs: 0, parts: {} });
}

// 03 P&L by Greek: the cumulative parts on one chart, their totals in a table.
const G = {};
function greeksMount(mount) {
  G.shown = Object.fromEntries(PARTS.map((p) => [p.id, true]));
  legend(mount, PARTS.map((p) => ({ ...p, title: `Show or hide the P&L from ${p.label}` })), G.shown, () => drawGreeks());
  const fig = el('figure', 'chart');
  mount.appendChild(fig);
  G.plot = new Plot(fig, { height: 340, highlight: true, ariaLabel: 'Cumulative P&L by Greek' });
  G.table = el('div');
  mount.appendChild(G.table);
}
function drawGreeks() {
  const res = last.main;
  const xs = xsOf(res.dates);
  const series = PARTS.filter((p) => G.shown[p.id]).map((p) => {
    let c = 0;
    return { ...p, points: xs.map((x, k) => [x, (c += res.parts[p.id][k])]) };
  });
  const dom = [xs[0], xs.at(-1)];
  const t = dateTicks(dom);
  const range = series.length ? yRange(series, dom) : [-1, 1];
  G.plot.render({
    x: { domain: dom, label: 'date', ticks: t.ticks, format: t.format, snap: snapper(xs) },
    y: { domain: range, label: 'cumulative P&L (%)' },
    tip: { head: (v) => `cumulative P&amp;L · ${fmtDate(isoOf(v))}`, val: (v) => pctS(v), order: PARTS.map((p) => p.id) },
    series: series.length ? series : [{ id: 'none', label: '', color: 'transparent', points: [[dom[0], 0], [dom[1], 0]], noTip: true }],
  });
}
function renderGreeks() {
  const st = last.stats.main;
  const parts = PARTS.map((p) => ({ ...p, v: st.parts[p.id] }));
  const main = parts.filter((p) => ['delta', 'gamma', 'vega', 'theta'].includes(p.id)).sort((a, b) => Math.abs(b.v) - Math.abs(a.v));
  const [a, b] = main;
  const did = (p) => `${p.label} ${p.v >= 0 ? 'made' : 'lost'} ${pct(Math.abs(p.v))}`;
  q1('[data-live="greeks"]').innerHTML = `The two largest parts: ${did(a)}, ${did(b)}.`;
  drawGreeks();
  G.table.replaceChildren(table([16, 16, 16, 52], ['Part', 'Total', 'Per year', 'What it is'], [
    ...parts.map((p) => [p.label, pctS(p.v), pctS(p.v / st.years), p.what]),
    ['<em>total</em>', pctS(st.total), pctS(st.perYear), 'the P&amp;L of the position: the parts add up to it exactly'],
  ], 'parts r2 r3'));
}

// 04 When it pays: by volatility regime, by direction, and the events in the data.
const R = {};
function regimesMount(mount) {
  R.regimes = el('div');
  R.direction = el('div');
  R.events = el('div');
  mount.append(R.regimes, el('p', null, 'And by the direction of SPX that day:'), R.direction, R.events);
}
function renderRegimes() {
  const res = last.main;
  const rg = regimes(surf, res);
  const rows = rg.rows;
  const best = rows.filter((r) => r.days).reduce((x, y) => (y.mean > x.mean ? y : x));
  const worst = rows.filter((r) => r.days).reduce((x, y) => (y.mean < x.mean ? y : x));
  const when = (r) => (r.name === 'middle' ? 'in the middle' : r.name);
  q1('[data-live="regimes"]').innerHTML = `It does best when volatility is ${when(best)} (${pctS(best.mean, 2)} a day on average) and worst when it is ${when(worst)} (${pctS(worst.mean, 2)}).`;
  const cut = rg.cuts.map((c) => pct(100 * c));
  const band = [`below ${cut[0]}`, `${cut[0]} to ${cut[1]}`, `above ${cut[1]}`];
  R.regimes.replaceChildren(table([12, 20, 9, 20, 23, 16], ['Volatility', '30-day ATM vol', 'Days', 'Average daily P&amp;L', 'Volatility of daily P&amp;L', 'Positive days'],
    rows.map((r, i) => [r.name, band[i], String(r.days), pctS(r.mean, 2, 'no day in this regime'), pct(r.vol, 2, 'fewer than two days in this regime'), pct(100 * r.positive, 0, 'no day in this regime')]), 'regime r3 r4 r5 r6'));
  const mv = moves(surf, res);
  const group = (list) => ({ days: list.length, spx: list.length ? d3.mean(list, (m) => m.move) : NaN, pnl: list.length ? d3.mean(list, (m) => m.pnl) : NaN });
  const up = group(mv.filter((m) => m.move > 0)), down = group(mv.filter((m) => m.move < 0));
  const top = mv.slice(0, 10);
  R.direction.replaceChildren(
    table([34, 14, 26, 26], ['Days', 'Count', 'Average SPX move', 'Average P&amp;L of the position'], [
      ['SPX up', String(up.days), pctS(up.spx, 2), pctS(up.pnl, 2)],
      ['SPX down', String(down.days), pctS(down.spx, 2), pctS(down.pnl, 2)],
    ], 'direction r2 r3 r4'),
    el('p', null, `The ${top.length} largest SPX moves of the period, one by one (average P&amp;L of the position on them: ${pctS(d3.mean(top, (m) => m.pnl), 2)}):`),
    table([48, 26, 26], ['Day', 'SPX move', 'P&amp;L of the position'],
      top.map((m) => [fmtDate(m.date), pctS(m.move, 2), pctS(m.pnl, 2)]), 'direction r2 r3'),
  );
  const ev = events(surf, res, underlying().events);
  R.events.replaceChildren(...(ev.length ? [el('p', null, 'Over the market events inside the data:'), table([34, 22, 22, 22], ['Event', 'Window', 'Position', 'SPX'],
    ev.map((e) => [e.name, `${fmtDate(e.from)} to ${fmtDate(e.to)}`, pctS(e.pnl), pctS(e.spx)]), 'events r3 r4')] : []));
}

// 05 Delta hedging: the same position with and without the daily hedge.
const H = {};
function hedgingMount(mount) {
  H.shown = { plain: true, hedged: true };
  legend(mount, [{ id: 'plain', label: 'not hedged', ...HEDGE.plain, title: 'The position as built, keeping its delta' }, { id: 'hedged', label: 'hedged daily', ...HEDGE.hedged, title: 'The same position, delta hedged with the index every day' }], H.shown, () => drawHedging());
  const fig = el('figure', 'chart');
  mount.appendChild(fig);
  H.plot = new Plot(fig, { height: 320, highlight: false, ariaLabel: 'Equity with and without the delta hedge' });
  H.table = el('div');
  mount.appendChild(H.table);
}
function drawHedging() {
  const xs = xsOf(last.plain.dates);
  const series = [];
  if (H.shown.plain) series.push({ id: 'plain', label: 'not hedged', ...HEDGE.plain, points: xs.map((x, k) => [x, last.plain.equity[k]]) });
  if (H.shown.hedged) series.push({ id: 'hedged', label: 'hedged daily', ...HEDGE.hedged, points: xs.map((x, k) => [x, last.hedged.equity[k]]) });
  const dom = [xs[0], xs.at(-1)];
  const t = dateTicks(dom);
  const range = series.length ? yRange(series, dom) : [99, 101];
  H.plot.render({
    x: { domain: dom, label: 'date', ticks: t.ticks, format: t.format, snap: snapper(xs) },
    y: { domain: range, label: 'equity (100 = start)' },
    base: 100,
    tip: { head: (v) => fmtDate(isoOf(v)), val: (v) => pctS(v - 100), order: ['plain', 'hedged'] },
    series: series.length ? series : [{ id: 'none', label: '', color: 'transparent', points: [[dom[0], 100], [dom[1], 100]], noTip: true }],
  });
}
function renderHedging() {
  const a = last.stats.plain, b = last.stats.hedged;
  drawHedging();
  const r = (label, f) => [label, f(a), f(b)];
  H.table.replaceChildren(table([40, 30, 30], ['Measure', 'Not hedged', 'Hedged daily'], [
    r('P&amp;L per year', (s) => pctS(s.perYear)),
    r('Volatility of daily P&amp;L, per year', (s) => pct(s.volYear)),
    r('P&amp;L / volatility', (s) => num(s.ratio)),
    r('Max drawdown', (s) => pctS(s.maxDrawdown)),
    r('Worst day', (s) => `<span class="muted">${fmtDate(s.worstDay.date)}</span> ${pctS(s.worstDay.pnl)}`),
    ...['delta', 'gamma', 'vega', 'theta'].map((k) => r(`From ${k}`, (s) => pctS(s.parts[k]))),
  ], 'stats r2 r3'));
}

// 06 Data and method, from the meta and the validation files.
function renderMethod(meta, val) {
  const core = val.core;
  const hs = Array.from({ length: surf.n }, (_, i) => halfSpread(surf, i, 30 / 365, 1)).filter(Number.isFinite).sort((a, b) => a - b);
  q1('[data-live="method"]').innerHTML = `Yes, within its limits: near the money (strikes from 80% to 120% of the forward, 7 days to 1 year), the surface reprices the real quotes within ${num(core.vol_err)} vol points (median). ` +
    `The bid-ask is tighter still (about ${num(200 * hs[hs.length >> 1])} vol points wide at one month), so ${pct(100 * core.inside, 0)} of the repriced mids fall inside it.`;
  const roots = meta.roots.join(' and ');
  q1('[data-live="source"]').innerHTML = `Databento OPRA (${meta.dataset}, the best bid and offer across exchanges, one record a minute), ${roots} options, from ${fmtDate(meta.range[0])} to ${fmtDate(meta.range[1])}, ${plural(meta.dates.length, 'trading day')}. ` +
    `One snapshot a day at ${meta.snapshot}: each option's last quote at that time. ${meta.quotes.total.toLocaleString('en-US')} out-of-the-money quotes were used, ${meta.quotes.median.toLocaleString('en-US')} on a median day.`;
  q1('[data-live="grid"]').textContent = `${meta.tenors.length} tenors from ${meta.tenors[0]} to ${meta.tenors.at(-1)} days, ${meta.moneyness.length} strikes from ${pct(100 * meta.moneyness[0], 0)} to ${pct(100 * meta.moneyness.at(-1), 0)} of the forward, every day; the forward and discount curves on the same tenors`;
  q1('[data-live="validation-days"]').textContent = String(val.days.length);
  q1('[data-live="data-from"]').textContent = fmtDate(meta.range[0]);
  const mount = q1('[data-mount="validation"]');
  const METRICS = [
    ['vol_err', 'error in vol points', 'Median |surface vol - quote implied vol|, in vol points, out-of-the-money quotes', (c) => num(c.vol_err, 2, 'no out-of-the-money quote in this bucket')],
    ['px_err', 'error in % of mid', 'Median |model price - mid| / mid, in %', (c) => pct(c.px_err, 1, 'no quote in this bucket')],
    ['inside', 'inside the bid-ask', 'Share of repriced mids between the bid and the ask', (c) => pct(c.inside == null ? NaN : 100 * c.inside, 0, 'no quote in this bucket')],
  ];
  let metric = 0;
  const chips = el('div', 'ctl-chips');
  const box = el('div');
  const draw = () => {
    [...chips.children].forEach((c, i) => setOn(c, i === metric));
    const f = METRICS[metric][3];
    const rows = val.tenor_buckets.map((t) => [t, ...val.moneyness_buckets.map((m) => {
      const c = val.cells.find((x) => x.tenor === t && x.moneyness === m);
      return c && c.quotes ? f(c) : na('no quote in this bucket');
    })]);
    box.replaceChildren(table([20, 16, 16, 16, 16, 16], ['Tenor', ...val.moneyness_buckets.map((m) => `K/F ${m}`)], rows, 'validation r2 r3 r4 r5 r6'));
  };
  METRICS.forEach(([, label, title], i) => {
    const b = chip(label, i === metric, () => {
      metric = i;
      draw();
    });
    b.title = title;
    chips.appendChild(b);
  });
  mount.append(chips, box);
  draw();
  const toggle = q1('.method-toggle');
  const body = q1('#method-body');
  toggle.addEventListener('click', () => {
    body.hidden = !body.hidden;
    toggle.setAttribute('aria-expanded', !body.hidden);
    toggle.textContent = `Data and method ${body.hidden ? '↓' : '↑'}`;
  });
}

// ---------------------------------------------------------------------------
// Run

let timer = null;
function changed() {
  clearTimeout(timer);
  timer = setTimeout(runNow, 150);
}
function runNow() {
  syncPeriod();
  const bt = backtest(surf, strategy(), { step: underlying().strikeStep });
  writeURL();
  if (bt.error) {
    B.error.textContent = bt.error;
    return;
  }
  B.error.textContent = '';
  B.time.textContent = bt.ms > 300 ? `computed in ${Math.round(bt.ms)} ms` : '';
  last = bt;
  renderPerformance();
  renderGreeks();
  renderRegimes();
  renderHedging();
}

async function load() {
  const u = underlying();
  const loading = q1('[data-loading]');
  loading.textContent = `Loading the ${u.label} surface…`;
  loading.hidden = false;
  try {
    const [s, val] = await Promise.all([loadSurface(GEN, u.key), fetch(`${GEN}${u.key}-validation.json`).then((r) => r.json())]);
    surf = s;
    if (!B.table) {
      builder(q1('[data-mount="builder"]'));
      performanceMount(q1('[data-mount="performance"]'));
      greeksMount(q1('[data-mount="greeks"]'));
      regimesMount(q1('[data-mount="regimes"]'));
      hedgingMount(q1('[data-mount="hedging"]'));
      renderMethod(surf.meta, val);
      renderMath(q1('main.trade'));
    }
    loading.hidden = true;
    for (const s of document.querySelectorAll('main.trade > section')) s.hidden = false;
    syncPeriod();
    runNow();
    if (!last) {
      // The link asked for a position the data cannot run: say why, start from the default.
      const why = B.error.textContent;
      Object.assign(state, { preset: 'idea', ...clone(IDEA) });
      syncRoll();
      legsTable();
      runNow();
      B.error.textContent = `The position in the link could not run (${why.replace(/\.$/, '')}), so the page starts from Your idea.`;
    }
  } catch (e) {
    loading.textContent = `The ${u.label} surface could not be loaded (${e.message}).`;
    loading.classList.add('builder-error');
  }
}

injectHeader();
readURL();
toc(q1('.toc'), [
  { id: 'build', n: '01', label: 'Build' }, { id: 'performance', n: '02', label: 'Performance' }, { id: 'greeks', n: '03', label: 'P&L by Greek' },
  { id: 'regimes', n: '04', label: 'When it pays' }, { id: 'hedging', n: '05', label: 'Delta hedging' }, { id: 'method', n: '06', label: 'Data and method' },
]);
load();
