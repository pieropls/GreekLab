// Strategies of the Trade page, as data and words: the shelf (ten desk classics), the search
// grid (scripts/trade/search.mjs), names, the sentence and the rulebook generated from any
// strategy object (backtest.js), and the URL encoding. Pure, no DOM.

const month = { listed: 'monthly', minDays: 20 };
const friday = { listed: 'weekly', minDays: 5 };
const days = (n) => ({ days: n });
const leg = (side, type, expiry, strike, qty = 1) => ({ side, type, expiry, strike, qty });
const index = { side: 1, type: 'index', qty: 1 };
const atExpiry = { mode: 'single', roll: { atExpiry: true } };
const S = (legs, schedule = atExpiry, more = {}) => ({ legs, schedule, notional: 100, hedge: false, ...more });

// The shelf: [id, name, card text, strategy, search family].
export const SHELF = [
  ['put-write', 'Put-write 90%', 'Sell a 90% put each month, hold it to expiry.', S([leg(-1, 'put', month, { pct: 90 })]), 'putwrite'],
  ['put-write-fridays', 'Put-write, 2nd and last Friday', 'Sell a 90% put on the 2nd and last Friday of each month, expiring at the next roll.',
    S([leg(-1, 'put', { listed: 'nextRoll' }, { pct: 90 })], { mode: 'single', roll: { fridays: [2, 'last'] } }), 'putwrite'],
  ['put-ladder', 'Daily put ladder', 'Sell a small slice of 1-month 90% puts every day.', S([leg(-1, 'put', days(30), { pct: 90 })], { mode: 'ladder', every: 1 }), 'putwrite'],
  ['buy-write', 'Buy-write', 'Hold the index and sell a 102% call each month.', S([index, leg(-1, 'call', month, { pct: 102 })]), 'buywrite'],
  ['collar', 'Collar', 'Hold the index, buy a 90% put, pay for it with a call.', S([index, leg(1, 'put', month, { pct: 90 }), leg(-1, 'call', month, { pct: 105 }, 'pays')]), 'collar'],
  ['short-strangle', 'Short strangle', 'Sell 16-delta puts and calls each month.', S([leg(-1, 'put', month, { delta: 16 }), leg(-1, 'call', month, { delta: 16 })]), 'strangle'],
  ['short-straddle-hedged', 'Short straddle, delta hedged', 'Sell at-the-money volatility, hedge the direction every day.',
    S([leg(-1, 'call', month, { pct: 100 }), leg(-1, 'put', month, { pct: 100 })], atExpiry, { hedge: true }), 'straddle'],
  ['tail-hedge', 'Tail hedge', 'Buy 3-month 80% puts, roll each month.', S([leg(1, 'put', days(91), { pct: 80 })], { mode: 'single', roll: { every: 21 } }), 'tail'],
  ['call-spread', 'Call spread', 'Buy a 100–105% call spread each month.', S([leg(1, 'call', month, { pct: 100 }), leg(-1, 'call', month, { pct: 105 })]), 'callspread'],
  ['risk-reversal', 'Risk reversal', 'Sell a 25-delta put to buy a 25-delta call each month.', S([leg(1, 'call', month, { delta: 25 }), leg(-1, 'put', month, { delta: 25 }, 'pays')]), 'riskreversal'],
].map(([id, name, text, strategy, family]) => ({ id, name, text, strategy, family }));

// ---------------------------------------------------------------------------
// The search grid (notional 100). Each strategy has its family and the coordinates of the
// strike x expiry map (strike, expiry, and the variant: schedule and hedge).

