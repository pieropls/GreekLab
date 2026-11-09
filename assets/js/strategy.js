// Renders every strategy page from its content slots. The page (vanillas/<slug>.html or
// exotics/<slug>.html) holds content only, in the markup contract of docs/strategy-template.md:
//
//   <main class="strategy" data-slug="...">
//     <section data-slot="definition | payoff | price | after-plot | when | notes">
//     <script type="application/json" data-slot="exposure">[{greek, range, effect}]</script>
//     <article data-greek="<key>"> formula, paragraph, derivation </article>  (one per Greek)
//   </main>
//
// Exotic pages have, in addition, <section data-slot="who | replication | exposure-note">
// (who replaces when; exposure-note is a line under the exposure table), <script type="application/json" data-slot="termsheet">[[label, value], ...]</script>
// and <script type="application/json" data-slot="replica">{...}</script> (assets/js/replica.js).
//
// Everything else (header, tags, TOC, numbering, plot, exposure table, Greek tiles,
// replication) is built here, identically for every page of a section, from CATALOGUE and
// GREEKS. The <article> slots are not shown here: each tile links to greek.html (same
// folder), which reads its article from this same file. Elements with data-live="<name>"
// show a value computed from the current controls (LIVE_VALUES).

import { injectHeader, renderMath, toc, tagsHTML, wrapDerivations, fmt, DAYS_PER_YEAR } from './ui.js';
import { CATALOGUE, exposureSign, signOfTags, barrierLeg, barrierRegime, strategyPrice } from './legs.js';
import { GREEKS } from './greeks.js';
import { payoffChart, payoffState, replicationChart, greekTiles, tilesFrom, levelControls } from './charts.js';
import { autocallPanel, autocallReplication, autocallTags, deskCurve } from './autocall.js';

