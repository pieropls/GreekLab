// Price, chapter 02 (price/exotics.html): barrier and Asian options. The model bar
// (case, S, K, T, sigma, r) is chapter 01's, without the product chips; each section has its own
// product chips. Specification: price-exotics-spec.md 5. Shared parts (bar, tiers, worker
// client, line chart, surfaces) come from price.js; engines from price-pde.js, price-tree.js,
// price-mc.js; heavy jobs run in price-worker.js; references in _gen/price/exotics-reference.json.
// UI text only: the explanations are Romain's (div.todo placeholders in the page).

import { injectHeader, renderMath, wrapDerivations, toc, controlRow, fmt, DAYS_PER_YEAR } from './ui.js';
import { el, chip, setOn, C } from './charts.js';
import { barrierPrice, barrierGreeks, asianPrice } from './bs.js';
import { solveBarrierPDE } from './price-pde.js';
import { tree } from './price-tree.js';
import { turnbullWakeman, turnbullWakemanSeasoned, geometricAsianDiscrete } from './price-mc.js';
import { surface3d } from './surface3d.js';
import { wwKind } from './price-worker.js';
import {
  GEN, GREY, DAY, q1, mountOf, lin, days, bar, P, addSection, modelChanged, watchVisibility, sectionChanged,
  runJob, busyLine, lineChart, makeSurface, surfacePair, displayGrid, statusLine, formulaBoxes, panelTabs, blockTabs, revealPanel,
} from './price.js';

const CASES = ['reference', 'week', 'high-vol', 'high-rate'];
let EXO = null; // _gen/price/exotics-reference.json

// The file's references apply at the page's Reference case.
const atReference = (p) => EXO && p.S === EXO.case.S && p.K === EXO.case.K && p.sigma === EXO.case.sigma && p.r === EXO.case.r && Math.abs(p.T - EXO.case.T) < 1e-12;
const keyOf = (...xs) => JSON.stringify(xs);

// Small helpers for the section controls.
function radio(options, get, set) {
  const chips = options.map(([id, label, title]) => {
    const c = chip(label, get() === id, () => {
      if (get() === id) return;
      set(id);
      chips.forEach((b, i) => setOn(b, options[i][0] === get()));
    });
    c.title = title;
    return c;
  });
  return chips;
}
function group(label, chips) {
  const g = el('span', 'chip-group');
  g.append(el('span', 'blabel', label), ...chips);
  return g;
}
const chartTitle = (host, text) => host.appendChild(el('h4', 'chart-title', text));
const chartNote = (host) => host.appendChild(el('p', 'muted small chart-sub'));
const NaNs = (n) => new Float64Array(n).fill(NaN);
const diff = (a, b) => Float64Array.from(a, (v, k) => (Number.isFinite(v) && Number.isFinite(b[k]) ? v - b[k] : NaN));

// ---------------------------------------------------------------------------
// 01 What works where: the error of each method on each product for the same budget (about
// 50 ms at the Reference case), at the bar's model, in the worker (whatWorks of
// price-worker.js), recomputed on release of the bar's sliders.

// The budget of each cell: PDE M (N = M/2), tree N, Monte Carlo paths. Calibrated by
// scripts/price/bench.mjs (Node 20 on the VM) to about 50 ms each at the Reference case.
const BUDGET = { 'pde:call': 2200, 'pde:american': 1900, 'pde:down': 2500, 'pde:up': 2500, 'tree:call': 4600, 'tree:american': 2500, 'tree:down': 2600, 'tree:up': 2100, 'mc:call': 310000, 'mc:american': 4300, 'mc:down': 18000, 'mc:up': 18000, 'mc:geometric': 24000, 'mc:arithmetic': 24000, 'bridge:down': 17000, 'bridge:up': 17000, 'control:arithmetic': 23000, 'tw:arithmetic': 0 };
const WW_ROWS = [
  ['pde', 'PDE (Crank-Nicolson + Rannacher)'], ['tree', 'Binomial tree (CRR, not aligned)'],
  ['mc', 'Monte Carlo (LSM for the American put; daily steps for barriers)'], ['bridge', 'Monte Carlo + Brownian bridge'],
  ['control', 'Monte Carlo + geometric control'], ['tw', 'Turnbull-Wakeman'],
];
const WW_COLS = [['call', 'European call'], ['american', 'American put'], ['down', 'Down-and-out call'], ['up', 'Up-and-out call'], ['geometric', 'Geometric Asian'], ['arithmetic', 'Arithmetic Asian']];
const MC_ROWS = new Set(['mc', 'bridge', 'control']);
// Where each cell is demonstrated: a section of chapter 01 (vanillas.html), or a panel of this page.
const WW_TARGET = {
  pde: { call: 'vanillas.html#finite-differences', american: 'vanillas.html#finite-differences', down: 'barriers-surfaces', up: 'barriers-gamma', arithmetic: 'asians-trees' },
  tree: { call: 'vanillas.html#trees', american: 'vanillas.html#trees', down: 'barriers-zigzag', up: 'barriers-zigzag', arithmetic: 'asians-trees' },
  mc: { call: 'vanillas.html#monte-carlo', american: 'vanillas.html#monte-carlo', down: 'barriers-bridge', up: 'barriers-bridge', geometric: 'asians-geometric', arithmetic: 'asians-mc' },
  bridge: { down: 'barriers-bridge', up: 'barriers-bridge' },
  control: { arithmetic: 'asians-mc' },
  tw: { arithmetic: 'asians-tw' },
};
const sci = (v) => (v < 1e-6 ? '< 1e−6' : window.d3.format('.1e')(v).replace('-', '−'));
const level = (e) => (e < 1e-3 ? 'lvl1' : e < 1e-2 ? 'lvl2' : 'lvl3');