export const FAMILIES = {
  putwrite: { name: 'Put-write', sells: true },
  buywrite: { name: 'Buy-write', sells: true },
  straddle: { name: 'Short straddle', sells: true },
  strangle: { name: 'Short strangle', sells: true },
  putspread: { name: 'Put spread sale', sells: true },
  collar: { name: 'Collar', sells: false },
  tail: { name: 'Tail hedge', buys: true },
  callspread: { name: 'Call spread', buys: true },
  riskreversal: { name: 'Risk reversal' },
  longstraddle: { name: 'Delta-hedged long straddle', buys: true },
};
const EXPIRIES = [['Friday', friday], ['monthly', month], ['60 days', days(60)], ['91 days', days(91)]];
const SCHEDULES = [['at expiry', atExpiry], ['ladder', { mode: 'ladder', every: 1 }]];

export function searchGrid() {
  const out = [];
  const add = (family, strike, [expName, ], [schName, schedule], hedge, legs) => {
    const variant = `${schName}${hedge ? ', hedged' : ''}`;
    out.push({ family, map: { strike, expiry: expName, variant }, strategy: S(legs, schedule, { hedge }) });
  };
  const each = (list, fn) => list.forEach(fn);
  each([80, 85, 90, 95, 100], (k) => each(EXPIRIES, (e) => each(SCHEDULES, (sc) => add('putwrite', `${k}%`, e, sc, false, [leg(-1, 'put', e[1], { pct: k })]))));
  each([100, 102, 105, 110], (k) => each(EXPIRIES, (e) => each(SCHEDULES, (sc) => add('buywrite', `${k}%`, e, sc, false, [index, leg(-1, 'call', e[1], { pct: k })]))));
  each(EXPIRIES, (e) => each(SCHEDULES, (sc) => each([false, true], (h) => add('straddle', '100%', e, sc, h, [leg(-1, 'call', e[1], { pct: 100 }), leg(-1, 'put', e[1], { pct: 100 })]))));
  each([10, 16, 25], (dl) => each(EXPIRIES, (e) => each(SCHEDULES, (sc) => each([false, true], (h) => add('strangle', `Δ${dl}`, e, sc, h, [leg(-1, 'put', e[1], { delta: dl }), leg(-1, 'call', e[1], { delta: dl })])))));
  each([[100, 90], [95, 85], [90, 80]], ([a, b]) => each(EXPIRIES, (e) => each(SCHEDULES, (sc) => add('putspread', `${a}/${b}`, e, sc, false, [leg(-1, 'put', e[1], { pct: a }), leg(1, 'put', e[1], { pct: b })]))));
  const MQ = [['monthly', month], ['91 days', days(91)]];
  each([90, 95], (p) => each([102, 105, 110], (c) => each(MQ, (e) => add('collar', `${p}/${c}`, e, SCHEDULES[0], false, [index, leg(1, 'put', e[1], { pct: p }), leg(-1, 'call', e[1], { pct: c })]))));
  const TQ = [['monthly', month], ['91 days', days(91)], ['182 days', days(182)]];
  const TR = [['at expiry', atExpiry], ['every 21 days', { mode: 'single', roll: { every: 21 } }]];
  each([80, 85, 90], (k) => each(TQ, (e) => each(TR, (sc) => add('tail', `${k}%`, e, sc, false, [leg(1, 'put', e[1], { pct: k })]))));
  each([[100, 105], [102, 110]], ([a, b]) => each(EXPIRIES, (e) => add('callspread', `${a}/${b}`, e, SCHEDULES[0], false, [leg(1, 'call', e[1], { pct: a }), leg(-1, 'call', e[1], { pct: b })])));
  each([25, 10], (dl) => each(MQ, (e) => add('riskreversal', `Δ${dl}`, e, SCHEDULES[0], false, [leg(1, 'call', e[1], { delta: dl }), leg(-1, 'put', e[1], { delta: dl }, 'pays')])));
  each(EXPIRIES, (e) => add('longstraddle', '100%', e, SCHEDULES[0], true, [leg(1, 'call', e[1], { pct: 100 }), leg(1, 'put', e[1], { pct: 100 })]));
  return out.map((x, i) => ({ id: i, ...x, name: searchName(x) }));
}

