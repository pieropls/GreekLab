// Renders one Greek of one page: <section>/greek.html?s=<slug>&g=<greek>, section vanillas
// or exotics. One renderer for every page and every Greek. The content (closed form,
// paragraph, derivation) is the <article data-greek> slot of <section>/<slug>.html,
// fetched at load: the page file stays the single source. Chart parameters
// live in the URL (&K= or &K1=…&K4=, &H= for a barrier, &sigma=&r=&m=), so they persist
// from one Greek to the next.

import { injectHeader, renderMath, formulaBox } from './ui.js';
import { CATALOGUE, exposureTags } from './legs.js';
import { GREEKS as ALL_GREEKS } from './greeks.js';
import { greekChart, levelControls, orderStrikes, maturitiesOf, defaultMaturities } from './charts.js';
import { autocallGreekChart, autocallTags } from './autocall.js';

const DEFAULTS = { sigma: 20, r: 4 };
const SECTION_NAMES = { vanillas: 'Vanillas', exotics: 'Exotics' };
const LIMITS = { sigma: [5, 80], r: [0, 10] };

// One level parameter per distinct strike of the reference legs (K, or K1 … K4), kept in
// increasing order, plus H for a barrier, each inside its control's range and defaulting
// to the reference level.
function readState(q, lv, strategy) {
  const num = (k, lim, def) => {
    const v = parseFloat(q.get(k));
    return Number.isFinite(v) ? Math.min(lim[1], Math.max(lim[0], v)) : def;
  };
  const spec = (k) => lv.specs.find((sp) => sp.key === k);
  const st = Object.fromEntries(lv.params.map((k) => [k, num(k, [spec(k).min, spec(k).max], lv.defaults[k])]));
  if (lv.order.length) orderStrikes(st, lv.order, lv.order[0]);
  const ids = (q.get('m') || '').split(',').filter((id) => maturitiesOf(strategy).some((m) => m.id === id));
  return { ...st, sigma: num('sigma', LIMITS.sigma, DEFAULTS.sigma), r: num('r', LIMITS.r, DEFAULTS.r), on: new Set(ids.length ? ids : defaultMaturities(strategy)) };
}

function el(tag, cls, html) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html != null) n.innerHTML = html;
  return n;
}

const title = (g) => `${g.name}${g.symbol ? ` <span class="sym">$${g.symbol}$</span>` : ''}`;
// Greek list label: the symbol, or the name for Greeks without one.
const short = (g) => (g.symbol ? `$${g.symbol}$` : g.name.toLowerCase());
// The definition as an inline slash fraction for the chip: \frac{a}{b} becomes a/b.
const inlineFraction = (t) => t.replace(/^\\frac\{(.*)\}\{(.*)\}$/, '$1/$2');