function whatWorksSection() {
  const host = mountOf('what-works-table');
  const status = statusLine(host);
  const busy = busyLine(status);
  const wrap = host.appendChild(el('div', 'table-wrap'));
  const legend = host.appendChild(el('p', 'ww-legend small'));
  legend.innerHTML = `<span class="sw lvl1"></span>below 0.001 <span class="sw lvl2"></span>0.001 to 0.01 <span class="sw lvl3"></span>0.01 and above <span class="sw na"></span>n.a. <span class="sw breaks"></span>breaks · |error| in price units against the reference; Monte Carlo cells: |estimate − reference| ± 1.96 standard errors. Each method runs on about 50 ms at the Reference case; barriers continuous with H = 90 and 120; Asians on n = 50 dates. A click on a cell goes to the chart that shows it.`;
  let table = null; // {key, res}
  let arith = null; // {key, price, se, label}

  function render(res, p) {
    const head = `<thead><tr><th>Method</th>${WW_COLS.map(([, t]) => `<th>${t}</th>`).join('')}</tr></thead>`;
    const body = WW_ROWS.map(([m, label]) => `<tr><th>${label}</th>${WW_COLS.map(([pr]) => {
      const c = res ? res.cells[m][pr] : null;
      const kind = wwKind(m, pr);
      if (kind === 'na') return '<td class="na">n.a.</td>';
      const target = WW_TARGET[m] && WW_TARGET[m][pr];
      const link = (inner, title) => (target ? `<a href="${target.includes('#') ? target : '#'}" data-target="${target}" title="${title}">${inner}</a>` : inner);
      if (kind === 'breaks') return `<td class="breaks">${link('breaks', 'see why trees break')}</td>`;
      if (kind === 'vecer') return `<td class="na">${link('n.a. (Večeř, cited)', 'the one-dimensional PDE of Večeř is cited, not implemented')}</td>`;
      const ref = pr === 'arithmetic' ? (arith ? arith.price : NaN) : res ? res.ref[pr] : NaN;
      if (!c || !Number.isFinite(c.price) || !Number.isFinite(ref)) return '<td class="wait">…</td>';
      const e = Math.abs(c.price - ref);
      const se = MC_ROWS.has(m) && Number.isFinite(c.se) ? `<span class="se">± ${sci(1.96 * c.se)}</span>` : '';
      return `<td class="${level(e)}">${link(`${sci(e)}${se}`, `price ${fmt(c.price, 5)} against ${fmt(ref, 5)}, ${fmt(c.ms, 0)} ms`)}</td>`;
    }).join('')}</tr>`).join('');
    wrap.innerHTML = `<table class="ww">${head}<tbody>${body}</tbody></table>`;
  }
  wrap.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-target]');
    if (!a || a.dataset.target.includes('#')) return; // chapter 01 links navigate
    e.preventDefault();
    const t = mountOf(a.dataset.target);
    revealPanel(t);
    window.scrollTo({ top: t.getBoundingClientRect().top + window.scrollY - 160, behavior: 'smooth' });
  });

  function run(p) {
    const key = keyOf(p);
    const call = { ...p, type: 'call', style: 'european' };
    if (!arith || arith.key !== key) {
      const f = atReference(p) ? EXO.asian.reference.find((x) => x.type === 'call') : null;
      if (f && EXO.asian.dates === 50) arith = { key, price: f.price, se: f.se, label: 'file' };
      else {
        arith = null;
        runJob('what-works-ref', 'asianReference', { p: call, dates: 50 }, {
          onResult: (res) => {
            if (keyOf(P()) !== key) return;
            arith = { key, price: res.price, se: res.se, label: '1,000,000 paths' };
            render(table && table.key === key ? table.res : null, p);
          },
        });
      }
    }
    if (table && table.key === key) {
      render(table.res, p);
      return;
    }
    busy.start('computing the table');
    render(null, p);
    runJob('what-works', 'whatWorks', { p, budget: BUDGET }, {
      onResult: (res, ms) => {
        table = { key, res };
        busy.done(`<span class="lab">references</span> Black-Scholes, PDE 2000 × 2000 (American put), closed forms (barriers, geometric Asian), Monte Carlo with the geometric control (arithmetic Asian, ${arith ? (arith.label === 'file' ? '10,000,000 paths, file' : arith.label) : '1,000,000 paths, computing'}) <span class="muted">(table ${(ms / 1000).toFixed(1)} s)</span>`);
        render(res, p);
      },
      onError: (m) => busy.done(`<span class="bad">${m}</span>`),
    });
  }

  const sec = {
    tier2(p, coarse) {
      if (coarse) {
        if (!(table && table.key === keyOf(p))) render(null, p);
        return;
      }
      run(p);
    },
  };
  render(null, P());
  return addSection(sec, q1('#what-works'));
}

// ---------------------------------------------------------------------------
// 02 Barrier options: the regular down-and-out call and the reverse up-and-out call.

const BR = { type: 'down', Hdown: 90, Hup: 120, monitoring: 'continuous', method: 'pde' };
const H_DEFAULT = { down: 90, up: 120 };
const METHODS = { pde: 'PDE', tree: 'tree', mc: 'Monte Carlo' };
const dailyDates = (p) => Math.max(1, Math.round(p.T * DAYS_PER_YEAR));
const hOf = (type) => (type === 'down' ? BR.Hdown : BR.Hup);
const barrierOf = (p, type = BR.type, monitoring = BR.monitoring) => ({
  ...p, type: 'call', style: 'european',
  barrier: { H: hOf(type), dir: type, knock: 'out', monitoring: monitoring === 'daily' ? 'discrete' : 'continuous', dates: dailyDates(p) },
});
const typeName = (type) => (type === 'down' ? 'down-and-out call' : 'up-and-out call');
const knockedOut = (bp, s = bp.S) => (bp.barrier.dir === 'down' ? s <= bp.barrier.H : s >= bp.barrier.H);
const closedSurface = (bp, grid) => {
  const nx = grid.S.length;
  const z = NaNs(nx * grid.tau.length);
  grid.tau.forEach((tau, j) => grid.S.forEach((s, i) => {
    if (!knockedOut(bp, s)) z[j * nx + i] = barrierPrice('call', s, bp.K, bp.barrier.H, tau, bp.sigma, bp.r, bp.barrier.dir, 'out');
  }));
  return z;
};
// The daily reference price at S from the file (Reference case, default H, n = 91).
const fileDaily = (bp) => {
  if (!atReference(bp) || bp.barrier.H !== H_DEFAULT[bp.barrier.dir]) return null;
  const b = EXO.barriers.find((x) => x.dir === bp.barrier.dir);
  const row = b && b.discrete.find((x) => x.n === bp.barrier.dates);
  return row ? row.price : null;
};