const VANILLA_SECTIONS = [
  { id: 'introduction', n: '01', label: 'Introduction' },
  { id: 'tradability', n: '02', label: 'Tradability' },
  { id: 'greeks', n: '03', label: 'Greeks' },
  { id: 'notes', n: '04', label: 'Practical notes' },
];
const EXOTIC_SECTIONS = [
  { id: 'product', n: '01', label: 'Product' },
  { id: 'payoff-price', n: '02', label: 'Payoff and price' },
  { id: 'replication', n: '03', label: 'Replication' },
  { id: 'greeks', n: '04', label: 'Greeks' },
  { id: 'notes', n: '05', label: 'Desk notes' },
];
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
const sectionHead = ({ id, n, label }) => {
  const s = el('section');
  s.id = id;
  s.appendChild(el('h2', null, `<span class="n">${n}</span>${label}`));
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
  document.title = `${entry.name} · GreekLab`;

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
  const slots = Object.fromEntries(['definition', 'payoff', 'price', 'after-plot', 'when', 'who', 'replication', 'exposure-note', 'notes'].map((k) => [k, take(k)]));
  const exposure = json('exposure', []);
  const termsheet = json('termsheet', null);
  const replica = json('replica', null);
  main.replaceChildren();

  // Header: name and tags (exotic pages: breadcrumb above the name).
  const exotic = entry.section === 'exotics';
  const head = el('header', 'strat-head');
  if (exotic) head.appendChild(el('nav', 'crumbs', `<a href="./">Exotics</a> / <a href="${entry.slug}.html" aria-current="page">${entry.name}</a>`));
  head.append(el('h1', null, entry.name), el('div', 'tags', tagsHTML(entry)));
  // A barrier's regime tag follows the controls.
  for (const t of head.querySelectorAll('.tag.kind')) if (t.textContent === 'regular' || t.textContent === 'reverse') t.dataset.live = 'regime';

  const plotMount = el('div', 'plot-mount');
  let exposureRows = [];
  const tiles = el('div', 'gtiles');
  const replicaMount = el('div', 'replica-mount');
  let sections;
  if (!exotic) {
    sections = VANILLA_SECTIONS;
    const intro = sectionHead(sections[0]);
    intro.append(
      heading('h3', 'Definition'), ...slots.definition,
      heading('h3', 'Payoff'), ...slots.payoff,
      heading('h3', 'Black-Scholes price'), ...slots.price,
      heading('h3', 'Plot'), plotMount, ...slots['after-plot'],
    );
    const trad = sectionHead(sections[1]);
    trad.append(heading('h3', 'When to use it'), ...slots.when, heading('h3', 'Greek exposure'), exposureTable(exposure, (k) => exposureSign(entry.strategy, k)));
    const greeksSec = sectionHead(sections[2]);
    greeksSec.append(tiles);
    const notes = sectionHead(sections[3]);
    notes.append(...slots.notes);
    main.append(head, intro, trad, greeksSec, notes);
  } else {
    sections = EXOTIC_SECTIONS.filter((s) => s.id !== 'replication' || replica || slots.replication.length);
    const product = sectionHead(EXOTIC_SECTIONS[0]);
    product.append(heading('h3', 'Definition'), ...slots.definition);
    if (termsheet) product.append(heading('h3', 'Term sheet'), termSheet(termsheet));
    product.append(heading('h3', 'Who uses it'), ...(slots.who.length ? slots.who : slots.when));
    const pp = sectionHead(EXOTIC_SECTIONS[1]);
    pp.append(heading('h3', 'Plot'), plotMount, heading('h3', 'Payoff'), ...slots.payoff, heading('h3', 'Price'), ...slots.price, ...slots['after-plot']);
    const repl = sections.includes(EXOTIC_SECTIONS[2]) ? sectionHead(EXOTIC_SECTIONS[2]) : null;
    repl?.append(...slots.replication, replicaMount);
    const greeksSec = sectionHead(EXOTIC_SECTIONS[3]);
    // An autocall's signs come from its Monte Carlo curves, once they are computed.
    const table = exposureTable(exposure, (k) => (entry.strategy.autocall ? null : exposureSign(entry.strategy, k)));
    table.dataset.exposure = '';
    greeksSec.append(heading('h3', 'Greek exposure'), table, ...slots['exposure-note'], heading('h3', 'Greek pages'), tiles);
    exposureRows = exposure;
    const notes = sectionHead(EXOTIC_SECTIONS[4]);
    notes.append(...slots.notes);
    main.append(head, product, pp, ...(repl ? [repl] : []), greeksSec, notes);
  }
  // Renumber the sections shown (an exotic page without a replication).
  sections.forEach((s, i) => {
    s.n = String(i + 1).padStart(2, '0');
    main.querySelector(`#${s.id} > h2 .n`).textContent = s.n;
  });
  wrapDerivations(main);
  renderMath(main);
  toc(nav, sections);

  // Charts, from the strategy object in CATALOGUE (legs and stock). On exotic pages the
  // payoff plot and the replication chart share their parameters.
  if (entry.strategy?.autocall) {
    // Autocalls: the payoff panel runs the Monte Carlo; its result fills the price, the
    // replication pieces, the exposure signs and the five tiles.
    const strategy = entry.strategy;
    const greeks = GREEKS.filter((g) => strategy.greeks.includes(g.key));
    const pieces = replica ? autocallReplication(replicaMount, { strategy, replica }) : null;
    autocallPanel(plotMount, {
      strategy,
      state: { sigma: 20, r: 4 },
      onResult: ({ curves, stats }) => {
        for (const n of document.querySelectorAll('[data-live="mc-price"]')) n.textContent = `${fmt(stats.value, 2)} ± ${fmt(stats.se, 2)}`;
        pieces?.(stats);
        const table = main.querySelector('[data-exposure]');
        const fresh = exposureTable(exposureRows, (k) => signOfTags(autocallTags(strategy.autocall, curves, k)));
        fresh.dataset.exposure = '';
        table.replaceWith(fresh);
        renderMath(fresh);
        tilesFrom(tiles, greeks, curves.spots, (g) => deskCurve(curves, g.key), (g) => `greek.html?s=${entry.slug}&g=${g.key}`);
      },
    });
  } else if (entry.strategy) {
    const strategy = entry.strategy;
    const lv = levelControls(strategy);
    const state = payoffState(lv, strategy);
    const views = [];
    const live = () => {
      const p = { S0: state.S0, sigma: state.sigma / 100, r: state.r / 100, T: state.T / DAYS_PER_YEAR };
      const strat = lv.build(state, p.T);
      for (const n of document.querySelectorAll('[data-live]')) if (LIVE_VALUES[n.dataset.live]) n.textContent = LIVE_VALUES[n.dataset.live](strat, p);
    };
    const changed = (src) => () => {
      for (const v of views) if (v !== src.view) {
        v.sync();
        v.render();
      }
      live();
    };
    const a = {};
    a.view = payoffChart(plotMount, { strategy, state, onChange: changed(a) });
    views.push(a.view);
    if (exotic && replica) {
      const b = {};
      b.view = replicationChart(replicaMount, { strategy, replica, state, onChange: changed(b) });
      views.push(b.view);
    }
    live();
    greekTiles(tiles, GREEKS, { strategy, href: (g) => `greek.html?s=${entry.slug}&g=${g.key}` });
  }
  main.classList.add('ready');
}

render();
