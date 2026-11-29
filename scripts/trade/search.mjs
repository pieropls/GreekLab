// The search of the Trade page (section 07): every strategy of the grid (searchGrid in
// assets/js/trade-strategies.js) run once over all the data built for one underlying,
// with the page's engine (assets/js/backtest.js). Stores each strategy's month-end returns,
// with those of T-bills and of the index with dividends, so the page ranks any period of
// whole months in a few milliseconds.
//
//   node scripts/trade/search.mjs --underlying spx
//
// Writes _gen/trade/<key>-search.json (months, the strategies, their refused months) and
// <key>-search.bin (little-endian Float32: the cash row, the index row, then one row per
// strategy, one value per month). Run it after each build of the surface.

import { readFileSync, writeFileSync } from 'node:fs';
import { surfaceFrom, withCash, run, periodReturns, dayNumber, isoOf } from '../../assets/js/backtest.js';
import { searchGrid, FAMILIES } from '../../assets/js/trade-strategies.js';
import { UNDERLYINGS } from '../../assets/js/trade-underlyings.js';

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const key = arg('underlying', 'spx');
const u = UNDERLYINGS.find((x) => x.key === key);
if (!u) throw new Error(`unknown underlying ${key}`);
const GEN = new URL('../../_gen/trade/', import.meta.url);
const meta = JSON.parse(readFileSync(new URL(`${key}-meta.json`, GEN), 'utf8'));
const buf = readFileSync(new URL(`${key}-surface.bin`, GEN));
const s = withCash(surfaceFrom(meta, new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4)), JSON.parse(readFileSync(new URL('tbill.json', GEN), 'utf8')));

// Months of the data: first and last trading day, and whether the month is whole in the
// data (the edge months only when no weekday of the month falls outside it, New Year aside).
const months = [], first = [], last = [];
for (const d of s.dates) {
  const m = d.slice(0, 7);
  if (months.at(-1) !== m) {
    months.push(m);
    first.push(d);
  }
  last[months.length - 1] = d;
}
const weekdaysOutside = (m, a, b) => {
  const out = [];
  for (let d = dayNumber(`${m}-01`); isoOf(d).startsWith(m); d++) {
    const iso = isoOf(d);
    if ((d + 3) % 7 < 5 && (iso < a || iso > b) && !/-01-0[12]$/.test(iso)) out.push(iso);
  }
  return out;
};
const whole = months.map((m, k) => (k > 0 && k < months.length - 1) || weekdaysOutside(m, first[k], last[k]).length === 0);

const grid = searchGrid();
const rows = [];
const out = [];
let cash = null, index = null;
const t0 = performance.now();
for (const x of grid) {
  const t = performance.now();
  const res = run(s, x.strategy, { step: u.strikeStep, log: false });
  if (res.error) throw new Error(`${x.name}: ${res.error}`);
  const pr = periodReturns(res, 'month');
  if (pr.length !== months.length || pr.some((p, k) => p.key !== months[k])) throw new Error(`${x.name}: months do not match`);
  if (pr.some((p) => !Number.isFinite(p.strategy))) throw new Error(`${x.name}: a month return is not finite`);
  if (!cash) {
    cash = pr.map((p) => p.cash);
    index = pr.map((p) => p.index);
  }
  const refused = [...new Set(res.refused.map((r) => months.indexOf(r.date.slice(0, 7))))].sort((a, b) => a - b);
  rows.push(pr.map((p) => p.strategy));
  out.push({ id: x.id, name: x.name, family: x.family, map: x.map, strategy: x.strategy, refused, refusedEntries: res.refused.length, entries: res.entries.length });
  const ms = performance.now() - t;
  if (ms > 2000 || refused.length) console.log(`${x.name}: ${ms.toFixed(0)} ms, ${res.entries.length} entries, ${res.refused.length} refused in ${refused.length} months`);
}
const M = months.length;
const bin = new Float32Array((2 + rows.length) * M);
[cash, index, ...rows].forEach((r, j) => r.forEach((v, k) => { bin[j * M + k] = v; }));
writeFileSync(new URL(`${key}-search.bin`, GEN), Buffer.from(bin.buffer));
writeFileSync(new URL(`${key}-search.json`, GEN), JSON.stringify({
  underlying: key, built: new Date().toISOString().slice(0, 10), range: [s.dates[0], s.dates.at(-1)], cash: s.cash,
  note: 'Month-end returns (decimals) in <key>-search.bin, little-endian Float32: row 0 T-bills, row 1 the index with dividends, then one row per strategy in this order. A strategy with a refused entry in a month (a strike outside the data) has that month in refused.',
  months, first, last, whole, families: FAMILIES, strategies: out,
}));
const clean = out.filter((x) => !x.refused.length).length;
console.log(`${key}: ${out.length} strategies, ${M} months (${months[0]} to ${months.at(-1)}), ${clean} never refused, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