// "Put-write 90%, monthly, ladder"; "Short strangle Δ16, Friday, hedged".
function searchName({ family, map }) {
  const v = map.variant.split(', ').filter((x) => x !== 'at expiry' && !(family === 'longstraddle' && x === 'hedged'));
  const k = family === 'straddle' || family === 'longstraddle' ? '' : ` ${map.strike}`;
  return [`${FAMILIES[family].name}${k}`, map.expiry, ...v].join(', ');
}

// ---------------------------------------------------------------------------
// The guide (trade/index.html): five goals, twelve structures. A structure is a template:
// its legs from the step-5 choice, its choices (default first), the step-4 expiries it
// offers, its step-6 defaults. The guide's state {t, e, k, r, x, h} (structure, expiry,
// strike choice, schedule, size, hedge) gives a strategy object (guideStrategy); every
// strategy of the search maps back onto one, or is the builder's only (guideOf).

export const GOALS = [
  { id: 'premium', name: 'Collect premium', line: 'Sell insurance that usually expires worthless; you keep the premium and accept rare large losses.' },
  { id: 'index', name: 'Earn on the index with less risk', line: 'Hold the index and use options to trade some of its upside for protection or income.' },
  { id: 'protect', name: 'Protect against a crash', line: 'Pay a small premium regularly for a large payout in a sell-off.' },
  { id: 'rise', name: 'Bet on a rise, cheaply', line: 'Get upside exposure for a limited premium.' },
  { id: 'vol', name: 'Trade volatility, not direction', line: 'Hedge the direction every day so that only the bet on volatility is left.' },
];
export const GUIDE_EXPIRIES = {
  weekly: { label: 'Weekly', adj: 'weekly', expiry: friday },
  monthly: { label: 'Monthly', adj: 'monthly', expiry: month },
  '2m': { label: '2 months', adj: '2-month', expiry: days(60) },
  '3m': { label: '3 months', adj: '3-month', expiry: days(91) },
  '6m': { label: '6 months', adj: '6-month', expiry: days(182) },
};
export const GUIDE_SCHEDULES = {
  expiry: { label: 'Hold to expiry, then re-strike', schedule: atExpiry },
  month: { label: 'Re-strike every month', schedule: { mode: 'single', roll: { every: 21 } } },
  ladder: { label: 'A new slice every day (ladder)', schedule: { mode: 'ladder', every: 1 } },
  fridays: { label: 'Re-strike on the 2nd and last Friday', schedule: { mode: 'single', roll: { fridays: [2, 'last'] } } },
};
export const GUIDE_SIZES = [1, 2, 3, 4];
const pair = (k) => k.split('/').map(Number);
const PLAIN = ['weekly', 'monthly', '2m', '3m'];
const PROTECT = ['monthly', '2m', '3m', '6m'];
// [id, goal, name, card sentence, strike kind, choices, legs(choice, expiry), defaults]
export const TEMPLATES = [
  ['put-write', 'premium', 'Put-write', 'Sell a put below the market each month.', 'pct', ['90', '80', '85', '95', '100'], (k, E) => [leg(-1, 'put', E, { pct: +k })]],
  ['short-strangle', 'premium', 'Short strangle', 'Sell a put below and a call above the market.', 'delta', ['16', '10', '25'], (k, E) => [leg(-1, 'put', E, { delta: +k }), leg(-1, 'call', E, { delta: +k })]],
  ['short-straddle', 'premium', 'Short straddle', 'Sell a put and a call at the market: the most premium, the most risk.', 'atm', ['100'], (k, E) => [leg(-1, 'call', E, { pct: 100 }), leg(-1, 'put', E, { pct: 100 })]],
  ['put-spread-sale', 'premium', 'Put spread sale', 'Sell a put, buy a cheaper one below it to cap the loss.', 'pair', ['95/85', '100/90', '90/80'], (k, E) => [leg(-1, 'put', E, { pct: pair(k)[0] }), leg(1, 'put', E, { pct: pair(k)[1] })]],
  ['buy-write', 'index', 'Buy-write', 'Hold the index and sell a call above it.', 'pct', ['102', '100', '105', '110'], (k, E) => [index, leg(-1, 'call', E, { pct: +k })]],
  ['collar', 'index', 'Collar', 'Hold the index, buy a put below it, sell a call above it.', 'pair', ['90/105', '95/105', '90/110', '95/102'], (k, E) => [index, leg(1, 'put', E, { pct: pair(k)[0] }), leg(-1, 'call', E, { pct: pair(k)[1] })]],
  ['tail-hedge', 'protect', 'Tail hedge', 'Buy puts well below the market and keep them rolling.', 'pct', ['80', '85', '90'], (k, E) => [leg(1, 'put', E, { pct: +k })], { e: '3m', r: 'month' }],
  ['put-spread', 'protect', 'Put spread', 'Buy a put and sell a lower one: cheaper protection, down to a floor.', 'pair', ['95/85', '100/90'], (k, E) => [leg(1, 'put', E, { pct: pair(k)[0] }), leg(-1, 'put', E, { pct: pair(k)[1] })]],
  ['call-spread', 'rise', 'Call spread', 'Buy a call and sell a higher one.', 'pair', ['100/105', '102/110'], (k, E) => [leg(1, 'call', E, { pct: pair(k)[0] }), leg(-1, 'call', E, { pct: pair(k)[1] })]],
  ['risk-reversal', 'rise', 'Risk reversal', 'Sell a put to pay for a call.', 'delta', ['25', '10'], (k, E) => [leg(1, 'call', E, { delta: +k }), leg(-1, 'put', E, { delta: +k }, 'pays')]],
  ['sell-vol', 'vol', 'Sell volatility', 'Sell a straddle and hedge its delta daily.', 'atm', ['100'], (k, E) => [leg(-1, 'call', E, { pct: 100 }), leg(-1, 'put', E, { pct: 100 })], { h: true }],
  ['buy-vol', 'vol', 'Buy volatility', 'Buy a straddle and hedge its delta daily.', 'atm', ['100'], (k, E) => [leg(1, 'call', E, { pct: 100 }), leg(1, 'put', E, { pct: 100 })], { h: true }],
].map(([id, goal, name, text, kind, choices, legs, d = {}]) => ({
  id, goal, name, text, kind, choices, legs, expiries: goal === 'protect' ? PROTECT : PLAIN,
  defaults: { t: id, e: d.e || 'monthly', k: choices[0], r: d.r || 'expiry', x: 1, h: !!d.h },
}));
export const templateOf = (id) => TEMPLATES.find((t) => t.id === id);

