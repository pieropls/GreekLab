// Strategies of the Trade guide, as data and words: the search grid (scripts/trade/search.mjs),
// the guide's goals and templates, names, and the rulebook generated from any
// strategy object (backtest.js). Pure, no DOM.

const month = { listed: 'monthly', minDays: 20 };
const friday = { listed: 'weekly', minDays: 5 };
const days = (n) => ({ days: n });
const leg = (side, type, expiry, strike, qty = 1) => ({ side, type, expiry, strike, qty });
const index = { side: 1, type: 'index', qty: 1 };
const atExpiry = { mode: 'single', roll: { atExpiry: true } };
const S = (legs, schedule = atExpiry, more = {}) => ({ legs, schedule, notional: 100, hedge: false, ...more });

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
// strategy of the search maps back onto one, or lies outside the guide (guideOf).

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
// The guide state of a strategy object, or null (outside the guide).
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
const schedOf = (st) => st.schedule || atExpiry;

export function strikeWords(L) {
  if (L.strike.delta != null) return `${num(L.strike.delta)}-delta`;
  return L.strike.pct === 100 ? 'at-the-money' : `${num(L.strike.pct)}%`;
}
function rollWords(roll) {
  if (roll.fridays) return `on the ${join(roll.fridays.map((n) => ORD[n]))} Friday of each month`;
  if (roll.weekday) return 'every Friday';
  if (roll.every != null) return `every ${plural(roll.every, 'trading day')}`;
  if (roll.before != null) return `${plural(roll.before, 'day')} before expiry`;
  return 'at expiry';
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
