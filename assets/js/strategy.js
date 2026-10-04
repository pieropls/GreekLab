// Renders every strategy page from its content slots. The page (explore/<slug>.html)
// holds content only, in the markup contract of docs/strategy-template.md:
//
//   <main class="strategy" data-slug="...">
//     <section data-slot="definition | payoff | price | after-plot | when | notes">
//     <script type="application/json" data-slot="exposure">[{greek, range, effect}]</script>
//     <article data-greek="<key>"> formula, paragraph, derivation </article>  (one per Greek)
//   </main>
//
// Everything else (header, tags, TOC, numbering, plot, exposure table, Greek tiles)
// is built here, identically for every strategy, from CATALOGUE and GREEKS. The
// <article> slots are not shown here: each tile links to explore/greek.html, which
// reads its article from this same file.

import { injectHeader, renderMath, toc, tagsHTML, wrapDerivations } from './ui.js';
import { CATALOGUE, withParams, strategyGreeks, exposureSign } from './legs.js';
import { GREEKS } from './greeks.js';
import { payoffChart, greekTiles } from './charts.js';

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

// Greek exposure table. Sign is computed from the legs by the exposure classifier
// '+' or '−' when constant, a deep exception ('− · + deep ITM'), or the zones ('+ OTM / − ITM').
// Range and Effect are authored in the exposure JSON.
const SIGN = { '+': '<span class="sign pos">+</span>', '−': '<span class="sign neg">−</span>', '±': '<span class="sign mixed">±</span>' };
function exposureTable(rows, strategy) {
  const byGreek = new Map(rows.map((r) => [r.greek, r]));
  const body = EXPOSURE.filter((k) => byGreek.has(k)).map((k) => {
    const r = byGreek.get(k);
    const g = GREEKS.find((x) => x.key === k);
    const es = strategy ? exposureSign(strategy, k) : null;
    const sign = es ? es.parts.map((z) => SIGN[z.sign] + (z.zone ? ` ${z.zone}` : '')).join(es.sep) : '';
    return `<tr><td>${g.name}</td><td class="m">${sign}</td><td class="m">${r.range || ''}</td><td>${r.effect || ''}</td></tr>`;
  });
  return el('div', 'table-wrap',
    '<table class="c2 c3"><colgroup><col style="width: 16%"><col style="width: 18%"><col style="width: 22%"><col style="width: 44%"></colgroup>' +
    `<thead><tr><th>Greek</th><th>Sign</th><th>Range</th><th>Effect</th></tr></thead><tbody>${body.join('')}</tbody></table>`);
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
  const legs = entry.legs ? { name: entry.name, legs: entry.legs } : null;
  trad.append(heading('h3', 'When to use it'), ...slots.when, heading('h3', 'Greek exposure'), exposureTable(exposure, legs));

  // 03 Greeks: one tile per Greek in GREEKS order, each linking to its Greek page.
  const greeksSec = sectionHead(SECTIONS[2]);
  const tiles = el('div', 'gtiles');
  greeksSec.append(tiles);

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
    greekTiles(tiles, GREEKS, {
      greeksAt: (p, S, tau, sigma) => strategyGreeks(build(p, tau), S, sigma, p.r),
      href: (g) => `greek.html?s=${entry.slug}&g=${g.key}`,
    });
  }
  main.classList.add('ready');
}

render();