// The strategy object of a guide state. The 2nd-and-last-Friday schedule has each option
// expire at the next roll (the step-4 expiry then does not apply).
export function guideStrategy({ t, e, k, r, x, h }) {
  const T = templateOf(t);
  const E = r === 'fridays' ? { listed: 'nextRoll' } : GUIDE_EXPIRIES[e].expiry;
  return { legs: JSON.parse(JSON.stringify(T.legs(k, E))), schedule: JSON.parse(JSON.stringify(GUIDE_SCHEDULES[r].schedule)), notional: 100 * x, hedge: !!h };
}
// Key order does not matter: two strategy objects are the same when their sorted JSON is.
const canon = (v) => (Array.isArray(v) ? `[${v.map(canon).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}` : JSON.stringify(v));
export const sameStrategy = (a, b) => canon({ legs: a.legs, schedule: a.schedule, notional: a.notional ?? 100, hedge: !!a.hedge }) === canon({ legs: b.legs, schedule: b.schedule, notional: b.notional ?? 100, hedge: !!b.hedge });
let GUIDE_INDEX = null;
// The guide state of a strategy object, or null (the builder only).
export function guideOf(st) {
  if (!GUIDE_INDEX) {
    GUIDE_INDEX = new Map();
    for (const T of TEMPLATES) for (const k of T.choices) for (const r of Object.keys(GUIDE_SCHEDULES)) for (const e of (r === 'fridays' ? [T.defaults.e] : T.expiries)) for (const h of [false, true]) for (const x of GUIDE_SIZES) {
      const g = { t: T.id, e, k, r, x, h };
      const key = canon((({ legs, schedule, notional, hedge }) => ({ legs, schedule, notional, hedge }))(guideStrategy(g)));
      if (!GUIDE_INDEX.has(key)) GUIDE_INDEX.set(key, g);
    }
  }
  return GUIDE_INDEX.get(canon({ legs: st.legs, schedule: st.schedule, notional: st.notional ?? 100, hedge: !!st.hedge })) || null;
}

