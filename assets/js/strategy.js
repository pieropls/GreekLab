// Renders every strategy page, vanilla or exotic, from its content slots, in one layout.
// The page (vanillas/<slug>.html or exotics/<slug>.html) holds content only, in the markup
// contract of docs/strategy-template.md:
//
//   <main class="strategy" data-slug="...">
//     <section data-slot="definition | payoff | price | after-plot | when | exposure-note |
//                         replication | notes">
//     <script type="application/json" data-slot="exposure">[{greek, range, effect}]</script>
//     <script type="application/json" data-slot="termsheet">[[label, value], ...]</script>
//     <script type="application/json" data-slot="replica">{...}</script>
//     <article data-greek="<key>"> formula, paragraph, derivation </article>  (one per Greek)
//   </main>
//
// Everything else (breadcrumb, header, tags, TOC, numbering, plot, exposure table, Greek
// tiles, replication chart) is built here, identically for every page, from CATALOGUE and
// GREEKS. Pages differ only by the slots present (term sheet, replication, exposure note)
// and by their strategy object (an autocall, a barrier). The <article> slots are not shown here: each tile links to greek.html (same
// folder), which reads its article from this same file. Elements with data-live="<name>"
// show a value computed from the current controls (LIVE_VALUES).

import { injectHeader, renderMath, toc, tagsHTML, wrapDerivations, fmt, DAYS_PER_YEAR } from './ui.js';
import { CATALOGUE, exposureSign, signOfTags, barrierLeg, barrierRegime, strategyPrice } from './legs.js';
import { GREEKS } from './greeks.js';
import { payoffChart, payoffState, replicationChart, greekTiles, tilesFrom, levelControls } from './charts.js';
import { autocallPanel, autocallTags, deskCurve } from './autocall.js';
import { UNDERLYINGS } from './trade-underlyings.js';

// The vanilla pages whose strategy the Trade guide runs: slug to the guide's query, which
// opens on that template's result. Every other page has no backtest link.
const BACKTEST = {
  'short-put': 't=put-write',
  'short-strangle': 't=short-strangle',
  'short-straddle': 't=short-straddle',
  'short-put-spread': 't=put-spread-sale',
  'covered-call': 't=buy-write',
  'collar': 't=collar',
  'long-put': 't=tail-hedge',
  'long-put-spread': 't=put-spread',
  'long-call-spread': 't=call-spread',
  'risk-reversal': 't=risk-reversal',
  'long-straddle': 't=buy-vol&h=0',
};

// The sections of every page, numbered in the order shown (Replication only on pages with a
// replication slot).
const SECTIONS = [
  { id: 'introduction', label: 'Introduction' },
  { id: 'tradability', label: 'Tradability' },
  { id: 'greeks', label: 'Greeks' },
  { id: 'replication', label: 'Replication' },
  { id: 'notes', label: 'Practical notes' },
];
const SECTION_NAMES = { vanillas: 'Vanillas', exotics: 'Exotics' };
// The exposure table lists the five first-order trading Greeks.
const EXPOSURE = ['delta', 'gamma', 'vega', 'theta', 'rho'];

// Values computed from the strategy at the current controls (p = {S0, sigma, r, T}, in
// decimals and years), for data-live elements. The fair coupon of a note: the coupon that
// makes it worth its notional at issue, c* = (100 - options) e^{rT} - 100, options the
// value of its option legs.
const LIVE_VALUES = {
  regime: (strat) => (barrierLeg(strat) ? barrierRegime(barrierLeg(strat)) : ''),
  'fair-coupon': (strat, p) => {
    const bonds = strat.legs.filter((L) => L.type === 'bond').reduce((v, L) => v + L.side * L.qty * L.face * Math.exp(-p.r * L.T), 0);
    const options = strategyPrice(strat, p.S0, p.sigma, p.r, 0) - bonds;
    return `fair coupon ${fmt((strat.notional - options) * Math.exp(p.r * p.T) - strat.notional, 2)}%`;
  },
};

function el(tag, cls, html) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html != null) n.innerHTML = html;
  return n;
}
const escapeHTML = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');

const heading = (level, text) => el(level, null, text);
const sectionHead = ({ id, label }) => {
  const s = el('section');
  s.id = id;
  s.appendChild(el('h2', null, `<span class="n"></span>${label}`));
  return s;
};

