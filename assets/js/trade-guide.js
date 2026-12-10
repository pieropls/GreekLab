// The guided Trade page (trade/index.html): six decisions, one at a time (the underlying,
// the period, what the position should do and its structure, the expiry, the strike, how it
// is run), each choice showing its effect on the chosen underlying and period, then the
// result. The runs happen in a Web Worker (backtest-worker.js) with a cache, so the many
// small runs never freeze the page. The structures are templates (trade-strategies.js);
// the batch-09 page is the advanced builder (builder.html), one click away with the
// strategy.

import { injectHeader, fmt } from './ui.js';
import { Plot, C, el, chip, setOn } from './charts.js';
import { UNDERLYINGS } from './trade-underlyings.js';
import { loadSurface, withCash, fmtDate, dayNumber, isoOf, atmVol, forward, vol, option, strikeOf, calendar, listedExpiry, rollDates, DAYS_PER_YEAR, events as eventsOf, moves, impliedRealised, halfSpread, PARTS as PART_IDS } from './backtest.js';
import { normCdf } from './bs.js';
import { GOALS, TEMPLATES, GUIDE_EXPIRIES, GUIDE_SCHEDULES, GUIDE_SIZES, templateOf, guideStrategy, guideOf, encode, rulebook, strikeWords } from './trade-strategies.js';
import { GEN, GREY, MONTHS, q1, na, pctS, pct, num, signCls, shortDate, plural, pts, level, parseDate, dateTicks, xsOf, snapper, yRange, logTicks, table, legend, foldBox, loadSearch, monthlyMetrics, monthsIn, METRICS, timelineText, drawTimeline } from './trade-ui.js';

const d3 = window.d3;
const LIVE = UNDERLYINGS.filter((u) => u.live);
const STEPS = ['Choose the underlying', 'Choose the period', 'What do you want the position to do?', 'Choose the expiry', 'Choose the strike', 'Choose how you run it'];
const STAR_NOTE = '★ is picked with hindsight on the period you chose. It tells you what worked, not what will work.';

// ---------------------------------------------------------------------------
// State: every choice, in the URL. A URL with choices opens on the result.

const DEFAULT = { u: LIVE[0].key, p: 'all', from: null, to: null, ...TEMPLATES[0].defaults };
const state = { ...DEFAULT, step: 1, results: false };
const PERIODS = [
  { id: 'all', label: 'Everything', line: 'Every day of the data.' },
  { id: 'calm', label: 'Calm bull market', line: '2013 to 2019: steady gains, low volatility.', from: '2013-01-01', to: '2019-12-31' },
  { id: 'covid', label: 'Covid crash and rebound', line: '2020: the fastest crash on record, then a rally.', from: '2020-01-01', to: '2020-12-31' },
  { id: 'bear', label: 'Bear market, rates up', line: '2022: a slow fall while rates rose from zero.', from: '2022-01-01', to: '2022-12-31' },
  { id: '3y', label: 'Last 3 years', line: 'The three years to the last day of the data.', years: 3 },
  { id: '1y', label: 'Last year', line: 'The year to the last day of the data.', years: 1 },
  { id: 'custom', label: 'Custom', line: 'Any two dates.' },
];

function readURL() {
  const q = new URLSearchParams(location.search);
  if (LIVE.some((u) => u.key === q.get('u'))) state.u = q.get('u');
  if (PERIODS.some((p) => p.id === q.get('p'))) state.p = q.get('p');
  if (q.get('from') || q.get('to')) Object.assign(state, { p: 'custom', from: q.get('from'), to: q.get('to') });
  const T = templateOf(q.get('t'));
  if (T) {
    Object.assign(state, T.defaults);
    if (T.expiries.includes(q.get('e'))) state.e = q.get('e');
    if (T.choices.includes(q.get('k'))) state.k = q.get('k');
    if (GUIDE_SCHEDULES[q.get('r')]) state.r = q.get('r');
    if (GUIDE_SIZES.includes(+q.get('x'))) state.x = +q.get('x');
    if (q.get('h') != null) state.h = q.get('h') === '1';
  }
  // A link with choices opens on the result.
  state.results = !!T || q.has('u') || q.has('p') || q.has('from');
}
function writeURL() {
  const q = new URLSearchParams();
  if (state.results || state.step > 1) {
    q.set('u', state.u);
    if (state.p === 'custom') {
      q.set('from', period().start);
      q.set('to', period().end);
    } else q.set('p', state.p);
  }
  if (state.results || state.step > 3) for (const k of ['t', 'e', 'k', 'r']) q.set(k, state[k]);
  if (state.results || state.step > 5) {
    q.set('x', String(state.x));
    q.set('h', state.h ? '1' : '0');
  }
  const s = q.toString();
  history.replaceState(null, '', s ? `${location.pathname}?${s}` : location.pathname);
  // The builder link carries the strategy.
  for (const a of document.querySelectorAll('[data-link="builder"]')) a.href = builderURL();
}
function builderURL() {
  const e = encode(guideStrategy(state));
  const q = new URLSearchParams({ legs: e.legs, r: e.sched });
  if (e.n !== '100') q.set('n', e.n);
  if (e.h === '1') q.set('h', '1');
  if (state.u !== LIVE[0].key) q.set('u', state.u);
  const map = { calm: '2013-19', covid: '2020', bear: '2022', '3y': '3y', '1y': '1y' };
  if (state.p === 'custom') {
    q.set('from', period().start);
    q.set('to', period().end);
  } else if (map[state.p]) q.set('p', map[state.p]);
  return `builder.html?${q.toString()}`;
}