// ---------------------------------------------------------------------------
// Words

const ORD = { 1: '1st', 2: '2nd', 3: '3rd', 4: '4th', last: 'last' };
const join = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const num = (x) => String(+(+x).toFixed(2));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const sameExpiry = (a, b) => JSON.stringify(a.expiry) === JSON.stringify(b.expiry);
const schedOf = (st) => st.schedule || atExpiry;

export function strikeWords(L) {
  if (L.strike.delta != null) return `${num(L.strike.delta)}-delta`;
  return L.strike.pct === 100 ? 'at-the-money' : `${num(L.strike.pct)}%`;
}
export function expiryWords(e) {
  if (e.days != null) return `expiring in ${e.days} days`;
  if (e.listed === 'nextRoll') return 'expiring at the next roll date';
  const what = e.listed === 'monthly' ? 'the third Friday' : 'the first Friday';
  return e.minDays ? `expiring on ${what} at least ${plural(e.minDays, 'day')} away` : `expiring on ${what} after entry`;
}
export function rollWords(roll) {
  if (roll.fridays) return `on the ${join(roll.fridays.map((n) => ORD[n]))} Friday of each month`;
  if (roll.weekday) return 'every Friday';
  if (roll.every != null) return `every ${plural(roll.every, 'trading day')}`;
  if (roll.before != null) return `${plural(roll.before, 'day')} before expiry`;
  return 'at expiry';
}

// When positions are opened, as a sentence opener.
function when(st) {
  const sc = schedOf(st);
  const opts = st.legs.filter((L) => L.type !== 'index');
  if (sc.mode === 'ladder') return sc.every === 1 ? 'every trading day' : `every ${sc.every} trading days`;
  const r = sc.roll || { atExpiry: true };
  if (r.fridays || r.weekday) return rollWords(r);
  if (r.every != null) return r.every === 1 ? 'every trading day' : `every ${r.every} trading days`;
  const all = opts.every((L) => sameExpiry(L, opts[0]));
  const e = opts[0]?.expiry || {};
  const cycle = !all ? null : e.listed === 'monthly' ? 'each month' : e.listed === 'weekly' ? 'each week' : e.days != null ? `every ${e.days} days` : null;
  return cycle || (r.before != null ? 'each time the first option nears expiry' : 'each time the first option expires');
}

// The option lines as one clause: "sell 16-delta puts and 16-delta calls, both expiring
// ...", "buy 90% puts and sell enough 105% calls to pay for the puts, both expiring ...".
function actions(st) {
  const opts = st.legs.filter((L) => L.type !== 'index');
  const ladder = schedOf(st).mode === 'ladder';
  const allSame = opts.every((L) => sameExpiry(L, opts[0]));
  const fixed = opts.filter((L) => L.qty !== 'pays');
  const others = (L) => (fixed.length === 1 && fixed[0].type !== L.type ? `the ${fixed[0].type}s` : 'the others');
  const what = (L) => `${L.qty !== 1 ? `${num(L.qty)} × ` : ''}${strikeWords(L)} ${L.type}s`;
  const groups = [];
  opts.forEach((L, i) => {
    const verb = L.side > 0 ? 'buy' : 'sell';
    const tail = allSame ? '' : ` ${expiryWords(L.expiry)}`;
    if (L.qty === 'pays') {
      groups.push({ text: L.side < 0 ? `sell enough ${strikeWords(L)} ${L.type}s${tail} to pay for ${others(L)}` : `buy as many ${strikeWords(L)} ${L.type}s${tail} as the premium of ${others(L)} pays for` });
      return;
    }
    const item = `${ladder && i === 0 ? 'a slice of ' : ''}${what(L)}${tail}`;
    const prev = groups.at(-1);
    if (prev && prev.verb === verb) prev.items.push(item);
    else groups.push({ verb, items: [item] });
  });
  const texts = groups.map((g) => g.text || `${g.verb} ${join(g.items)}`);
  const body = texts.length > 1 && !allSame ? `${texts.slice(0, -1).join(', ')}, and ${texts.at(-1)}` : join(texts);
  if (!allSame || !opts.length) return body;
  return `${body}${opts.length > 1 ? `, ${opts.length === 2 ? 'both' : 'all'}` : ''} ${expiryWords(opts[0].expiry)}`;
}