async function render() {
  injectHeader();
  const main = document.querySelector('main.greek-page');
  const q = new URLSearchParams(location.search);
  const slug = q.get('s') || '';
  const key = q.get('g') || '';
  // The folder of this page: a page is found only in its own section.
  const folder = location.pathname.split('/').at(-2);
  const entry = /^[a-z0-9-]+$/.test(slug) ? CATALOGUE.find((e) => e.slug === slug && e.live && e.section === folder) : null;
  // The Greeks of the page: all ten, or the five of an autocall.
  const GREEKS = entry?.strategy.greeks ? ALL_GREEKS.filter((g) => entry.strategy.greeks.includes(g.key)) : ALL_GREEKS;
  const i = GREEKS.findIndex((g) => g.key === key);

  const fail = (msg) => {
    const p = el('p', 'missing');
    p.textContent = msg; // never inject URL text as HTML
    main.replaceChildren(p);
    main.classList.add('ready');
  };
  if (!entry) return fail(`No live page "${slug}" in ${SECTION_NAMES[folder] || 'this section'}.`);
  if (i < 0) return fail(`No Greek "${key}". Expected one of: ${GREEKS.map((g) => g.key).join(', ')}.`);
  const greek = GREEKS[i];
  const prev = GREEKS[(i - 1 + GREEKS.length) % GREEKS.length];
  const next = GREEKS[(i + 1) % GREEKS.length];
  document.title = `${greek.name} · ${entry.name} · GreekLab`;

  // The content slot, from the strategy file.
  let article = null;
  let lost = false;
  try {
    const res = await fetch(`${slug}.html`);
    if (res.ok) {
      const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      article = doc.querySelector(`main.strategy article[data-greek="${greek.key}"]`);
    } else lost = true;
  } catch {
    lost = true;
  }
  // Empty parts (an unfilled template, a strategy without a derivation) are skipped.
  const filled = (n) =>
    n.nodeType === 1 && (n.nodeName === 'DETAILS'
      ? [...n.childNodes].some((c) => c.nodeName !== 'SUMMARY' && c.textContent.trim())
      : n.textContent.trim());
  const parts = article ? [...document.importNode(article, true).childNodes].filter(filled) : [];
  const formula = parts.find((n) => n.nodeType === 1 && n.classList.contains('formula'));
  // An optional muted line under the formula box (a barrier page's X_f written out).
  const note = parts.find((n) => n.nodeType === 1 && n.classList.contains('formula-note'));
  const derivations = parts.filter((n) => n.nodeName === 'DETAILS');
  const text = parts.filter((n) => n !== formula && n !== note && !derivations.includes(n));
  // The strategy file could not be fetched: say so, rather than a page without its text.
  if (lost) text.push(el('p', 'muted', 'The text of this page could not be loaded. Reload the page to try again.'));

  const strategy = entry.strategy;
  const lv = levelControls(strategy);
  const state = readState(q, lv, strategy);
  const params = (st) => {
    const on = maturitiesOf(strategy).filter((m) => st.on.has(m.id)).map((m) => m.id);
    return [...lv.params.map((k) => `${k}=${st[k]}`), `sigma=${st.sigma}`, `r=${st.r}`, ...(on.length ? [`m=${on.join(',')}`] : [])].join('&');
  };
  const pageUrl = (slug, key, st) => `greek.html?s=${slug}&g=${key}&${params(st)}`;

  const crumbs = el('nav', 'crumbs');
  crumbs.setAttribute('aria-label', 'Breadcrumb');
  crumbs.innerHTML = `<a href="./">${SECTION_NAMES[folder]}</a> / <a href="${slug}.html">${entry.name}</a> / <a href="${pageUrl(slug, greek.key, state)}" aria-current="page">${greek.name}</a>`;

  // Title, then one line of chips: exposure tags (computed from the legs) and the
  // definition chip linking to Basics.
  const head = el('header', 'greek-head');
  const chips = el('div', 'tags');
  const setTags = (tags) => {
    chips.innerHTML =
      tags.map((t) => `<span class="tag exp ${t.side}">${t.text}</span>`).join('') +
      `<a class="def-chip" href="../basics/#greek-${greek.key}" title="Definition in Basics">$${inlineFraction(greek.definition)}$ ↗</a>`;
    renderMath(chips);
  };
  // An autocall's tags come from its Monte Carlo curve at issue, once computed.
  setTags(strategy.autocall ? [] : exposureTags(strategy, greek.key));
  head.append(el('h1', null, title(greek)), chips);

  // Subsections: unnumbered h3, the same style as the strategy page subsections.
  // Empty ones are left out.
  const sections = [];
  const section = (id, label, nodes) => {
    if (!nodes.length) return;
    const sec = el('section');
    sec.id = id;
    sec.append(el('h3', null, label), ...nodes);
    sections.push(sec);
  };
  const chartMount = el('div', 'greek-chart');
  section('introduction', 'Introduction', text);
  // Closed form and derivation share one frame, with the derivation behind a toggle.
  section('closed-form', 'Closed form', formula || derivations.length ? [formulaBox(formula, derivations), ...(note ? [note] : [])] : []);
  section('plot', 'Plot', [chartMount]);

  // Bottom navigation: previous · the ten Greeks · next, then back to the strategy.
  const nav = el('nav', 'greek-nav');
  nav.setAttribute('aria-label', 'Greeks');
  nav.innerHTML =
    `<div class="greek-nav-row"><a class="prev" data-g="${prev.key}">← ${prev.name}</a>` +
    `<span class="greek-list">${GREEKS.map((g) =>
      `<a data-g="${g.key}" title="${g.name}"${g.key === greek.key ? ' class="current" aria-current="page"' : ''}>${short(g)}</a>`).join('')}</span>` +
    `<a class="next" data-g="${next.key}">${next.name} →</a></div>` +
    `<a class="back" href="${slug}.html#greeks">Back to ${entry.name}</a>`;
  // Every Greek link carries the current parameters (list, prev/next, breadcrumb).
  const setNav = () => {
    for (const a of nav.querySelectorAll('a[data-g]')) a.href = pageUrl(slug, a.dataset.g, state);
  };
  setNav();

  main.replaceChildren(crumbs, head, ...sections, nav);
  renderMath(main);

  const onChange = (st) => {
    history.replaceState(null, '', pageUrl(slug, greek.key, st));
    crumbs.lastElementChild.href = pageUrl(slug, greek.key, st);
    setNav();
  };
  if (strategy.autocall) {
    autocallGreekChart(chartMount, greek, { strategy, state, onChange, onResult: ({ curves }) => setTags(autocallTags(strategy.autocall, curves, greek.key)) });
  } else greekChart(chartMount, greek, { strategy, state, onChange });
  // Arrow keys: previous and next Greek, ignored while typing or moving a slider.
  addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented) return;
    const t = e.target;
    if (t.closest?.('input, textarea, select, [contenteditable]')) return;
    location.href = pageUrl(slug, (e.key === 'ArrowLeft' ? prev : next).key, state);
  });
  main.classList.add('ready');
}

render();