// ---------------------------------------------------------------------------
// Data: the selected surface on this thread (cards, payoffs, probabilities); every run in
// the worker.

const data = { surf: {}, search: {}, tbill: null, info: {} };
let surf = null;
const U = () => UNDERLYINGS.find((u) => u.key === state.u);

function rangeOf(p, s = surf) {
  const first = s.dates[0], last = s.dates[s.n - 1];
  let a = first, b = last;
  if (p.id === 'custom') [a, b] = [state.from || first, state.to || last];
  else if (p.from) [a, b] = [p.from, p.to];
  if (p.years) {
    const d = new Date(`${last}T00:00:00Z`);
    d.setUTCFullYear(d.getUTCFullYear() - p.years);
    d.setUTCDate(d.getUTCDate() + 1);
    a = d.toISOString().slice(0, 10);
  }
  a = a < first ? first : a;
  b = b > last ? last : b;
  return { start: a, end: b, ok: s.dates.filter((x) => x >= a && x <= b).length >= 20 };
}
const period = () => rangeOf(PERIODS.find((p) => p.id === state.p));
const periodLabel = () => {
  const p = period();
  return `${shortDate(p.start)} – ${shortDate(p.end)}`;
};

const worker = new Worker(new URL('./backtest-worker.js', import.meta.url), { type: 'module' });
const pending = new Map();
const memo = new Map();
let seq = 0;
worker.onmessage = ({ data: m }) => {
  const p = pending.get(m.id);
  pending.delete(m.id);
  if (m.error) p.reject(new Error(m.error));
  else p.resolve(m.result);
};
// One request to the engine thread; summaries and infos are remembered here too.
function ask(op, key, strategy = null, opts = {}) {
  const k = JSON.stringify([op, key, strategy, opts]);
  if (memo.has(k)) return memo.get(k);
  const pr = new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, op, key, strategy, opts });
  });
  if (op !== 'full') memo.set(k, pr);
  return pr;
}
// The strategy of a guide state on the selected underlying and period.
const runOf = (g = state) => ({ ...guideStrategy(g), underlying: state.u, ...period() });
const summaryOf = (g) => ask('summary', state.u, runOf(g), { step: U().strikeStep });

// ---------------------------------------------------------------------------
// Words of a guide state

const strikeLabel = (T, k) => (T.kind === 'pct' ? `${k}%` : T.kind === 'delta' ? `Δ${k}` : T.kind === 'pair' ? `${k.replace('/', '/')}%` : 'at the money');
const expiryLabel = (g = state) => (g.r === 'fridays' ? 'next roll' : GUIDE_EXPIRIES[g.e].label);
const SHORT = { expiry: 'Hold to expiry', month: 'Re-strike monthly', ladder: 'Daily ladder', fridays: '2nd and last Friday' };
const runLabel = (g = state) => `${SHORT[g.r]} · ${g.x}× · ${g.h ? 'hedged daily' : 'no hedge'}`;
const goalOf = (T) => GOALS.find((g) => g.id === T.goal);

// ---------------------------------------------------------------------------
// The summary strip: every choice as a chip that reopens its step, and See the result.

const STRIP = {};
function stripMount(mount) {
  const row = el('div', 'g-chips');
  STRIP.chips = STEPS.map((title, i) => {
    const b = el('button', 'g-chip');
    b.type = 'button';
    b.title = `Step ${i + 1}: ${title}`;
    b.addEventListener('click', () => openStep(i + 1));
    row.appendChild(b);
    return b;
  });
  STRIP.go = el('button', 'chip go g-go', 'See the result');
  STRIP.go.type = 'button';
  STRIP.go.title = 'Run the strategy chosen so far (the steps not visited keep their defaults)';
  STRIP.go.addEventListener('click', () => showResults(true));
  mount.append(row, STRIP.go);
}
function syncStrip() {
  const T = templateOf(state.t);
  const texts = [U().label, periodLabel(), `${goalOf(T).name} › ${T.name}`, expiryLabel(), strikeLabel(T, state.k), runLabel()];
  STRIP.chips.forEach((b, i) => {
    b.innerHTML = `<span class="n">${i + 1}</span>${texts[i]}`;
    b.classList.toggle('on', !q1('[data-mount="step"]').hidden && state.step === i + 1);
  });
  STRIP.go.hidden = state.results;
}

// ---------------------------------------------------------------------------
// The step frame: Step n of 6, the explanation, the choices, Back and Next.