function holding(st) {
  const sc = schedOf(st);
  const opts = st.legs.filter((L) => L.type !== 'index');
  if (sc.mode === 'ladder') return 'hold each slice to expiry';
  const r = sc.roll || { atExpiry: true };
  const all = opts.every((L) => sameExpiry(L, opts[0]));
  if (r.atExpiry) return all ? 'hold them to expiry' : 'hold them until the first one expires';
  if (r.before != null) return `close them ${plural(r.before, 'day')} before ${all ? '' : 'the first one reaches its '}expiry and open new ones`;
  if (r.every != null) return `close them after ${r.every === 1 ? 'a trading day' : `${r.every} trading days`} and open new ones`;
  if (opts.every((L) => L.expiry.listed === 'nextRoll')) return 'hold them to expiry';
  return 'close them on the next roll date and open new ones';
}

// The strategy in one sentence, for any combination of inputs.
export function sentence(st) {
  const opts = st.legs.filter((L) => L.type !== 'index');
  const idx = st.legs.find((L) => L.type === 'index');
  const n = `${num(st.notional ?? 100)}%`;
  const hedge = st.hedge ? '; hedge the delta with the index every day' : '';
  const ladder = schedOf(st).mode === 'ladder';
  const idxText = idx ? `${idx.side > 0 ? 'hold' : 'sell short'} ${idx.qty === 1 ? '' : `${num(idx.qty)} × `}the index for ${n} of the strategy's value` : '';
  if (!opts.length) return idx ? `${cap(idxText)}, dividends reinvested; keep the cash in T-bills${hedge}.` : 'Keep the whole strategy in T-bills.';
  const cover = ladder ? `, the slices alive together covering ${n} of the strategy's value` : `, covering ${n} of the strategy's value`;
  const core = `${when(st)}, ${actions(st)}${idx ? (ladder ? ', the slices alive together covering the same amount' : ', on the same amount') : cover}`;
  return `${idx ? `${cap(idxText)}; ${core}` : cap(core)}; ${holding(st)}; keep the cash in T-bills${hedge}.`;
}

