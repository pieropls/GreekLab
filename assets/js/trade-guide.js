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
import { loadSurface, withCash, fmtDate, dayNumber, isoOf, atmVol, forward, vol, option, strikeOf, calendar, listedExpiry, rollDates, DAYS_PER_YEAR, events as eventsOf } from './backtest.js';
import { GOALS, TEMPLATES, GUIDE_EXPIRIES, GUIDE_SCHEDULES, GUIDE_SIZES, templateOf, guideStrategy, guideOf, encode, rulebook, strikeWords } from './trade-strategies.js';
import { GEN, GREY, MONTHS, q1, na, pctS, pct, num, signCls, shortDate, plural, pts, level, parseDate, dateTicks, xsOf, snapper, yRange, logTicks, table, legend, foldBox, loadSearch, monthlyMetrics, monthsIn, METRICS } from './trade-ui.js';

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
const RENDER = { 1: () => {}, 2: () => {}, 3: () => {}, 4: () => {}, 5: () => {}, 6: () => {} };

// ---------------------------------------------------------------------------
// Results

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

export { state, ask, summaryOf, runOf, period, rangeOf, PERIODS, data, live, RENDER, STEP, worker };
void [Plot, C, chip, setOn, fmtDate, dayNumber, isoOf, atmVol, forward, vol, option, strikeOf, calendar, listedExpiry, rollDates, DAYS_PER_YEAR, eventsOf, GUIDE_EXPIRIES, rulebook, strikeWords, guideOf, GREY, MONTHS, na, pctS, pct, num, signCls, plural, pts, level, parseDate, dateTicks, xsOf, snapper, yRange, logTicks, table, legend, foldBox, monthlyMetrics, monthsIn, METRICS, fmt];