// Greek exposure table. Sign is computed from the strategy by the exposure classifier:
// '+' or '−' when constant, a deep exception ('− · + deep ITM'), or the zones ('+ OTM / − ITM').
// Range and Effect are authored in the exposure JSON; with no Range in any row (Monte Carlo
// pages) the column is left out.
const SIGN = { '+': '<span class="sign pos">+</span>', '−': '<span class="sign neg">−</span>', '±': '<span class="sign mixed">±</span>', 0: '<span class="sign mixed">0</span>' };
// signOf(key) gives the Sign cell's parts ({parts, sep}), or null while unknown.
function exposureTable(rows, signOf) {
  const byGreek = new Map(rows.map((r) => [r.greek, r]));
  const ranged = rows.some((r) => r.range);
  const body = EXPOSURE.filter((k) => byGreek.has(k)).map((k) => {
    const r = byGreek.get(k);
    const g = GREEKS.find((x) => x.key === k);
    const es = signOf(k);
    const sign = es ? es.parts.map((z) => SIGN[z.sign] + (z.zone ? ` ${z.zone}` : '')).join(es.sep) : '';
    return `<tr><td>${g.name}</td><td class="m">${sign}</td>${ranged ? `<td class="m">${r.range || ''}</td>` : ''}<td>${r.effect || ''}</td></tr>`;
  });
  const cols = ranged ? [16, 18, 22, 44] : [16, 24, 60];
  return el('div', 'table-wrap',
    `<table class="c2${ranged ? ' c3' : ''}"><colgroup>${cols.map((w) => `<col style="width: ${w}%">`).join('')}</colgroup>` +
    `<thead><tr><th>Greek</th><th>Sign</th>${ranged ? '<th>Range</th>' : ''}<th>Effect</th></tr></thead><tbody>${body.join('')}</tbody></table>`);
}

// Term sheet: two columns, no header. A value may hold {name}, a live value; S_T is
// written with a subscript, ^+ as a superscript.
function termSheet(rows) {
  const cell = (v) => escapeHTML(v).replace(/\{([a-z-]+)\}/g, '<span data-live="$1"></span>').replace(/\b([A-Za-z])_([A-Za-z0-9]+)\b/g, '$1<sub>$2</sub>').replace(/\^\+/g, '<sup>+</sup>');
  return el('div', 'table-wrap',
    '<table class="termsheet"><colgroup><col style="width: 28%"><col style="width: 72%"></colgroup><tbody>' +
    rows.map(([label, value]) => `<tr><td>${escapeHTML(label)}</td><td>${cell(value)}</td></tr>`).join('') + '</tbody></table>');
}

