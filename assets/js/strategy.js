// Renders every strategy page from its content slots. The page (explore/<slug>.html)
// holds content only, in the markup contract of docs/fix-02.md, section 3.2:
//
//   <main class="strategy" data-slug="...">
//     <section data-slot="definition | payoff | price | after-plot | when | notes">
//     <script type="application/json" data-slot="exposure">[{greek, sign, range, effect}]</script>
//     <article data-greek="<key>"> formula, paragraph, derivation </article>  (one per Greek)
//   </main>
//
// Everything else (header, tags, TOC, numbering, plot, exposure table, Greeks grid,
// charts) is built here, identically for every strategy, from CATALOGUE and GREEKS.

import { injectHeader, renderMath, toc, tagsHTML } from './ui.js';
import { CATALOGUE, withParams, strategyGreeks } from './legs.js';
import { GREEKS } from './greeks.js';
import { payoffChart, greekGrid } from './charts.js';

const SECTIONS = [
  { id: 'introduction', n: '01', label: 'Introduction' },
  { id: 'tradability', n: '02', label: 'Tradability' },
  { id: 'greeks', n: '03', label: 'Greeks' },
  { id: 'notes', n: '04', label: 'Practical notes' },
];
// The exposure table lists the five first-order trading Greeks.
const EXPOSURE = ['delta', 'gamma', 'vega', 'theta', 'rho'];

function el(tag, cls, html) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html != null) n.innerHTML = html;
  return n;
}

const heading = (level, text) => el(level, null, text);
const sectionHead = ({ id, n, label }) => {
  const s = el('section');
  s.id = id;
  s.appendChild(el('h2', null, `<span class="n">${n}</span>${label}`));
  return s;
};

// Derivation bodies get a .body wrapper, so authors can write plain content after <summary>.
function wrapDerivations(root) {
  for (const d of root.querySelectorAll('details.derivation')) {
    if (d.querySelector(':scope > .body')) continue;
    const body = el('div', 'body');
    for (const n of [...d.childNodes]) if (n.nodeName !== 'SUMMARY') body.appendChild(n);
    d.appendChild(body);
  }
}

function exposureTable(rows) {
  const byGreek = new Map(rows.map((r) => [r.greek, r]));
  const body = EXPOSURE.filter((k) => byGreek.has(k)).map((k) => {
    const r = byGreek.get(k);
    const g = GREEKS.find((x) => x.key === k);
    const sign = r.sign === '+' ? '<span class="sign pos">+</span>' : r.sign ? '<span class="sign neg">−</span>' : '';
    return `<tr><td>${g.name}</td><td class="m">${sign}</td><td class="m">${r.range || ''}</td><td>${r.effect || ''}</td></tr>`;
  });
  return el('div', 'table-wrap', `<table><thead><tr><th>Greek</th><th>Sign</th><th>Range</th><th>Effect</th></tr></thead><tbody>${body.join('')}</tbody></table>`);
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
    const s = main.querySelector(`[data-slot="${name}"]`);
    if (!s) return [];
    s.remove();
    return [...s.childNodes];
  };
  const slots = Object.fromEntries(['definition', 'payoff', 'price', 'after-plot', 'when', 'notes'].map((k) => [k, take(k)]));
  const exposureJSON = main.querySelector('script[data-slot="exposure"]');
  const exposure = exposureJSON ? JSON.parse(exposureJSON.textContent || '[]') : [];
  exposureJSON?.remove();
  const articles = new Map([...main.querySelectorAll('article[data-greek]')].map((a) => [a.dataset.greek, a]));
  main.replaceChildren();

  // Header: name and tags only.
  const head = el('header', 'strat-head');
  head.append(el('h1', null, entry.name), el('div', 'tags', tagsHTML(entry)));

  // 01 Introduction.
  const intro = sectionHead(SECTIONS[0]);
  const plotMount = el('div', 'plot-mount');
  intro.append(
    heading('h3', 'Definition'), ...slots.definition,
    heading('h3', 'Payoff'), ...slots.payoff,
    heading('h3', 'Black-Scholes price'), ...slots.price,
    heading('h3', 'Plot'), plotMount, ...slots['after-plot'],
  );

  // 02 Tradability.
  const trad = sectionHead(SECTIONS[1]);
  trad.append(heading('h3', 'When to use it'), ...slots.when, heading('h3', 'Greek exposure'), exposureTable(exposure));

  // 03 Greeks: shared sticky controls, then one card per Greek in GREEKS order.
  const greeksSec = sectionHead(SECTIONS[2]);
  const controls = el('div', 'controls greek-controls');
  const grid = el('div', 'greek-grid');
  // Every card has the same five parts (heading, formula, text, chart, derivations),
  // so cards side by side line up row by row whatever the length of their text.
  const cards = GREEKS.map((g) => {
    const src = articles.get(g.key) || el('article');
    const formula = src.querySelector(':scope > .formula') || el('div', 'formula');
    const derivs = el('div', 'card-derivations');
    derivs.append(...src.querySelectorAll(':scope > details'));
    const text = el('div', 'card-text');
    text.append(...[...src.childNodes].filter((n) => n !== formula));
    const mount = el('div', 'card-chart');
    const card = el('article', 'greek-card');
    card.id = `greek-${g.key}`;
    card.append(el('h3', null, `${g.name}${g.symbol ? ` <span class="sym">$${g.symbol}$</span>` : ''}`), formula, text, mount, derivs);
    grid.appendChild(card);
    return { greek: g, mount };
  });
  greeksSec.append(controls, grid);

  // 04 Practical notes.
  const notes = sectionHead(SECTIONS[3]);
  notes.append(...slots.notes);

  main.append(head, intro, trad, greeksSec, notes);
  wrapDerivations(main);
  renderMath(main);
  toc(nav, SECTIONS);

  // Charts, from the legs in CATALOGUE, struck at K and dated at T (years).
  if (entry.legs) {
    const strategy = { name: entry.name, legs: entry.legs };
    const build = (p, T = p.T) => withParams(strategy, p.K, T);
    payoffChart(plotMount, { build });
    greekGrid(controls, cards, {
      greeksAt: (p, S, tau, sigma) => strategyGreeks(build(p, tau), S, sigma, p.r),
      strikes: (p) => [...new Set(build(p, 1).legs.map((L) => L.K))].sort((a, b) => a - b),
    });
  }
  main.classList.add('ready');
}

render();