function barrierSection() {
  const ctlHost = mountOf('barriers-controls');
  const ctl = el('div', 'section-ctl');
  ctlHost.appendChild(ctl);
  const chipsRow = el('div', 'ctl-chips');
  const changed = () => sectionChanged(sec);
  const typeChips = radio([
    ['down', 'Down-and-out (regular)', 'a call knocked out if S falls to H, with H below K'],
    ['up', 'Up-and-out (reverse)', 'a call knocked out if S rises to H, with H above K'],
  ], () => BR.type, (v) => {
    BR.type = v;
    hRow();
    changed();
  });
  const monChips = radio([
    ['continuous', 'Continuous', 'the barrier is watched at every instant (the closed form)'],
    ['daily', 'Daily', 'the barrier is checked once a day, at T / n, 2T / n, ..., T with n = T in days'],
  ], () => BR.monitoring, (v) => {
    BR.monitoring = v;
    changed();
  });
  const methChips = radio([
    ['pde', 'PDE', 'Crank-Nicolson + Rannacher, M = 200, N = 100 (a multiple of n when daily)'],
    ['tree', 'Tree', 'CRR, N = 200 (a multiple of n when daily), not aligned'],
    ['mc', 'Monte Carlo', 'plain Monte Carlo with daily steps, 10,000 paths, the same normals in every cell'],
  ], () => BR.method, (v) => {
    BR.method = v;
    changed();
  });
  chipsRow.append(group('Barrier', typeChips), group('Monitoring', monChips), group('Surfaces', methChips));
  chipsRow.firstChild.style.marginLeft = '0';
  ctl.appendChild(chipsRow);
  const hBox = el('div');
  ctl.appendChild(hBox);
  const hState = { H: BR.Hdown };
  // The H slider's range depends on the barrier: rebuilt when the barrier changes.
  function hRow() {
    hBox.replaceChildren();
    const down = BR.type === 'down';
    hState.H = hOf(BR.type);
    const row = controlRow(hBox, [{ key: 'H', label: 'H', title: down ? 'the barrier, below the spot: 50 to 99' : 'the barrier, above the spot: 101 to 150', min: down ? 50 : 101, max: down ? 99 : 150, step: 1 }], hState, () => {
      if (BR.type === 'down') BR.Hdown = hState.H;
      else BR.Hup = hState.H;
      changed();
    });
    row.row.style.setProperty('--cols', 2);
  }
  hRow();

  // Panel 1: price and error surfaces.
  const sHost = mountOf('barriers-surfaces');
  const sStatus = statusLine(sHost);
  const sNote = chartNote(sHost);
  const pair = surfacePair(sHost);
  const tA = pair.a.appendChild(el('p', 'panel-title small'));
  const tB = pair.b.appendChild(el('p', 'panel-title small'));
  let sPrice = null;
  let sErr = null;
  let mcSurf = null; // {key, res}
  let dailyRef = null; // {key, V, price}
  const sBusy = busyLine(sNote);

  // Panel 2: the zigzag (continuous only).
  const zHost = mountOf('barriers-zigzag');
  const zOff = zHost.appendChild(el('p', 'muted small'));
  const zWrap = zHost.appendChild(el('div'));
  const zNote = chartNote(zWrap);
  const zBusy = busyLine(zNote);
  const zChart = lineChart(zWrap, { height: 300, xLabel: 'N', yLabel: 'error', valueFormat: (v) => fmt(v, 5) });
  let zKey = null;

  // Panel 3: the Monte Carlo bias (continuous only).
  const bHost = mountOf('barriers-bridge');
  const bOff = bHost.appendChild(el('p', 'muted small'));
  const bWrap = bHost.appendChild(el('div'));
  const bNote = chartNote(bWrap);
  const bBusy = busyLine(bNote);
  const bChart = lineChart(bWrap, { height: 300, xLabel: 'steps', yLabel: 'price − closed form', xLog: true, valueFormat: (v) => fmt(v, 4) });
  let bKey = null;

  // Panel 4: discrete monitoring against n.
  const dHost = mountOf('barriers-discrete');
  const dNote = chartNote(dHost);
  const dBusy = busyLine(dNote);
  const dChart = lineChart(dHost, { height: 300, xLabel: 'n', yLabel: 'price', xLog: true, valueFormat: (v) => fmt(v, 4) });
  let dKey = null;

  // Panel 5: gamma near the barrier, reverse case.
  const gHost = mountOf('barriers-gamma');
  const gNote = chartNote(gHost);
  const gChart = lineChart(gHost, { height: 300, xLabel: 'S', yLabel: 'Γ', valueFormat: (v) => fmt(v, 5) });

  function drawSurfaces(grid, z, ref, refName) {
    const name = METHODS[BR.method];
    tA.textContent = `price (${name})`;
    tB.textContent = ref ? `error against the ${refName}` : `error: waiting for the ${refName}`;
    const err = ref ? diff(z, ref) : NaNs(z.length);
    if (!sPrice) {
      sPrice = makeSurface(pair.a, grid, z, { name: 'price' });
      sErr = makeSurface(pair.b, grid, err, { mode: 'diverging', zLabel: 'error', name: 'error' });
    } else {
      sPrice.update({ x: grid.S, y: grid.tau.map(days), z });
      sErr.update({ x: grid.S, y: grid.tau.map(days), z: err });
    }
  }

  function surfaces(p) {
    const bp = barrierOf(p);
    const daily = BR.monitoring === 'daily';
    const n = bp.barrier.dates;
    const grid = displayGrid(p);
    const dead = knockedOut(bp);
    const refKey = keyOf(bp, grid.S, grid.tau);
    const refName = daily ? 'daily reference (PDE, M = 1500)' : 'closed form (continuous)';
    let ref = null;
    let refPrice = NaN;
    if (!daily) {
      ref = closedSurface(bp, grid);
      refPrice = barrierPrice('call', bp.S, bp.K, bp.barrier.H, bp.T, bp.sigma, bp.r, bp.barrier.dir, 'out');
    } else if (dailyRef && dailyRef.key === refKey) {
      ref = dailyRef.V;
      refPrice = fileDaily(bp) ?? dailyRef.price;
    }
    let z = null;
    let price = NaN;
    let info = '';
    if (BR.method === 'pde') {
      const res = solveBarrierPDE(bp, { M: 200, N: daily ? n * Math.ceil(100 / n) : 100, display: grid });
      z = res.surface.V;
      price = res.price;
      info = `M = ${res.mUsed}${daily ? '' : ' (ln H and ln K on nodes)'}, N = ${res.nUsed}`;
    } else if (BR.method === 'tree') {
      const t = tree(bp, { N: 200, display: grid });
      z = t.surface.V;
      price = t.price;
      info = `N = ${t.nUsed}, not aligned`;
    } else if (mcSurf && mcSurf.key === refKey) {
      z = mcSurf.res.V;
      price = mcSurf.res.price;
      info = `${mcSurf.res.N.toLocaleString('en-US')} paths, ${n} daily steps, ± ${fmt(1.96 * mcSurf.res.se, 4)} (95%)`;
    }
    const head = `<span class="lab">${typeName(BR.type)}</span> H ${bp.barrier.H}, ${daily ? `checked daily (n = ${n})` : 'continuous'}`;
    if (dead) sStatus.innerHTML = `${head} · <span class="bad">S = ${p.S} is ${BR.type === 'down' ? 'at or below' : 'at or above'} the barrier: knocked out${daily ? ' at the next date' : ''}</span>`;
    else sStatus.innerHTML = `${head} · <span class="lab">${METHODS[BR.method]}</span> ${Number.isFinite(price) ? fmt(price, 4) : '…'} <span class="muted">(${info || 'computing'})</span> · <span class="lab">${refName}</span> ${Number.isFinite(refPrice) ? fmt(refPrice, 4) : 'computing…'}`;
    if (z) drawSurfaces(grid, z, ref, refName);
    return { bp, grid, refKey, daily };
  }

  function launch(p) {
    const { bp, grid, refKey, daily } = surfaces(p);
    // Worker jobs: the daily reference surface, the Monte Carlo surface.
    if (daily && !(dailyRef && dailyRef.key === refKey)) {
      sBusy.start('computing the daily reference (PDE, M = 1500)');
      runJob('barrier-ref', 'barrierReference', { p: bp, display: grid }, {
        onResult: (res) => {
          dailyRef = { key: refKey, V: res.V, price: res.price };
          sBusy.done(surfNote());
          surfaces(P());
        },
        onError: (m) => sBusy.done(`<span class="bad">${m}</span>`),
      });
    }
    if (BR.method === 'mc' && !(mcSurf && mcSurf.key === refKey)) {
      sBusy.start('computing the Monte Carlo surface');
      runJob('barrier-mc', 'barrierSurfaceMC', { p: bp, opts: { N: 10000, seed: 7, display: grid } }, {
        onResult: (res) => {
          mcSurf = { key: refKey, res };
          sBusy.done(surfNote());
          surfaces(P());
        },
        onError: (m) => sBusy.done(`<span class="bad">${m}</span>`),
      });
    }
    if (!sNote.classList.contains('busy')) sNote.innerHTML = surfNote();
    zigzag(p);
    bias(p);
    discrete(p);
  }
  const surfNote = () => `On (S, τ), S from 0.6K to 1.4K; the knocked-out side of H is not drawn. ${BR.method === 'mc' ? 'Monte Carlo cells: plain, daily steps (biased for a continuous barrier, see the Brownian bridge below).' : ''}`;

  function zigzag(p) {
    const continuous = BR.monitoring === 'continuous';
    zOff.textContent = continuous ? '' : 'The zigzag is drawn for continuous monitoring: choose Continuous above.';
    zWrap.style.display = continuous ? '' : 'none';
    if (!continuous) return;
    const bp = barrierOf(p, BR.type, 'continuous');
    if (knockedOut(bp)) {
      zChart.render({ series: [], message: 'S is beyond the barrier: the option is knocked out.' });
      return;
    }
    const k = keyOf(bp);
    if (k === zKey) return;
    zKey = k;
    zBusy.start('computing 451 trees');
    runJob('barrier-zigzag', 'barrierZigzag', { p: bp }, {
      onResult: (res, ms) => {
        zBusy.done(`Signed error of the CRR tree against the closed form ${fmt(res.closed, 4)}, for every N from 50 to 500; the points are the Boyle-Lau N*, where a layer of nodes sits just beyond H (${(ms / 1000).toFixed(1)} s).`);
        zChart.render({
          series: [
            { id: 'crr', label: 'CRR, every N', color: C.accent, width: 1.5, points: res.N.map((n, i) => [n, res.err[i]]) },
            { id: 'bl', label: 'Boyle-Lau N*', color: C.ink, noLine: true, dots: true, dotRadius: 3.5, points: res.aligned.map((n, i) => [n, res.alignedErr[i]]) },
          ],
          guides: [{ label: '0', points: [[50, 0], [500, 0]] }],
        });
      },
      onError: (m) => zBusy.done(`<span class="bad">${m}</span>`),
    });
  }

  function bias(p) {
    const continuous = BR.monitoring === 'continuous';
    bOff.textContent = continuous ? '' : 'The bias of Monte Carlo is measured against the continuous closed form: choose Continuous above.';
    bWrap.style.display = continuous ? '' : 'none';
    if (!continuous) return;
    const bp = barrierOf(p, BR.type, 'continuous');
    const k = keyOf(bp);
    if (k === bKey) return;
    bKey = k;
    bBusy.start('simulating 100,000 paths of 500 steps');
    runJob('barrier-bias', 'barrierBias', { p: bp, opts: { N: 100000, seed: 7, control: 'vanilla' } }, {
      onResult: (res, ms) => {
        bBusy.done(`Price minus the closed form ${fmt(res.closed, 4)}, with 95% bands; the same 100,000 paths (500 steps) read at every number of steps, with the vanilla call as control variate (${(ms / 1000).toFixed(1)} s).`);
        const pts = (a) => res.steps.map((s, i) => [s, a[i].price - res.closed]);
        const band = (a) => res.steps.map((s, i) => [s, a[i].price - res.closed - 1.96 * a[i].se, a[i].price - res.closed + 1.96 * a[i].se]);
        bChart.render({
          series: [
            { id: 'plain', label: 'plain', color: C.neg, dots: true, points: pts(res.plain), band: band(res.plain) },
            { id: 'bridge', label: 'Brownian bridge', color: C.accent, dots: true, points: pts(res.bridge), band: band(res.bridge) },
          ],
          guides: [{ label: '0', points: [[res.steps[0], 0], [res.steps[res.steps.length - 1], 0]] }],
        });
      },
      onError: (m) => bBusy.done(`<span class="bad">${m}</span>`),
    });
  }

  function discrete(p) {
    const bp = barrierOf(p, BR.type, 'continuous');
    const nDay = dailyDates(p);
    const ns = [...new Set([5, 10, 20, 50, nDay, 200, 500])].sort((a, b) => a - b);
    const k = keyOf(bp, ns);
    if (k === dKey) return;
    dKey = k;
    if (knockedOut(bp)) {
      dChart.render({ series: [], message: 'S is beyond the barrier: the option is knocked out.' });
      dNote.textContent = '';
      return;
    }
    // At the Reference case and the default H, the file's references (PDE, M = 4000).
    let reference = null;
    if (atReference(bp) && bp.barrier.H === H_DEFAULT[BR.type]) {
      const b = EXO.barriers.find((x) => x.dir === BR.type);
      const rows = ns.map((n) => b.discrete.find((x) => x.n === n));
      if (rows.every(Boolean)) reference = rows.map((x) => x.price);
    }
    dBusy.start('computing the discrete prices');
    runJob('barrier-discrete', 'barrierDiscrete', { p: bp, ns, reference }, {
      onResult: (res, ms) => {
        dBusy.done(`Knock-out price with the barrier checked on n equally spaced dates: the discrete reference (${reference ? 'file, PDE M = 4000' : 'PDE, M = 1500'}), Monte Carlo on exactly n dates (${res.N.toLocaleString('en-US')} paths, the vanilla call as control variate, 95% band), the Broadie-Glasserman-Kou shifted closed form, and the continuous closed form ${fmt(res.closed, 4)}. Daily monitoring is n = ${nDay} (${(ms / 1000).toFixed(1)} s).`);
        const r = res.rows;
        dChart.render({
          series: [
            { id: 'ref', label: 'discrete reference', color: C.ink, dots: true, points: r.map((x) => [x.n, x.reference]) },
            { id: 'mc', label: 'Monte Carlo, n dates', color: C.accent, noLine: true, dots: true, points: r.map((x) => [x.n, x.mc]), band: r.map((x) => [x.n, x.mc - 1.96 * x.se, x.mc + 1.96 * x.se]) },
            { id: 'bgk', label: 'BGK shift', color: C.neg, dash: '5 4', points: r.map((x) => [x.n, x.bgk]) },
            { id: 'cont', label: 'continuous', color: GREY, dash: '2 3', points: [[r[0].n, res.closed], [r[r.length - 1].n, res.closed]] },
          ],
        });
      },
      onError: (m) => dBusy.done(`<span class="bad">${m}</span>`),
    });
  }

  function gamma(p) {
    const bp = barrierOf(p, 'up', 'continuous');
    const Hu = bp.barrier.H;
    const lo = 0.8 * p.K;
    if (!(Hu > lo + 1)) {
      gChart.render({ series: [], message: `H = ${Hu} is below 0.8K: no range to show.` });
      gNote.textContent = '';
      return;
    }
    const S = lin(lo, Hu, 161).filter((s) => s < Hu);
    const taus = [p.T, Math.min(7 * DAY, p.T)];
    const res = solveBarrierPDE({ ...bp, S: Math.min(Math.max(p.S, lo), Hu - 1e-6) }, { M: 400, N: 200, display: { S, tau: taus } });
    const nx = S.length;
    const pde = (j) => S.map((s, i) => [s, res.surface.gamma[j * nx + i]]);
    const cf = (tau) => S.map((s) => [s, barrierGreeks('call', s, p.K, Hu, tau, p.sigma, p.r, 'up', 'out').gamma]);
    gNote.textContent = `Up-and-out call with H = ${Hu} (continuous), Γ from S = 0.8K to H: PDE (M = ${res.mUsed}, N = ${res.nUsed}) against the closed form, at τ = T and τ = ${fmt(days(taus[1]), 0)} days.`;
    gChart.render({
      series: [
        { id: 'pT', label: 'PDE, τ = T', color: C.accent, points: pde(0) },
        { id: 'cT', label: 'closed form, τ = T', color: C.ink, dash: '5 4', points: cf(taus[0]) },
        { id: 'p7', label: `PDE, τ = ${fmt(days(taus[1]), 0)} d`, color: C.neg, points: pde(1) },
        { id: 'c7', label: `closed form, τ = ${fmt(days(taus[1]), 0)} d`, color: C.muted, dash: '5 4', points: cf(taus[1]) },
      ],
      guides: [{ label: '0', points: [[lo, 0], [Hu, 0]] }],
    });
  }

  const sec = {
    tier1(p) {
      surfaces(p);
      gamma(p);
    },
    tier2(p, coarse) {
      if (!coarse) launch(p);
    },
  };
  return addSection(sec, q1('#barriers'));
}