// The numbered rules of the strategy, as a desk rulebook states them. u: the underlying
// (name, label, strikeStep); run: the engine's run (L for a ladder), optional.
export function rulebook(st, u, run = null) {
  const opts = st.legs.filter((L) => L.type !== 'index');
  const idx = st.legs.find((L) => L.type === 'index');
  const sc = schedOf(st);
  const ladder = sc.mode === 'ladder';
  const roll = ladder ? null : sc.roll || { atExpiry: true };
  const n = `${num(st.notional ?? 100)}%`;
  const name = (L) => `the ${strikeWords(L)} ${L.type}`;
  const rules = [];
  rules.push(`Underlying: the ${u.name} (${u.label}). Options are European, on the index, priced each day from the implied-volatility surface of the 15:45 New York snapshot.`);
  rules.push('Value: the strategy starts at 100. Each day its value is its cash plus the marked value of its options' + (idx ? ' and of the index held' : '') + (st.hedge ? ' and of the hedge' : '') + '.');
  if (ladder) rules.push(`Entry dates: a new slice is opened on the first day of the period, then every ${sc.every === 1 ? 'trading day' : `${sc.every} trading days`}. No slice is closed early.`);
  else if (roll.atExpiry) rules.push('Entry dates: a position is opened on the first day of the period, then on the day its first option expires, at the same snapshot.');
  else if (roll.before != null) rules.push(`Entry dates: a position is opened on the first day of the period; when its first option has ${plural(roll.before, 'calendar day')} or fewer left, it is closed and a new one opened.`);
  else if (roll.every != null) rules.push(`Entry dates: a position is opened on the first day of the period, then every ${roll.every === 1 ? 'trading day' : `${roll.every} trading days`}, closing the one before.`);
  else rules.push(`Entry dates: a position is opened on the first day of the period, then ${rollWords(roll)} (the next trading day when that Friday is a holiday), closing the one before.`);
  opts.forEach((L) => {
    const e = L.expiry;
    const exp = e.days != null ? `${e.days} calendar days after entry (an expiry on a non-trading day settles on the next trading day)`
      : e.listed === 'nextRoll' ? 'on the next roll date, when the next one is opened'
      : `on the first ${e.listed === 'monthly' ? 'third Friday of a month' : 'Friday'} at least ${plural(e.minDays ?? 0, 'day')} after entry (the trading day before when that Friday is a holiday)`;
    const k = L.strike.delta != null ? `the strike whose delta is ${num(L.strike.delta)}% that day, solved on the surface` : `${num(L.strike.pct)}% of the index level at entry`;
    rules.push(`${cap(name(L))} (${L.side > 0 ? 'bought' : 'sold'}): it expires ${exp}; its strike is ${k}, rounded to the nearest ${u.strikeStep} points.`);
  });
  const pays = opts.filter((L) => L.qty === 'pays');
  rules.push(`Size: each entry is sized on the strategy's value that day: the options cover ${n} of it in index notional (quantity 1 is one option per unit of the index), so returns compound.` +
    (opts.some((L) => L.qty !== 1 && L.qty !== 'pays') ? ` ${cap(join(opts.filter((L) => L.qty !== 1 && L.qty !== 'pays').map((L) => `${name(L)} has ${num(L.qty)} per unit`)))}.` : '') +
    (pays.length ? ` The quantity of ${join(pays.map(name))} is set at each entry so that the option premiums net to zero at mid: the position costs nothing to open.` : '') +
    (idx ? ` The index is bought with cash for ${idx.qty === 1 ? n : `${num(idx.qty)} × ${n}`} of the value, its dividends reinvested.` : ''));
  if (ladder && run && run.L) {
    const share = (st.notional ?? 100) / run.L;
    rules.push(`Ladder: each slice covers ${num(share)}% of the value (${n} over ${run.L} slices), since about ${run.L * sc.every} trading days pass from a slice's entry to its expiry. The first ${run.L - 1} entries build the ladder up: the exposure is smaller during the first ${plural(run.L * sc.every, 'trading day')}.`);
  }
  if (!ladder && !roll.atExpiry) rules.push('Roll: on each roll date, the open options are closed at mid and new ones are opened at the strikes of that day.');
  rules.push('Settlement: at expiry an option pays its intrinsic value against the index at the 15:45 snapshot. AM-settled monthly options really settle on the morning print; the backtest takes the snapshot.');
  rules.push('Costs: each opening and closing trade pays half the bid-ask spread measured that day (vega times the half-spread in vol). Nothing at expiry. The index and the hedge trade at no cost.');
  rules.push('Cash: premiums received and the collateral stay in cash, which earns the 3-month T-bill rate, accrued daily. Premiums paid and costs come out of it.');
  rules.push(st.hedge ? 'Hedge: every day at the snapshot, the delta of the position is offset with the index, financed at the T-bill rate and earning its dividends.' : 'Hedge: none, the strategy keeps the delta of its options.');
  rules.push(`Benchmarks: the ${u.label} with dividends reinvested (implied from the option forwards) and the T-bill index, both 100 on the first day.`);
  return rules;
}