const STEP = {};
function stepMount(mount) {
  STEP.count = el('p', 'g-count');
  STEP.title = el('h2');
  STEP.explain = el('div', 'g-explain');
  STEP.body = el('div', 'g-body');
  STEP.star = el('p', 'g-star-note', STAR_NOTE);
  STEP.nav = el('div', 'g-nav');
  STEP.back = el('button', 'chip', '← Back');
  STEP.back.type = 'button';
  STEP.back.addEventListener('click', () => go(-1));
  STEP.next = el('button', 'chip go');
  STEP.next.type = 'button';
  STEP.next.addEventListener('click', () => go(1));
  STEP.close = el('button', 'chip', 'Close the steps ↓');
  STEP.close.type = 'button';
  STEP.close.title = 'Back to the result';
  STEP.close.addEventListener('click', () => {
    q1('[data-mount="step"]').hidden = true;
    syncStrip();
    q1('#results').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  STEP.nav.append(STEP.back, STEP.close, STEP.next);
  mount.append(STEP.count, STEP.title, STEP.explain, STEP.body, STEP.star, STEP.nav);
  addEventListener('keydown', (e) => {
    if (mount.hidden || e.altKey || e.metaKey || e.ctrlKey) return;
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName)) return;
    if (e.key === 'ArrowRight' && state.step < 6) go(1);
    else if (e.key === 'ArrowLeft' && state.step > 1) go(-1);
  });
}
function go(d) {
  if (d > 0 && state.step === 6) return showResults(true);
  openStep(Math.min(6, Math.max(1, state.step + d)), false);
}
function openStep(n, scroll = true) {
  state.step = n;
  const mount = q1('[data-mount="step"]');
  mount.hidden = false;
  renderStep();
  syncStrip();
  writeURL();
  if (scroll) q1('[data-mount="strip"]').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
let stepJob = 0;
function renderStep() {
  const n = state.step;
  const job = ++stepJob;
  STEP.count.textContent = `Step ${n} of 6`;
  STEP.title.textContent = STEPS[n - 1];
  STEP.back.hidden = n === 1;
  STEP.next.textContent = n === 6 ? 'See the result →' : `Next: ${STEPS[n].replace(/^What do you want the position to do\?$/, 'what the position should do')} →`;
  STEP.close.hidden = !state.results;
  STEP.star.hidden = n < 3;
  STEP.body.replaceChildren();
  STEP.explain.replaceChildren();
  RENDER[n](job);
}
const live = (job) => job === stepJob;
const RENDER = {};

// ---------------------------------------------------------------------------
// Choices: cards or chips, each with its Sharpe bar (a skeleton while its run computes);
// the best by Sharpe ratio gets a star once every bar of the group is in.

function barEl() {
  const b = el('div', 'g-bar loading');
  b.innerHTML = '<div class="track"><div class="fill"></div><div class="zero"></div></div><span class="v">Sharpe</span><span class="sub">computing</span>';
  return b;
}
const subText = (m, kind) => (kind === 'size'
  ? `${pctS(100 * m.annual)} a year · volatility ${pct(100 * m.vol)} · max drawdown ${pctS(100 * m.maxDrawdown)}`
  : `${pctS(100 * m.annual)} a year · max drawdown ${pctS(100 * m.maxDrawdown)}`);
// Paints the finished bars of a group on one scale (zero where the Sharpe ratio is zero).
function paintBars(items, kind) {
  const done = items.filter((it) => it.m);
  const ok = done.filter((it) => Number.isFinite(it.m.sharpe));
  const pos = Math.max(0, ...ok.map((it) => it.m.sharpe)), neg = Math.max(0, ...ok.map((it) => -it.m.sharpe));
  const span = pos + neg || 1;
  const z = neg / span;
  for (const it of done) {
    const b = it.bar;
    b.classList.remove('loading');
    const m = it.m;
    if (m.error || !Number.isFinite(m.sharpe)) {
      b.classList.add('na');
      b.querySelector('.fill').style.width = '0';
      b.querySelector('.v').innerHTML = `Sharpe ${na(m.error || 'not defined for this run')}`;
      b.querySelector('.sub').textContent = m.error ? 'cannot run on this period' : '';
      continue;
    }
    const f = b.querySelector('.fill');
    const w = Math.abs(m.sharpe) / span;
    f.classList.toggle('neg', m.sharpe < 0);
    f.style.left = `${100 * (m.sharpe < 0 ? z - w : z)}%`;
    f.style.width = `${100 * w}%`;
    b.querySelector('.zero').style.left = `${100 * z}%`;
    b.querySelector('.v').textContent = `Sharpe ${fmt(m.sharpe, 2)}`;
    b.querySelector('.sub').textContent = subText(m, kind) + (m.refused ? ` · ${plural(m.refused, 'entry', 'entries')} refused` : '');
    b.title = m.refused ? `${plural(m.refused, 'entry', 'entries')} of ${(m.entries + m.refused).toLocaleString('en-US')} could not be made (a strike outside the data that day); the strategy stayed in cash until the next entry.` : '';
  }
}
// Runs every choice of a group (holding the other choices fixed), paints the bars as they
// come, then stars the best. items: [{g, bar, card}].
async function evaluate(job, items, kind = 'plain', star = true) {
  await Promise.all(items.map(async (it) => {
    try {
      it.m = await summaryOf(it.g);
    } catch (e) {
      it.m = { error: e.message };
    }
    if (live(job)) paintBars(items, kind);
  }));
  if (!live(job) || !star) return;
  const ok = items.filter((it) => it.m && Number.isFinite(it.m.sharpe));
  if (ok.length < 2) return;
  const best = ok.reduce((a, b) => (b.m.sharpe > a.m.sharpe ? b : a));
  best.bar.before(el('span', 'star', '★ best on this period'));
}
function card({ name, text = '', facts = '', spark = '', on = false, onClick, title = '', bar = true, disabled = false }) {
  const b = el('button', `g-card${on ? ' on' : ''}`);
  b.type = 'button';
  b.disabled = disabled;
  if (title) b.title = title;
  b.innerHTML = `<span class="name">${name}</span>${text ? `<span class="text">${text}</span>` : ''}${spark}${facts ? `<span class="facts">${facts}</span>` : ''}<span class="grow"></span>`;
  const barNode = bar ? barEl() : null;
  if (barNode) b.appendChild(barNode);
  if (onClick) b.addEventListener('click', onClick);
  return { el: b, bar: barNode };
}
const para = (t) => el('p', null, t);
// A choice was made: the strip, the URL, the step (cached bars come back at once), the result.
function choose(patch, rerender = true) {
  Object.assign(state, patch);
  syncStrip();
  writeURL();
  if (rerender) renderStep();
  if (state.results) renderResults();
}

// Sparklines: a series on a log scale (with a highlighted window), a payoff.
function sparkSeries(values, { win = null, bench = null } = {}) {
  const w = 200, h = 40, n = values.length;
  const all = bench ? [...values, ...bench] : values;
  const lo = Math.min(...all), hi = Math.max(...all);
  const x = (j) => (w * j) / Math.max(1, n - 1);
  const y = d3.scaleLog().domain([lo, hi === lo ? lo * 1.01 : hi]).range([h - 2, 2]);
  const path = (a) => a.map((v, j) => `${j ? 'L' : 'M'}${x(j).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const rect = win ? `<rect class="win" x="${x(win[0])}" y="0" width="${Math.max(1, x(win[1]) - x(win[0]))}" height="${h}"/>` : '';
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">${rect}${bench ? `<path class="bench" d="${path(bench)}"/>` : ''}<path d="${path(values)}"/></svg>`;
}
function sparkPayoff(pts2) {
  const w = 200, h = 40;
  const ys = pts2.map((p) => p[1]);
  const lo = Math.min(...ys, 0), hi = Math.max(...ys, 0);
  const x = d3.scaleLinear().domain([pts2[0][0], pts2.at(-1)[0]]).range([0, w]);
  const y = d3.scaleLinear().domain([lo, hi === lo ? lo + 1 : hi]).range([h - 3, 3]);
  const d = pts2.map((p, j) => `${j ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join('');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><line x1="0" x2="${w}" y1="${y(0)}" y2="${y(0)}"/><path d="${d}"/></svg>`;
}

// The structure of a guide state priced on day i of the surface (the last day of the period
// by default): its legs with their strikes and premiums, and its P&L at expiry per 100 of
// notional against the index at expiry in % of the entry level.
function priced(g, i = surf.dates.indexOf(period().end)) {
  const T = templateOf(g.t);
  const st = guideStrategy({ ...g, r: g.r === 'fridays' ? 'expiry' : g.r });
  const isT = calendar(surf);
  const day = surf.day[i], S = surf.S[i];
  const legs = [];
  for (const L of st.legs) {
    if (L.type === 'index') {
      legs.push({ index: true, units: L.side * L.qty });
      continue;
    }
    const exp = g.r === 'fridays' ? rollDates(isT, day + 1, day + 45, { fridays: [2, 'last'] })[0]
      : L.expiry.days != null ? day + L.expiry.days : listedExpiry(isT, day, L.expiry.listed, L.expiry.minDays ?? 0);
    const tau = (exp - day) / DAYS_PER_YEAR;
    const k = strikeOf(surf, i, L, tau, U().strikeStep);
    if (k.error) return { error: k.error };
    const o = option(surf, i, L.type, k.K, tau);
    legs.push({ L, type: L.type, side: L.side, qty: L.qty, K: k.K, tau, exp, o });
  }
  const opts = legs.filter((l) => !l.index);
  const fixed = opts.filter((l) => l.qty !== 'pays').reduce((v, l) => v + l.side * l.qty * l.o.value, 0);
  const pay = opts.filter((l) => l.qty === 'pays').reduce((v, l) => v + l.side * l.o.value, 0);
  const x = opts.some((l) => l.qty === 'pays') ? -fixed / pay : 1;
  for (const l of opts) l.units = l.side * (l.qty === 'pays' ? x : l.qty);
  const premium = opts.reduce((v, l) => v + l.units * l.o.value, 0);
  const pnl = (m) => {
    const ST = (m / 100) * S;
    let v = -premium;
    for (const l of legs) v += l.index ? l.units * (ST - S) : l.units * Math.max(l.type === 'call' ? ST - l.K : l.K - ST, 0);
    return (100 * v) / S;
  };
  return { T, legs, opts, S, day, i, pnl, premium };
}

// ---------------------------------------------------------------------------
// Step 1: the underlying

RENDER[1] = (job) => {
  STEP.explain.append(para('The underlying is the index your options are written on. All three have European, cash-settled options: no early exercise, no shares delivered.'));
  const LINES = {
    spx: 'S&P 500: the 500 largest US companies. The deepest option market in the world, the one desks use for index strategies.',
    ndx: 'Nasdaq-100: the 100 largest non-financial companies on the Nasdaq, heavy in technology. More volatile than the S&P 500.',
    rut: 'Russell 2000: 2,000 smaller US companies. The most volatile of the three, with a thinner option market.',
  };
  const grid = el('div', 'g-cards c3');
  STEP.body.appendChild(grid);
  for (const u of LIVE) {
    const c = card({
      name: u.label, text: LINES[u.key], on: state.u === u.key, bar: false, facts: '<span class="g-busy">computing…</span>',
      onClick: async () => {
        if (state.u === u.key) return;
        state.u = u.key;
        await loadUnderlying();
        choose({});
      },
    });
    grid.appendChild(c.el);
    ask('info', u.key).then((inf) => {
      if (!live(job)) return;
      c.el.querySelector('.facts').innerHTML = `Data: <b>${shortDate(inf.first)} to ${shortDate(inf.last)}</b>, ${plural(inf.days, 'trading day')}.<br>Average 30-day implied volatility: <b>${pct(100 * inf.iv)}</b>.`;
      c.el.querySelector('.name').insertAdjacentHTML('afterend', sparkSeries(inf.tr));
      c.el.querySelector('.facts').insertAdjacentHTML('beforeend', `<br>The line: the ${u.name} with dividends reinvested, month by month.`);
    });
  }
};

// ---------------------------------------------------------------------------
// Step 2: the period

// The index with dividends and the 30-day implied vol of every day, per underlying.
function marketOf(s) {
  if (s.market) return s.market;
  const tr = new Float64Array(s.n), iv = new Float64Array(s.n);
  tr[0] = 100;
  for (let i = 0; i < s.n; i++) {
    if (i) tr[i] = tr[i - 1] * (s.S[i] / s.S[i - 1]) * Math.exp(s.q[i - 1] * (s.day[i] - s.day[i - 1]) / DAYS_PER_YEAR);
    iv[i] = atmVol(s, i);
  }
  return (s.market = { tr, iv });
}
RENDER[2] = () => {
  STEP.explain.append(para('Results depend on the market you test in. Strategies that sell protection shine in calm years and suffer in crashes; strategies that buy it do the opposite. Try more than one period.'));
  const grid = el('div', 'g-cards c4');
  STEP.body.appendChild(grid);
  const mk = marketOf(surf);
  const step = Math.max(1, Math.floor(surf.n / 160));
  const idx = d3.range(0, surf.n, step);
  const u = U();
  for (const p of PERIODS) {
    const r = rangeOf(p);
    const i0 = surf.dates.findIndex((d) => d >= r.start), i1 = surf.dates.findLastIndex((d) => d <= r.end);
    const years = (dayNumber(r.end) - dayNumber(r.start)) / 365.25;
    const ret = mk.tr[i1] / mk.tr[i0];
    let sv = 0, nv = 0;
    for (let i = i0; i <= i1; i++) if (Number.isFinite(mk.iv[i])) { sv += mk.iv[i]; nv++; }
    const win = [idx.findIndex((k) => k >= i0), idx.findLastIndex((k) => k <= i1)];
    const facts = r.ok ? `${fmtDate(r.start)} to ${fmtDate(r.end)}<br>${u.label} with dividends: <b>${pctS(100 * (ret ** (1 / years) - 1))}</b> a year (${pctS(100 * (ret - 1), 0)} in all)<br>Average 30-day implied volatility: <b>${pct(100 * sv / nv)}</b>` : `Outside the ${u.label} data`;
    const c = card({
      name: p.label, facts, on: state.p === p.id, bar: false, disabled: !r.ok,
      spark: sparkSeries(idx.map((k) => mk.tr[k]), { win }),
      title: r.ok ? '' : `The ${u.label} data runs from ${fmtDate(surf.dates[0])} to ${fmtDate(surf.dates[surf.n - 1])}`,
      onClick: () => {
        if (p.id === 'custom' && state.p !== 'custom') Object.assign(state, { from: r.start, to: r.end });
        choose({ p: p.id });
      },
    });
    if (p.id === 'custom') {
      const box = el('span', 'g-custom');
      const dateIn = (key) => {
        const i = el('input', 'num date');
        Object.assign(i, { type: 'text', autocomplete: 'off', spellcheck: false, value: fmtDate(key === 'from' ? r.start : r.end) });
        i.title = `${key === 'from' ? 'First' : 'Last'} day of the test, between ${fmtDate(surf.dates[0])} and ${fmtDate(surf.dates[surf.n - 1])} (type a date like 3 Mar 2016)`;
        i.addEventListener('click', (e) => e.stopPropagation());
        i.addEventListener('change', () => {
          const v = parseDate(i.value);
          const cur = rangeOf(p);
          if (v) Object.assign(state, { from: key === 'from' ? v : cur.start, to: key === 'to' ? v : cur.end });
          choose({ p: 'custom' });
        });
        return i;
      };
      box.append(dateIn('from'), el('span', 'muted', 'to'), dateIn('to'));
      c.el.querySelector('.facts').before(box);
    }
    grid.appendChild(c.el);
  }
};

// ---------------------------------------------------------------------------
// Step 3: the goal and its structure, with the best of the search on top

function strategyName(x) {
  const g = guideOf(x.strategy);
  if (!g) return { text: x.name, g: null };
  const T = templateOf(g.t);
  const sched = { expiry: 'hold to expiry', month: 're-strike monthly', ladder: 'daily ladder', fridays: '2nd and last Friday' }[g.r];
  return { text: `${T.name}, ${expiryLabel(g).toLowerCase()}, ${T.kind === 'atm' ? 'at the money' : strikeLabel(T, g.k)}, ${sched}${g.h && !T.defaults.h ? ', hedged daily' : ''}`, g };
}
function bestStrip(mount) {
  const S = data.search[state.u];
  const box = el('div', 'g-best');
  box.appendChild(el('h3', null, 'Best on this period'));
  mount.appendChild(box);
  if (!S) return box.appendChild(el('p', 'warn', `The search is not built for the ${U().label} yet.`));
  const p = period();
  const ks = monthsIn(S, p.start, p.end);
  if (!ks.length) return box.appendChild(el('p', 'warn', 'The period holds no whole month: choose a longer period to rank the strategies.'));
  const after = Array.from({ length: 12 }, (_, j) => ks.at(-1) + 1 + j).filter((k) => k < S.months.length);
  const col = (row, idx) => idx.map((k) => row[k]);
  const rows = [];
  for (const x of S.list) {
    if (ks.some((k) => x.refused.has(k) || !Number.isFinite(x.r[k]))) continue;
    const m = monthlyMetrics(col(x.r, ks), col(S.cash, ks), col(S.index, ks));
    const okAfter = after.length === 12 && after.every((k) => !x.refused.has(k) && Number.isFinite(x.r[k]));
    rows.push({ x, m, after: okAfter ? monthlyMetrics(col(x.r, after), col(S.cash, after), col(S.index, after)) : null });
  }
  rows.sort((a, b) => (Number.isFinite(b.m.sharpe) ? b.m.sharpe : -Infinity) - (Number.isFinite(a.m.sharpe) ? a.m.sharpe : -Infinity));
  const ol = el('ol');
  for (const r of rows.slice(0, 3)) {
    const nm = strategyName(r.x);
    const li = el('li');
    const afterText = r.after ? `in the next 12 months: ${pctS(100 * r.after.annual)} a year, Sharpe ${fmt(r.after.sharpe, 2)}` : `in the next 12 months: ${na('the data ends before the twelve months after the period')}`;
    li.innerHTML = `<span>${nm.text} · Sharpe ${fmt(r.m.sharpe, 2)}<br><span class="after">${afterText}</span></span><span class="muted small">${pctS(100 * r.m.annual)} a year</span>`;
    const b = nm.g ? chip('Use this', false, () => {
      Object.assign(state, nm.g);
      showResults(true);
    }) : el('a', 'chip', 'Open in the builder');
    if (nm.g) b.title = 'Set steps 3 to 6 to this strategy and show the result';
    else {
      const e = encode(r.x.strategy);
      b.href = `builder.html?legs=${e.legs}&r=${e.sched}${state.u !== LIVE[0].key ? `&u=${state.u}` : ''}`;
      b.title = 'This strategy is outside the guide\'s choices: open it in the strategy builder';
    }
    li.appendChild(b);
    ol.appendChild(li);
  }
  box.append(ol, el('p', 'warn', `Picked with hindsight from ${S.list.length} tested strategies. The best of many backtests is partly luck.`));
}
RENDER[3] = (job) => {
  STEP.explain.append(para('Every option strategy is a trade-off between what you earn when things go your way and what you lose when they don\'t. Start from the goal; the structure follows.'));
  bestStrip(STEP.body);
  const items = [];
  for (const G of GOALS) {
    const sec = el('div', 'g-goal');
    sec.append(el('h3', null, G.name), el('p', null, G.line));
    const grid = el('div', 'g-cards c4');
    for (const T of TEMPLATES.filter((t) => t.goal === G.id)) {
      const pr = priced(T.defaults);
      const pts2 = pr.error ? null : d3.range(70, 130.01, 1).map((m) => [m, pr.pnl(m)]);
      const c = card({
        name: T.name, text: T.text, on: state.t === T.id, spark: pts2 ? sparkPayoff(pts2) : '',
        title: 'The line: its P&L at expiry against the index at expiry, priced on the last day of the period',
        onClick: () => choose({ ...T.defaults }),
      });
      grid.appendChild(c.el);
      items.push({ g: T.defaults, bar: c.bar, card: c.el });
    }
    sec.appendChild(grid);
    STEP.body.appendChild(sec);
  }
  evaluate(job, items);
};

// ---------------------------------------------------------------------------
// Step 4: the expiry

const EXPIRY_LINES = {
  weekly: 'The next Friday at least 5 days away.',
  monthly: 'The third Friday at least 20 days away; what most desk indices use.',
  '2m': 'Two months: 60 days after entry.',
  '3m': 'Three months: 91 days after entry.',
  '6m': 'Six months: 182 days after entry.',
};
RENDER[4] = (job) => {
  STEP.explain.append(para('Short-dated options lose value fastest, so a seller earns the most per day with them, but they also react most violently to sudden moves, and you trade more often, paying the bid–ask spread each time. Longer-dated options are calmer and cheaper to run, and earn less per day.'));
  const T = templateOf(state.t);
  const fridays = state.r === 'fridays';
  const grid = el('div', `g-cards c${T.expiries.length}`);
  STEP.body.appendChild(grid);
  const items = [];
  for (const e of T.expiries) {
    const c = card({ name: GUIDE_EXPIRIES[e].label, text: EXPIRY_LINES[e], on: state.e === e && !fridays, disabled: fridays, onClick: () => choose({ e }) });
    grid.appendChild(c.el);
    items.push({ g: { ...state, e }, bar: c.bar, card: c.el });
  }
  if (fridays) {
    const note = el('p', 'g-note', 'You chose to re-strike on the 2nd and last Friday (step 6): each option then expires at the next roll, so there is no expiry to choose. ');
    const a = el('a', null, 'Change it in step 6');
    a.href = '#';
    a.addEventListener('click', (ev) => { ev.preventDefault(); openStep(6); });
    note.appendChild(a);
    STEP.body.appendChild(note);
    items.forEach((it) => it.bar.remove());
    return;
  }
  evaluate(job, items);
};

// ---------------------------------------------------------------------------
// Step 5: the strike

const STRIKE_TEXT = {
  premium: 'The strike is where the option you sold starts to cost you. Further from the market, you collect less but lose less often; closer, more premium and more exposure. Delta is the market\'s rough odds of the option finishing in the money.',
  index: 'The call\'s strike caps your upside: the higher it is, the more of the rally you keep and the less premium you receive. The put\'s strike sets where your protection starts.',
  protect: 'The further below the market, the cheaper the protection and the larger the fall it needs before it pays.',
  rise: 'The strikes set where your gains start and where they stop. A wider spread costs more and pays more.',
  vol: 'The straddle is struck at the money, where the option\'s sensitivity to volatility is largest. There is nothing to choose here.',
};
const choiceName = (T, k) => (T.kind === 'pct' ? `${k}% of spot` : T.kind === 'delta' ? `${k}-delta` : T.kind === 'pair' ? `${k.split('/')[0]}% / ${k.split('/')[1]}%` : 'At the money');
const choiceLine = (T, k) => {
  const legs = T.legs(k, GUIDE_EXPIRIES.monthly.expiry).filter((L) => L.type !== 'index');
  return legs.map((L) => `${L.side > 0 ? 'buy' : 'sell'} the ${L.type} ${L.strike.delta != null ? `at delta ${L.strike.delta}` : L.strike.pct === 100 ? 'at the money' : `at ${L.strike.pct}% of spot`}`).join(', ').replace(/^./, (c) => c.toUpperCase()) + '.';
};
RENDER[5] = (job) => {
  const T = templateOf(state.t);
  STEP.explain.append(para(STRIKE_TEXT[T.goal]));
  if (T.kind === 'atm' && T.goal !== 'vol') STEP.explain.append(para('A straddle is struck at the money: there is nothing to choose here.'));
  const split = el('div', 'g-split');
  const left = el('div', 'g-choices');
  const side = el('div', 'g-side');
  split.append(left, side);
  STEP.body.appendChild(split);
  const items = [];
  for (const k of T.choices) {
    const c = card({ name: choiceName(T, k), text: choiceLine(T, k), on: state.k === k, onClick: () => choose({ k }) });
    left.appendChild(c.el);
    items.push({ g: { ...state, k }, bar: c.bar, card: c.el });
  }
  // The payoff at expiry of the chosen structure, its strikes marked, and the implied odds.
  const pr = priced(state);
  const date = fmtDate(surf.dates[pr.i ?? surf.n - 1]);
  side.appendChild(el('p', 'g-note', `${T.name} at ${choiceName(T, state.k).toLowerCase()}, priced on ${date}, the last day of the period: its P&L at expiry, per 100 of notional, against the index at expiry.`));
  if (pr.error) side.appendChild(el('p', 'g-note', pr.error));
  else {
    const fig = el('figure', 'chart');
    side.appendChild(fig);
    const plot = new Plot(fig, { height: 260, highlight: false, ariaLabel: 'P&L at expiry against the index at expiry' });
    const ks = pr.opts.map((l) => (100 * l.K) / pr.S);
    const lo = Math.min(70, ...ks.map((v) => v - 10)), hi = Math.max(130, ...ks.map((v) => v + 10));
    const pts2 = d3.range(lo, hi + 0.01, 0.5).map((m) => [m, pr.pnl(m)]);
    plot.render({
      x: { domain: [lo, hi], label: 'index at expiry (% of today)' }, y: { domain: d3.extent(pts2, (p) => p[1]), label: 'P&L at expiry (per 100)' },
      tip: { head: (v) => `index at ${fmt(v, 1)}%`, val: (v) => fmt(v, 2) },
      series: [{ id: 'p', label: 'P&L', color: C.ink, width: 2, points: pts2 }],
      markers: [...new Set(ks.map((v) => +v.toFixed(2)))].map((v, j) => ({ id: `k${j}`, axis: 'x', value: v, label: `strike ${fmt(v, 1)}%`, anchor: 'start', cls: 'strike' })),
      fill: 'p',
    }, false);
    const probs = pr.opts.map((l) => {
      const F = forward(surf, pr.i, l.tau);
      const sig = l.o.sigma;
      const d2 = (Math.log(F / l.K) - 0.5 * sig * sig * l.tau) / (sig * Math.sqrt(l.tau));
      const p = l.type === 'call' ? normCdf(d2) : normCdf(-d2);
      return `<li>the ${l.type} at ${level(l.K)} (${fmt((100 * l.K) / pr.S, 1)}% of spot), expiring ${fmtDate(isoOf(l.exp))}: <b>${pct(100 * p, 0)}</b></li>`;
    });
    side.appendChild(el('div', 'g-prob', `<span class="muted">chance of finishing in the money, implied by today's prices</span><ul>${probs.join('')}</ul>`));
  }
  if (T.choices.length > 1) evaluate(job, items);
  else items.forEach((it) => it.bar.remove());
};

// ---------------------------------------------------------------------------
// Step 6: how it is run: the schedule (with the timeline), the size, the hedge

RENDER[6] = (job) => {
  const block = (title, def) => {
    const b = el('div', 'g-block');
    b.append(el('h3', null, title), el('p', 'def', def));
    STEP.body.appendChild(b);
    return b;
  };
  const b1 = block('Schedule', 'This is how the position is renewed. Holding to expiry is the simplest. A ladder opens a small slice every day, so the result never hangs on one day\'s prices. Fixed Fridays is how many bank indices run.');
  const g1 = el('div', 'g-cards c4');
  b1.appendChild(g1);
  const SCHED_LINES = {
    expiry: 'Hold each option to its expiry, then open the next at that day\'s strikes.',
    month: 'Every 21 trading days, close the position before it expires and open a new one.',
    ladder: 'Open a small slice every day, each held to its expiry.',
    fridays: 'Re-strike on the 2nd and last Friday, each option expiring at the next roll.',
  };
  const i1 = [];
  for (const r of Object.keys(GUIDE_SCHEDULES)) {
    const weekly = r === 'month' && state.e === 'weekly';
    const c = card({ name: GUIDE_SCHEDULES[r].label, text: SCHED_LINES[r], on: state.r === r, disabled: weekly, title: weekly ? 'A weekly option expires long before a month passes: choose a longer expiry in step 4' : '', onClick: () => choose({ r }) });
    g1.appendChild(c.el);
    if (weekly) c.bar.remove();
    else i1.push({ g: { ...state, r }, bar: c.bar, card: c.el });
  }
  const tlText = el('p', 'g-note');
  const tl = el('div', 'timeline');
  b1.append(tlText, tl);
  const b2 = block('Size', '1× means the options cover the strategy\'s value once. Desks often lever out-of-the-money option selling so it runs at a volatility close to the index\'s; leverage multiplies the gains and the crashes alike.');
  const g2 = el('div', 'g-cards c4');
  b2.appendChild(g2);
  const i2 = GUIDE_SIZES.map((x) => {
    const c = card({ name: `${x}×`, text: `The options cover ${x === 1 ? 'the strategy\'s value once' : `${x} times the strategy's value`}.`, on: state.x === x, onClick: () => choose({ x }) });
    g2.appendChild(c.el);
    return { g: { ...state, x }, bar: c.bar, card: c.el };
  });
  const b3 = block('Delta hedge', 'Hedging the delta every day removes the bet on direction: what is left is the bet on volatility. The hedge trades the index at no cost here; in practice it costs a little.');
  const g3 = el('div', 'g-cards c4');
  b3.appendChild(g3);
  const i3 = [false, true].map((h) => {
    const c = card({ name: h ? 'Daily' : 'Off', text: h ? 'Each day, trade the index to cancel the position\'s delta.' : 'Keep the position\'s exposure to the index.', on: state.h === h, onClick: () => choose({ h }) });
    g3.appendChild(c.el);
    return { g: { ...state, h }, bar: c.bar, card: c.el };
  });
  evaluate(job, i1);
  evaluate(job, i2, 'size');
  evaluate(job, i3);
  // The timeline of the chosen schedule over the first two months of the period.
  tlText.textContent = 'Computing the first trades…';
  ask('full', state.u, runOf(), { step: U().strikeStep }).then((bt) => {
    if (!live(job)) return;
    if (bt.error) return void (tlText.textContent = bt.error);
    const days = Math.min(42, bt.main.dates.length);
    tlText.textContent = timelineText(bt.main, days).replace(/^The first (\d+) trading days/, 'The first two months ($1 trading days)');
    drawTimeline(tl, bt.main, guideStrategy(state).legs, days);
  });
};

// ---------------------------------------------------------------------------
// Results

function renderResults() {}
function showResults(scroll) {
  state.results = true;
  q1('[data-mount="step"]').hidden = true;
  q1('#results').hidden = false;
  syncStrip();
  writeURL();
  if (scroll) q1('#results').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---------------------------------------------------------------------------
// Loading

async function loadUnderlying() {
  const u = U();
  const loading = q1('[data-loading]');
  if (!data.surf[u.key]) {
    loading.textContent = `Loading the ${u.label} surface…`;
    loading.hidden = false;
    data.tbill ??= await fetch(`${GEN}tbill.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const [s, search] = await Promise.all([loadSurface(GEN, u.key), loadSearch(u.key)]);
    data.surf[u.key] = withCash(s, data.tbill);
    data.search[u.key] = search;
  }
  surf = data.surf[u.key];
  loading.hidden = true;
  if (state.p !== 'custom' && !period().ok) state.p = 'all';
}

async function start() {
  injectHeader();
  readURL();
  try {
    await loadUnderlying();
  } catch (e) {
    q1('[data-loading]').textContent = `The ${U().label} data could not be loaded (${e.message}).`;
    return;
  }
  stripMount(q1('[data-mount="strip"]'));
  stepMount(q1('[data-mount="step"]'));
  if (state.results) showResults(false);
  else openStep(1, false);
  syncStrip();
}
start();