// ---------------------------------------------------------------------------
// 03 Asian options: the arithmetic average on n dates, the geometric average as control and as
// closed-form benchmark.

const AS = { type: 'call', n: 50, logN: 5, seed: 7, antithetic: false, control: true, elapsed: 75 };
const nOf = (logN) => Math.round(10 ** logN);
const asianOf = (p) => ({ ...p, type: AS.type, style: 'european' });
// The arithmetic reference from the file (Reference case, n = 50).
const fileAsian = (p) => {
  if (!atReference(p) || AS.n !== EXO.asian.dates) return null;
  return EXO.asian.reference.find((x) => x.type === AS.type) || null;
};

function asianSection() {
  const ctlHost = mountOf('asians-controls');
  const ctl = el('div', 'section-ctl');
  ctlHost.appendChild(ctl);
  const changed = () => sectionChanged(sec);
  const chipsRow = el('div', 'ctl-chips');
  const typeChips = radio([
    ['call', 'Call', 'pays (A − K)+, A the arithmetic average of S on the n dates'],
    ['put', 'Put', 'pays (K − A)+'],
  ], () => AS.type, (v) => {
    AS.type = v;
    changed();
  });
  const toggle = (label, key, title) => {
    const c = chip(label, AS[key], () => {
      AS[key] = !AS[key];
      setOn(c, AS[key]);
      changed();
    });
    c.title = title;
    return c;
  };
  chipsRow.append(
    group('Option', typeChips),
    group('Estimator', [
      toggle('antithetic', 'antithetic', 'antithetic variates: each path drawn with its mirror (normals −Z)'),
      toggle('geometric control', 'control', 'the geometric average option as control variate: its price is known exactly'),
    ]),
  );
  chipsRow.firstChild.style.marginLeft = '0';
  ctl.appendChild(chipsRow);
  const row = controlRow(ctl, [
    { key: 'n', label: 'n', title: 'number of averaging dates, T/n, 2T/n, ..., T', min: 2, max: 250, step: 1 },
    { key: 'logN', label: 'log₁₀ N', title: 'number of payoffs, on a log scale (3 is 1,000, 6 is 1,000,000)', min: 3, max: 6, step: 0.25 },
    { key: 'seed', label: 'seed', title: 'seed of the random number generator', min: 1, max: 100, step: 1 },
  ], AS, changed);
  row.row.style.setProperty('--cols', 3);

  // Panel 1: Monte Carlo with and without the control, and the efficiency table.
  const mHost = mountOf('asians-mc');
  const refLine = statusLine(mHost);
  const refBusy = busyLine(refLine);
  chartTitle(mHost, 'Convergence');
  const cNote = chartNote(mHost);
  const cBusy = busyLine(cNote);
  const conv = lineChart(mHost, { height: 300, xLabel: 'N', yLabel: 'price', xLog: true, valueFormat: (v) => fmt(v, 4) });
  chartTitle(mHost, 'Variance reduction');
  const vNote = chartNote(mHost);
  const vTable = mHost.appendChild(el('div'));
  let mKey = null;
  let rKey = null;
  let ref = null; // {key, price, se, label}
  let mcRes = null;

  // Panel 2: Turnbull-Wakeman.
  const tHost = mountOf('asians-tw');
  const twLine = statusLine(tHost);
  const twNote = chartNote(tHost);
  const twPanel = tHost.appendChild(el('div', 'panel wide'));

  // Panel 2b: the price during the life, a surface over today's spot and the average so far
  // (Turnbull-Wakeman on the dates left with the adjusted strike, live).
  const lHost = mountOf('asians-life');
  const lCtl = el('div', 'section-ctl');
  lHost.appendChild(lCtl);
  controlRow(lCtl, [
    { key: 'elapsed', label: 'dates passed', title: 'share of the n averaging dates already fixed; the average so far A is on the second axis', min: 5, max: 95, step: 5, unit: '%' },
  ], AS, () => drawLife(P())).row.style.setProperty('--cols', 3);
  const lLine = statusLine(lHost);
  const lNote = chartNote(lHost);
  const lPanel = lHost.appendChild(el('div', 'panel wide'));
  let lSurf = null;
  let lKey = null;

  // Panel 3: the geometric average against n.
  const gHost = mountOf('asians-geometric');
  const gNote = chartNote(gHost);
  const gBusy = busyLine(gNote);
  const gChart = lineChart(gHost, { height: 300, xLabel: 'n', yLabel: 'price', xLog: true, valueFormat: (v) => fmt(v, 4) });
  let gKey = null;

  // Panel 4: why trees break.
  const dHost = mountOf('asians-trees');
  const dNote = chartNote(dHost);
  const dChart = lineChart(dHost, { height: 300, xLabel: 'N', yLabel: 'count', yLog: true, valueFormat: (v) => d3fmt(v) });

  function drawConv() {
    if (!mcRes) return;
    const c = mcRes.conv;
    const series = [
      { id: 'plain', label: 'plain', color: C.neg, dots: true, points: c.N.map((n, i) => [n, c.plain[i].price]), band: c.N.map((n, i) => [n, c.plain[i].price - 1.96 * c.plain[i].se, c.plain[i].price + 1.96 * c.plain[i].se]) },
    ];
    if (AS.control) series.push({ id: 'control', label: 'geometric control', color: C.accent, dots: true, points: c.N.map((n, i) => [n, c.control[i].price]), band: c.N.map((n, i) => [n, c.control[i].price - 1.96 * c.control[i].se, c.control[i].price + 1.96 * c.control[i].se]) });
    if (ref && Number.isFinite(ref.price)) series.push({ id: 'ref', label: 'reference', color: C.ink, dash: '5 4', points: [[c.N[0], ref.price], [c.N[c.N.length - 1], ref.price]] });
    conv.render({ series });
  }
  function drawTW(p) {
    const q = asianOf(p);
    const tw = turnbullWakeman(q, AS.n);
    const mc = ref && Number.isFinite(ref.price) ? ref : null;
    twLine.innerHTML = `<span class="lab">Turnbull-Wakeman</span> ${fmt(tw, 4)} · <span class="lab">Monte Carlo with the geometric control</span> ${mc ? `${fmt(mc.price, 4)} ± ${fmt(1.96 * mc.se, 5)}` : 'computing…'} <span class="muted">(${AS.type}, n = ${AS.n}, at the bar's model)</span>${mc ? ` · <span class="lab">difference</span> ${fmt(tw - mc.price, 4)}` : ''}`;
  }

  function drawLife(p) {
    const q = asianOf(p);
    const n = AS.n;
    const m = Math.min(n - 1, Math.max(1, Math.round((AS.elapsed / 100) * n)));
    const Ss = lin(0.6 * q.K, 1.4 * q.K, 41);
    const As = lin(0.6 * q.K, 1.6 * q.K, 31);
    const z = new Float64Array(Ss.length * As.length);
    As.forEach((A, j) => Ss.forEach((S, i) => {
      z[j * Ss.length + i] = turnbullWakemanSeasoned({ ...q, S }, n, m, A);
    }));
    // Above A = nK/m the adjusted strike is negative: the call is in the money for sure.
    const aSure = (n * q.K) / m;
    const lines = aSure <= As[As.length - 1] ? [{ points: Ss.map((S) => [S, aSure, turnbullWakemanSeasoned({ ...q, S }, n, m, aSure)]), style: 'boundary' }] : [];
    const left = (q.T * (n - m)) / n;
    const atK = turnbullWakemanSeasoned({ ...q, S: q.K }, n, m, q.K);
    lLine.innerHTML = `<span class="lab">at S = A = K</span> ${fmt(atK, 4)} · <span class="lab">the same option before any date</span> ${fmt(turnbullWakeman({ ...q, S: q.K }, n), 4)} <span class="muted">(${q.type}, ${m} of ${n} dates passed, ${fmt(left / DAY, 0)} days left, Turnbull-Wakeman)</span>`;
    lNote.textContent = q.type === 'call'
      ? `The price depends on two states, today's spot S and the average so far A. ${aSure <= As[As.length - 1] ? `Above A = ${fmt(aSure, 1)} (black line) the adjusted strike K* is negative: the call cannot finish out of the money and its price is linear in S and A.` : `The line where the call becomes certain to finish in the money, A = ${fmt(aSure, 1)}, lies above the grid: pass more dates to see it.`} Pass more dates and the surface tilts towards A: the fixings already made weigh more than the spot.`
      : `The price depends on two states, today's spot S and the average so far A. ${aSure <= As[As.length - 1] ? `Above A = ${fmt(aSure, 1)} (black line) the put is worthless: the average cannot fall back below K.` : ''} Pass more dates and the surface tilts towards A: the fixings already made weigh more than the spot.`;
    const key = keyOf(n, m, q.K);
    if (!lSurf || key !== lKey) {
      lKey = key;
      lPanel.replaceChildren();
      lSurf = surface3d(lPanel, {
        x: Ss, y: As, z, lines, mode: 'value', xLabel: 'S', yLabel: 'A so far', zLabel: 'price',
        readout: (S, A, v) => ({ head: `S ${fmt(S, 1)} · A ${fmt(A, 1)}`, rows: [['price', fmt(v, 4)], ['K*', fmt((n * q.K - m * A) / (n - m), 2)]] }),
      });
    } else lSurf.update({ z, lines });
  }

  function launch(p) {
    const q = asianOf(p);
    // The reference: the file at the Reference case and n = 50, else 1e6 paths in the worker.
    const rk = keyOf(q, AS.n);
    if (rk !== rKey) {
      rKey = rk;
      const f = fileAsian(q);
      if (f) {
        ref = { price: f.price, se: f.se, label: `reference (file, ${f.paths.toLocaleString('en-US')} paths with the geometric control)` };
        refLine.innerHTML = `<span class="lab">${ref.label}</span> ${fmt(ref.price, 4)} ± ${fmt(1.96 * ref.se, 5)}`;
        drawConv();
        drawTW(p);
      } else {
        ref = null;
        refBusy.start('computing the reference (1,000,000 paths with the geometric control)');
        runJob('asian-ref', 'asianReference', { p: q, dates: AS.n }, {
          onResult: (res, ms) => {
            ref = { price: res.price, se: res.se, label: 'reference (1,000,000 paths with the geometric control)' };
            refBusy.done(`<span class="lab">${ref.label}</span> ${fmt(ref.price, 4)} ± ${fmt(1.96 * ref.se, 5)} <span class="muted">(${(ms / 1000).toFixed(1)} s)</span>`);
            drawConv();
            drawTW(P());
          },
          onError: (m) => refBusy.done(`<span class="bad">${m}</span>`),
        });
      }
    }
    // Running estimates and the efficiency table.
    const mk = keyOf(q, AS.n, AS.logN, AS.seed, AS.antithetic);
    if (mk !== mKey) {
      mKey = mk;
      cBusy.start('simulating');
      vNote.textContent = '';
      runJob('asian-mc', 'asianMC', { p: q, opts: { Nmax: nOf(AS.logN), seed: AS.seed, dates: AS.n, antithetic: AS.antithetic } }, {
        onResult: (res, ms) => {
          mcRes = res;
          cBusy.done(`Running estimates of one run at N = 2^k with their 95% bands, plain and with the geometric control, on the same paths${AS.antithetic ? ' (antithetic)' : ''}; n = ${AS.n} dates (${(ms / 1000).toFixed(1)} s).`);
          drawConv();
          const base = res.runs[0];
          vNote.textContent = 'N = 100,000 payoffs each. Efficiency relative to plain = (variance × time of plain) / (variance × time), variance per payoff = se² × N.';
          vTable.innerHTML = `<div class="table-wrap"><table class="r2 r3 r4 r5 r6"><colgroup><col style="width: 22%"><col style="width: 16%"><col style="width: 16%"><col style="width: 18%"><col style="width: 12%"><col style="width: 16%"></colgroup><thead><tr><th>Estimator</th><th>Price</th><th>Std error</th><th>Variance per payoff</th><th>Time (ms)</th><th>Efficiency</th></tr></thead><tbody>${res.runs.map((r) => `<tr><td>${r.name}</td><td>${fmt(r.price, 4)}</td><td>${fmt(r.se, 5)}</td><td>${fmt(r.variancePerPayoff, 4)}</td><td>${fmt(r.ms, 0)}</td><td>${r.variancePerPayoff > 0 && base.variancePerPayoff > 0 ? fmt((base.variancePerPayoff * base.ms) / (r.variancePerPayoff * r.ms), 1) : '<span class="na" title="no payoff is positive: the variance is zero">n/a</span>'}</td></tr>`).join('')}</tbody></table></div>`;
        },
        onError: (m) => cBusy.done(`<span class="bad">${m}</span>`),
      });
    }
    // The geometric average against n.
    const gk = keyOf(q, AS.seed);
    if (gk !== gKey) {
      gKey = gk;
      gBusy.start('simulating 20,000 paths of 1,000 dates');
      runJob('asian-geo', 'geometricCheck', { p: q, opts: { N: 20000, seed: AS.seed } }, {
        onResult: (res, ms) => {
          const ns = [];
          for (let n = 2; n <= 1000; n = Math.max(n + 1, Math.round(n * 1.15))) ns.push(n);
          ns.push(1000);
          const cont = asianPrice(q.S, q.K, q.T, q.sigma, q.r, q.type);
          gBusy.done(`Geometric average ${q.type}: Monte Carlo (20,000 paths, the same paths read at every n, 95% band), the exact formula for n dates, and the continuous average ${fmt(cont, 4)} (${(ms / 1000).toFixed(1)} s).`);
          gChart.render({
            series: [
              { id: 'mc', label: 'Monte Carlo', color: C.accent, noLine: true, dots: true, points: res.n.map((n, i) => [n, res.price[i]]), band: res.n.map((n, i) => [n, res.price[i] - 1.96 * res.se[i], res.price[i] + 1.96 * res.se[i]]) },
              { id: 'exact', label: 'exact, n dates', color: C.ink, points: ns.map((n) => [n, geometricAsianDiscrete(q, n)]) },
              { id: 'cont', label: 'continuous', color: GREY, dash: '2 3', points: [[2, cont], [1000, cont]] },
            ],
          });
        },
        onError: (m) => gBusy.done(`<span class="bad">${m}</span>`),
      });
    }
  }

  // Precomputed: the Turnbull-Wakeman error surface and the distinct averages.
  function drawFiles() {
    if (!EXO) {
      twNote.textContent = 'exotics-reference.json is missing: run node scripts/price/build_reference.mjs.';
      return;
    }
    const t = EXO.turnbullWakeman;
    const err = t.tw.map((v, k) => v - t.reference[k]);
    twNote.textContent = `Turnbull-Wakeman minus the reference, call (the put's error is the same, by put-call parity). Fixed parameters: S = K = ${t.S}, r = ${fmt(100 * t.r, 0)}%, ${t.datesPerYear} dates a year; reference: Monte Carlo with the geometric control, ${t.paths.toLocaleString('en-US')} paths per point (largest standard error ${fmt(Math.max(...t.se), 4)}).`;
    surface3d(twPanel, {
      x: t.sigma.map((s) => 100 * s), y: t.T, z: err, mode: 'diverging', xLabel: 'σ (%)', yLabel: 'T (years)', zLabel: 'error',
      readout: (s, T, v) => ({ head: `σ ${fmt(s, 0)}% · T ${fmt(T, 2)} years`, rows: [['error', fmt(v, 4)]] }),
    });
    const d = EXO.distinctAverages;
    dNote.textContent = `A CRR tree with N steps has 2^N paths and N + 1 terminal prices, but almost as many distinct arithmetic averages as paths (${d.averages[d.N.length - 1].toLocaleString('en-US')} at N = ${d.N[d.N.length - 1]}).`;
    dChart.render({
      series: [
        { id: 'avg', label: 'distinct averages', color: C.neg, dots: true, points: d.N.map((n, i) => [n, d.averages[i]]) },
        { id: 'term', label: 'terminal prices, N + 1', color: C.accent, dots: true, points: d.N.map((n, i) => [n, d.terminal[i]]) },
        { id: 'paths', label: 'paths, 2^N', color: GREY, dash: '4 4', points: d.N.map((n) => [n, 2 ** n]) },
      ],
    });
  }
  drawFiles();

  const sec = {
    tier1(p) {
      drawTW(p);
      drawLife(p);
      drawConv(); // the control chip shows or hides a curve
    },
    tier2(p, coarse) {
      if (!coarse) launch(p);
    },
  };
  return addSection(sec, q1('#asians'));
}
const d3fmt = (v) => (Number.isFinite(v) ? Math.round(v).toLocaleString('en-US') : '–');

// ---------------------------------------------------------------------------
// Start.

async function start() {
  injectHeader();
  const main = q1('main.price');
  formulaBoxes(main);
  blockTabs(main);
  wrapDerivations(main);
  renderMath(main);
  toc(q1('.toc'), [
    ['what-works', '01', 'What works where'], ['barriers', '02', 'Barrier options'],
    ['asians', '03', 'Asian options'], ['in-practice', '04', 'In practice'],
  ].map(([id, n, label]) => ({ id, n, label })));
  EXO = await fetch(`${GEN}exotics-reference.json`).then((r) => r.json()).catch(() => null);
  bar(mountOf('bar'), { products: false, cases: CASES });
  whatWorksSection();
  barrierSection();
  asianSection();
  panelTabs(mountOf('asians-mc'));
  modelChanged();
  watchVisibility();
  window.__priceReady = true;
}

start();
