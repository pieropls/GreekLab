// The Trade guide's engine thread (trade/guide.html): the backtest engine (backtest.js) runs
// here, so the guide's many small runs never freeze the page. Each underlying's surface is
// loaded once, with the T-bills; every result is cached under its request (the operation,
// the underlying and the strategy object), so going back to a choice costs nothing.
//
// Requests {id, op, key, strategy, opts}; answers {id, result} or {id, error}.
//   op 'summary': one run without the trade log, its five metrics and its entries.
//   op 'full':    backtest() (the run and its hedged twin, the factsheets), as the page shows it.
//   op 'info':    the underlying's span, its average 30-day implied vol and its index with
//                 dividends (month-end values), for the guide's first step.

import { loadSurface, withCash, run, backtest, metrics, dayNumber, atmVol } from './backtest.js';

const GEN = new URL('../../_gen/trade/', import.meta.url).href;
const surfaces = {};
let tbill = null;
const cache = new Map();
const MAX = 600;

async function surface(key) {
  if (!surfaces[key]) {
    surfaces[key] = (async () => {
      tbill ??= await fetch(`${GEN}tbill.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      return withCash(await loadSurface(GEN, key), tbill);
    })();
  }
  return surfaces[key];
}

function summary(s, strategy, opts) {
  const res = run(s, strategy, { ...opts, log: false });
  if (res.error) return { error: res.error };
  if (!res.entries.length) return { error: res.refused.length ? res.refused[0].error : 'No position could be opened in the period.' };
  const m = metrics(res.nav, res.cash, res.index, res.dates.map(dayNumber), { start: 100 });
  return { ...m, entries: res.entries.length, refused: res.refused.length };
}

function info(s) {
  let sum = 0, n = 0;
  for (let i = 0; i < s.n; i++) {
    const v = atmVol(s, i);
    if (Number.isFinite(v)) { sum += v; n++; }
  }
  // The index with dividends, month-end values from 100.
  const tr = [], dates = [];
  let v = 100;
  for (let i = 0; i < s.n; i++) {
    if (i) v *= (s.S[i] / s.S[i - 1]) * Math.exp(s.q[i - 1] * (s.day[i] - s.day[i - 1]) / 365);
    if (i === s.n - 1 || s.dates[i + 1].slice(0, 7) !== s.dates[i].slice(0, 7)) {
      tr.push(v);
      dates.push(s.dates[i]);
    }
  }
  return { first: s.dates[0], last: s.dates[s.n - 1], days: s.n, iv: sum / n, tr, dates };
}

self.onmessage = async ({ data }) => {
  const { id, op, key, strategy = null, opts = {} } = data;
  const ck = JSON.stringify([op, key, strategy, opts]);
  try {
    if (!cache.has(ck)) {
      const s = await surface(key);
      const result = op === 'summary' ? summary(s, strategy, opts) : op === 'full' ? backtest(s, strategy, opts) : op === 'info' ? info(s) : { error: `unknown operation ${op}` };
      cache.set(ck, result);
      if (cache.size > MAX) cache.delete(cache.keys().next().value);
    }
    self.postMessage({ id, result: cache.get(ck) });
  } catch (e) {
    self.postMessage({ id, error: e.message });
  }
};