// ---------------------------------------------------------------------------
// The URL: legs b|s c|p|i . expiry (d30 m20 w5 nr) . strike (p90 d16) . qty (1, pays);
// schedule x | b5 | e21 | f2-last | fri | l1.

export function encode(st) {
  const legs = st.legs.map((L) => [L.side > 0 ? 'b' : 's', L.type[0],
    ...(L.type === 'index' ? [] : [L.expiry.days != null ? `d${L.expiry.days}` : L.expiry.listed === 'nextRoll' ? 'nr' : `${L.expiry.listed[0]}${L.expiry.minDays ?? 0}`,
      L.strike.delta != null ? `d${L.strike.delta}` : `p${L.strike.pct}`]), L.qty === 'pays' ? 'pays' : L.qty].join('.')).join('_');
  const sc = schedOf(st);
  const r = sc.roll || {};
  const sched = sc.mode === 'ladder' ? `l${sc.every}` : r.fridays ? `f${r.fridays.join('-')}` : r.weekday ? 'fri' : r.every != null ? `e${r.every}` : r.before != null ? `b${r.before}` : 'x';
  return { legs, sched, n: String(st.notional ?? 100), h: st.hedge ? '1' : '0' };
}

export function decode({ legs, sched, n, h }) {
  const L = (legs || '').split('_').filter(Boolean).map((t) => {
    const p = t.split('.');
    const side = p[0] === 's' ? -1 : 1;
    const type = { c: 'call', p: 'put', i: 'index' }[p[1]];
    if (!type) return null;
    const qty = (x) => (x === 'pays' ? 'pays' : +x > 0 ? +x : 1);
    if (type === 'index') return { side, type, qty: qty(p[2]) };
    const e = p[2] || 'm20';
    const expiry = e === 'nr' ? { listed: 'nextRoll' } : e[0] === 'd' ? { days: +e.slice(1) || 30 } : { listed: e[0] === 'w' ? 'weekly' : 'monthly', minDays: +e.slice(1) || 0 };
    const strike = p[3]?.[0] === 'd' ? { delta: +p[3].slice(1) || 25 } : { pct: +(p[3] || 'p100').slice(1) || 100 };
    return { side, type, expiry, strike, qty: qty(p[4]) };
  }).filter(Boolean);
  const s = sched || 'x';
  const schedule = s[0] === 'l' ? { mode: 'ladder', every: +s.slice(1) || 1 }
    : { mode: 'single', roll: s === 'fri' ? { weekday: 'fri' } : s[0] === 'f' ? { fridays: s.slice(1).split('-').map((x) => (x === 'last' ? 'last' : +x)).filter((x) => x === 'last' || (x >= 1 && x <= 4)) }
      : s[0] === 'e' ? { every: +s.slice(1) || 21 } : s[0] === 'b' ? { before: +s.slice(1) || 5 } : { atExpiry: true } };
  return { legs: L, schedule, notional: +n > 0 ? +n : 100, hedge: h === '1' };
}

// A vanilla page's structure (LIVE, legs.js) as a single position on listed monthly
// expiries, rolled at expiry: reference strikes become % of spot (reference spot 100), the
// nearest expiry is the first third Friday at least 20 days away, a later one keeps its
// distance (a 3M leg of a 1M/3M calendar: at least 20 + 61 days), stock becomes the index.
export function fromVanilla(strategy) {
  const near = Math.min(...strategy.legs.map((L) => L.T));
  const legs = strategy.legs.map((L) => ({ side: L.side, type: L.type, expiry: { listed: 'monthly', minDays: 20 + Math.round((L.T - near) * 365) }, strike: { pct: L.K }, qty: L.qty }));
  if (strategy.stock) legs.unshift({ side: Math.sign(strategy.stock), type: 'index', qty: Math.abs(strategy.stock) });
  return S(legs);
}