function render() {
  injectHeader();
  const main = document.querySelector('main.strategy');
  const entry = CATALOGUE.find((e) => e.slug === main.dataset.slug);

  // Page shell: TOC on the left, content column on the right.
  const shell = el('div', 'container doc');
  const nav = el('nav', 'toc');
  nav.setAttribute('aria-label', 'On this page');
  main.before(shell);
  shell.append(nav, main);
  main.classList.add('doc-main');

  if (!entry) {
    main.innerHTML = `<p class="missing">No CATALOGUE entry for slug "${main.dataset.slug}". Add one in assets/js/legs.js.</p>`;
    main.classList.add('ready');
    return;
  }
  document.title = `${entry.name} · ${SECTION_NAMES[entry.section]} · GreekLab`;

  // Take the content out of the slots.
  const take = (name) => {
    const s = main.querySelector(`section[data-slot="${name}"]`);
    if (!s) return [];
    s.remove();
    return [...s.childNodes];
  };
  const json = (name, empty) => {
    const s = main.querySelector(`script[data-slot="${name}"]`);
    s?.remove();
    return s ? JSON.parse(s.textContent || 'null') ?? empty : empty;
  };
  const slots = Object.fromEntries(['definition', 'payoff', 'price', 'after-plot', 'when', 'replication', 'exposure-note', 'notes'].map((k) => [k, take(k)]));
  const exposure = json('exposure', []);
  const termsheet = json('termsheet', null);
  const replica = json('replica', null);
  main.replaceChildren();

  // Header: breadcrumb, name and tags.
  const strategy = entry.strategy;
  const head = el('header', 'strat-head');
  // A vanilla page with a matching Trade guide template links to that template's result,
  // at the right end of the row (BACKTEST).
  const query = entry.section === 'vanillas' && BACKTEST[entry.slug];
  const backtest = query ? `<a class="crumb-side" href="../trade/guide.html?${query}">Backtest on ${UNDERLYINGS.find((u) => u.live).label} →</a>` : '';
  head.appendChild(el('nav', 'crumbs', `${backtest}<a href="./">${SECTION_NAMES[entry.section]}</a> / <a href="${entry.slug}.html" aria-current="page">${entry.name}</a>`));
  head.append(el('h1', null, entry.name), el('div', 'tags', tagsHTML(entry)));
  // A barrier's regime tag follows the controls.
  for (const t of head.querySelectorAll('.tag.kind')) if (t.textContent === 'regular' || t.textContent === 'reverse') t.dataset.live = 'regime';

  const plotMount = el('div', 'plot-mount');
  const tiles = el('div', 'gtiles');
  const replicaMount = el('div', 'replica-mount');
  const hasReplication = !!(replica || slots.replication.length);
  const sections = SECTIONS.filter((x) => x.id !== 'replication' || hasReplication);
  const part = Object.fromEntries(sections.map((x) => [x.id, sectionHead(x)]));

  // 01 Introduction: Definition, Term sheet (if any), Payoff, the price, Plot.
  part.introduction.append(heading('h3', 'Definition'), ...slots.definition);
  if (termsheet) part.introduction.append(heading('h3', 'Term sheet'), termSheet(termsheet));
  part.introduction.append(
    heading('h3', 'Payoff'), ...slots.payoff,
    heading('h3', strategy?.autocall ? 'Monte Carlo price' : 'Black-Scholes price'), ...slots.price,
    heading('h3', 'Plot'), plotMount, ...slots['after-plot'],
  );
  // 02 Tradability: When to use it, Greek exposure. An autocall's signs come from its Monte
  // Carlo curves, once they are computed.
  const table = exposureTable(exposure, (k) => (strategy && !strategy.autocall ? exposureSign(strategy, k) : null));
  table.dataset.exposure = '';
  part.tradability.append(heading('h3', 'When to use it'), ...slots.when, heading('h3', 'Greek exposure'), table, ...slots['exposure-note']);
  // 03 Greeks: one tile per Greek, each linking to its Greek page.
  part.greeks.append(tiles);
  // 04 Replication (if any), then Practical notes.
  part.replication?.append(...slots.replication, replicaMount);
  part.notes.append(...slots.notes);
  main.append(head, ...sections.map((x) => part[x.id]));
  sections.forEach((x, k) => {
    x.n = String(k + 1).padStart(2, '0');
    part[x.id].querySelector('h2 .n').textContent = x.n;
  });
  wrapDerivations(main);
  renderMath(main);
  toc(nav, sections);

  // Charts, from the strategy object in CATALOGUE (legs and stock). The replication chart
  // has a fixed market of its own; on a short page it is the long twin's (replica.of).
  if (replica) replicationChart(replicaMount, { strategy: replica.of ? CATALOGUE.find((e) => e.slug === replica.of).strategy : strategy, replica });
  if (strategy?.autocall) {
    // Autocalls: the payoff panel runs the Monte Carlo; its result fills the price, the
    // exposure signs and the five tiles.
    const greeks = GREEKS.filter((g) => strategy.greeks.includes(g.key));
    autocallPanel(plotMount, {
      strategy,
      state: { sigma: 20, r: 4 },
      onResult: ({ curves, stats }) => {
        for (const n of document.querySelectorAll('[data-live="mc-price"]')) n.textContent = `${fmt(stats.value, 2)} ± ${fmt(stats.se, 2)}`;
        const table = main.querySelector('[data-exposure]');
        const fresh = exposureTable(exposure, (k) => signOfTags(autocallTags(strategy.autocall, curves, k)));
        fresh.dataset.exposure = '';
        table.replaceWith(fresh);
        renderMath(fresh);
        tilesFrom(tiles, greeks, curves.spots, (g) => deskCurve(curves, g.key), (g) => `greek.html?s=${entry.slug}&g=${g.key}`);
      },
    });
  } else if (strategy) {
    const lv = levelControls(strategy);
    const state = payoffState(lv, strategy);
    const live = () => {
      const p = { S0: state.S0, sigma: state.sigma / 100, r: state.r / 100, T: state.T / DAYS_PER_YEAR };
      const strat = lv.build(state, p.T);
      for (const n of document.querySelectorAll('[data-live]')) if (LIVE_VALUES[n.dataset.live]) n.textContent = LIVE_VALUES[n.dataset.live](strat, p);
    };
    payoffChart(plotMount, { strategy, state, onChange: live });
    live();
    greekTiles(tiles, GREEKS, { strategy, href: (g) => `greek.html?s=${entry.slug}&g=${g.key}` });
  }
  main.classList.add('ready');
}

render();
