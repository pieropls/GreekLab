// The inputs of the three figures of Isabella Lai's KDE note (trade/pnl-distribution.html),
// from the Trade engine on GreekLab's SPX surface (_gen/trade/): her strategies, horizons and
// entry dates. Run by scripts/notes/build_figures.py (or: node scripts/notes/kde_inputs.mjs).
// Writes _gen/notes/kde-short-straddle.json and kde-expiry-atoms.json: per-entry outcomes only
// (no quotes); the page computes every density with assets/js/kde.js.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { surfaceFrom, withCash, entryPnl, calendar, listedExpiry, strikeOf, option, dayNumber, isoOf, DAYS_PER_YEAR } from '../../assets/js/backtest.js';
import { guideStrategy, templateOf, GUIDE_EXPIRIES } from '../../assets/js/trade-strategies.js';

const GEN = new URL('../../_gen/trade/', import.meta.url);
const OUT = new URL('../../_gen/notes/', import.meta.url);
const meta = JSON.parse(readFileSync(new URL('spx-meta.json', GEN), 'utf8'));
const buf = readFileSync(new URL('spx-surface.bin', GEN));
const s = withCash(surfaceFrom(meta, new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4)), JSON.parse(readFileSync(new URL('tbill.json', GEN), 'utf8')));
const STEP = 5;
const r2 = (v) => Math.round(v * 100) / 100;
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const strat = (t, from, to) => ({ ...guideStrategy({ ...templateOf(t).defaults, e: 'monthly', r: 'expiry', h: false }), start: from, end: to });
mkdirSync(OUT, { recursive: true });

// 1. The short straddle (sections 01 to 06): one entry every trading day from 2 Jan to 15 Aug 2025,
// at the money on the monthly expiry (the third Friday at least 20 days away), marked at mid
// 1, 5 and 10 trading days later. x in dollars per straddle (multiplier 100): the engine's x is
// in % of the entry day's spot, so dollars = x / 100 x S x 100.
{
  const st = strat('short-straddle', '2025-01-02', '2025-08-15');
  // 1 to 5 days: the daily marks of the wealth path over five-day rolls; 1, 5 and 10: the densities.
  const runs = Object.fromEntries([1, 2, 3, 4, 5, 10].map((H) => [H, entryPnl(s, st, H, { step: STEP })]));
  const dates = runs[1].entries.map((e) => e.date);
  for (const H of [2, 3, 4, 5, 10]) if (runs[H].entries.map((e) => e.date).join() !== dates.join()) throw new Error(`H = ${H}: other entry dates`);
  const usd = (H) => runs[H].entries.map((e) => r2(e.x * s.S[e.i]));
  // The first entry, drawn as the payoff map: its strike, expiry and premium (points).
  const i = runs[1].entries[0].i;
  const isT = calendar(s);
  const E = st.legs[0].expiry;
  const expiry = listedExpiry(isT, s.day[i], 'monthly', E.minDays ?? 0);
  const tau = (expiry - s.day[i]) / DAYS_PER_YEAR;
  const K = strikeOf(s, i, st.legs[0], tau, STEP).K;
  const call = option(s, i, 'call', K, tau).value, put = option(s, i, 'put', K, tau).value;
  writeFileSync(new URL('kde-short-straddle.json', OUT), JSON.stringify({
    figure: 'short-straddle',
    source: 'GreekLab SPX surface (_gen/trade/spx-surface.bin, 15:45 New York), the Trade engine (assets/js/backtest.js entryPnl)',
    note: 'Sell one at-the-money call and put on the monthly expiry (the third Friday at least 20 days away) every trading day from 2 Jan to 15 Aug 2025; mark both at mid H trading days later (settled at expiry if earlier); H = 1 to 5 and 10. Dollars per straddle, multiplier 100, no costs, no funding.',
    counts: { entries: dates.length, refused: runs[1].refused.length },
    first: { date: s.dates[i], S: r2(s.S[i]), K, expiry: isoOf(expiry), call: r2(call), put: r2(put), premium: r2(call + put) },
    // The trading days from the first entry to ten after the last: entry k is marked H days later on days[k + H].
    days: s.dates.slice(runs[1].entries[0].i, runs[1].entries.at(-1).i + 11),
    dates, H1: usd(1), H2: usd(2), H3: usd(3), H4: usd(4), H5: usd(5), H10: usd(10),
  }));
  console.log(`short straddle: ${dates.length} entries ${dates[0]} to ${dates.at(-1)}, first K ${K} expiry ${isoOf(expiry)} premium ${r2(call + put)}`);
}

// 2. The call spread at settlement (section 07): one entry every trading day from 2 Jan to
// 18 Jul 2025, the guide's call spread (buy 100%, sell 105% of spot) on the monthly expiry,
// held to expiry. U = min(1, max(0, (S_e - K) / W)), S_e the index on the expiry day (our 15:45
// level: the AM settlement is the opening print, which the surface does not hold).
{
  const st = strat('call-spread', '2025-01-02', '2025-07-18');
  const isT = calendar(s);
  const E = st.legs[0].expiry;
  const rows = [];
  for (let i = 0; i < s.n; i++) {
    if (s.dates[i] < st.start || s.dates[i] > st.end) continue;
    const expiry = listedExpiry(isT, s.day[i], 'monthly', E.minDays ?? 0);
    const tau = (expiry - s.day[i]) / DAYS_PER_YEAR;
    const [k1, k2] = st.legs.map((L) => strikeOf(s, i, L, tau, STEP).K);
    let j = i;
    while (j + 1 < s.n && s.day[j + 1] <= expiry) j++;
    if (s.day[j] !== expiry) throw new Error(`no data on the expiry ${isoOf(expiry)}`);
    const debit = option(s, i, 'call', k1, tau).value - option(s, i, 'call', k2, tau).value;
    const U = Math.min(1, Math.max(0, (s.S[j] - k1) / (k2 - k1)));
    rows.push({ date: s.dates[i], expiry: isoOf(expiry), K: k1, W: k2 - k1, debit: r2(debit), settle: r2(s.S[j]), U: r4(U) });
  }
  const zero = rows.filter((r) => r.U === 0).length, one = rows.filter((r) => r.U === 1).length;
  writeFileSync(new URL('kde-expiry-atoms.json', OUT), JSON.stringify({
    figure: 'expiry-atoms',
    source: 'GreekLab SPX surface (_gen/trade/spx-surface.bin, 15:45 New York), the Trade engine (assets/js/backtest.js)',
    note: 'Buy the 100% call and sell the 105% call on the monthly expiry every trading day from 2 Jan to 18 Jul 2025, held to expiry. U = min(1, max(0, (S_e - K) / W)), S_e the index at 15:45 on the expiry day (the AM settlement print is not in the surface). debit in index points at mid.',
    counts: { entries: rows.length, zero, one, interior: rows.length - zero - one, expiries: new Set(rows.map((r) => r.expiry)).size },
    rows,
  }));
  console.log(`call spread: ${rows.length} entries, U = 0: ${zero}, U = 1: ${one}, interior ${rows.length - zero - one}, ${new Set(rows.map((r) => r.expiry)).size} expiries`);
}
