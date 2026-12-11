// Shared UI: header, control rows, sliders, table of contents, tags, KaTeX, number formats.

const ROOT = new URL('../../', import.meta.url);

const SECTIONS = [
  ['basics', 'Basics'],
  ['vanillas', 'Vanillas'],
  ['exotics', 'Exotics'],
  ['price', 'Price'],
  ['volatility', 'Volatility'],
  ['trade', 'Trade'],
];

// Every section's link opens a menu of its parts (hover or keyboard focus; Escape closes it,
// the arrow keys move inside it; its items are out of the Tab order, so Tab goes section to section): Basics its sections, Vanillas and Exotics their families
// (anchors on the catalogue, charts.js catalogueCards), Price, Volatility and Trade their
// chapters. Shown as "01 Theory and vanillas". Written as objects so that the header test of
// tests/bs.test.mjs, which reads the [slug, Name] pairs above, sees the six sections only;
// tests/bs.test.mjs checks every entry against its page.
export const MENUS = {
  basics: [{ href: 'basics/#how', label: 'How to use GreekLab' }, { href: 'basics/#conventions', label: 'Conventions' }, { href: 'basics/#moneyness', label: 'Moneyness' }, { href: 'basics/#black-scholes', label: 'Black-Scholes in one place' }, { href: 'basics/#greeks', label: 'The Greeks' }],
  vanillas: [{ href: 'vanillas/#single-options', label: 'Single options' }, { href: 'vanillas/#options-with-stock', label: 'Options with stock' }, { href: 'vanillas/#vertical-spreads', label: 'Vertical spreads' }, { href: 'vanillas/#ratio-spreads-and-backspreads', label: 'Ratio spreads and backspreads' }, { href: 'vanillas/#straddles-and-strangles', label: 'Straddles and strangles' }, { href: 'vanillas/#butterflies-and-condors', label: 'Butterflies and condors' }, { href: 'vanillas/#calendars-and-diagonals', label: 'Calendars and diagonals' }, { href: 'vanillas/#synthetics-and-skew', label: 'Synthetics and skew' }],
  exotics: [{ href: 'exotics/#digitals', label: 'Digitals' }, { href: 'exotics/#averages', label: 'Averages' }, { href: 'exotics/#barriers', label: 'Barriers' }, { href: 'exotics/#other-barriers', label: 'Other barriers' }, { href: 'exotics/#structured-notes', label: 'Structured notes' }],
  price: [{ href: 'price/vanillas.html', label: 'Theory and vanillas' }, { href: 'price/exotics.html', label: 'Exotics' }],
  volatility: [{ href: 'volatility/box-spreads.html', label: 'Recovering many objects from box spreads' }, { href: 'volatility/surface.html', label: 'Build a volatility surface from scratch' }],
  trade: [{ href: 'trade/guide.html', label: 'The guide' }, { href: 'trade/pnl-distribution.html', label: 'Kernel density estimation of option PnL' }],
};
// The id of a catalogue family's anchor: 'Ratio spreads and backspreads' → 'ratio-spreads-and-backspreads'.
export const groupId = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export const DAYS_PER_YEAR = 365;

export function injectHeader() {
  const rel = location.pathname.startsWith(ROOT.pathname) ? location.pathname.slice(ROOT.pathname.length) : '';
  const current = rel.split('/')[0];
  const here = location.pathname.replace(/index\.html$/, '');
  const links = SECTIONS.map(([slug, name]) => {
    const cur = slug === current ? ' class="current" aria-current="page"' : '';
    const link = `<a href="${new URL(slug + '/', ROOT).pathname}"${cur}>${name}</a>`;
    const items = MENUS[slug].map(({ href, label }, i) => {
      const url = new URL(href, ROOT);
      const on = !url.hash && url.pathname === here;
      return `<a href="${url.pathname}${url.hash}" tabindex="-1"${on ? ' class="current" aria-current="page"' : ''}><span class="n">${String(i + 1).padStart(2, '0')}</span>${label}</a>`;
    }).join('');
    return `<span class="nav-item has-sub">${link}<span class="sub" aria-label="${name}: parts">${items}</span></span>`;
  }).join('');
  const header = document.createElement('header');
  header.className = 'site-header';
  // The wordmark and a small house: one link home, relative to the page (so it works under
  // any root, /GreekLab/ on GitHub Pages included); aria-current on the landing page itself.
  const depth = rel.split('/').length - 1;
  // 404.html sets a <base> at the site root (GitHub Pages serves it at any depth): home is the root itself there.
  const home = document.querySelector('base') ? ROOT.pathname : depth ? '../'.repeat(depth) : './';
  const onHome = rel === '' || rel === 'index.html';
  const house = '<svg class="home-icon" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" focusable="false"><path d="M1.5 6.6 7 2l5.5 4.6M3 5.4V12h3V8.6h2V12h3V5.4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round"/></svg>';
  header.innerHTML = `<div class="inner"><a class="logo" href="${home}" aria-label="GreekLab home" title="Home"${onHome ? ' aria-current="page"' : ''}>${house}<span>GreekLab</span></a><nav class="site-nav" aria-label="Sections">${links}</nav></div>`;
  // Keyboard: Escape closes the open menu (focus back on its section link); the arrow keys
  // move between the section link and its items. The menu opens again when the pointer or
  // the focus leaves and comes back.
  const nav = header.querySelector('.site-nav');
  nav.addEventListener('keydown', (e) => {
    const item = e.target.closest('.has-sub');
    if (!item) return;
    const all = [...item.querySelectorAll('a')];
    const i = all.indexOf(e.target);
    if (e.key === 'Escape') {
      item.classList.add('closed');
      all[0].focus();
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !item.classList.contains('closed')) {
      e.preventDefault();
      all[Math.max(0, Math.min(all.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))].focus();
    }
  });
  for (const item of nav.querySelectorAll('.has-sub')) {
    item.addEventListener('pointerleave', () => item.classList.remove('closed'));
    item.addEventListener('focusout', (e) => { if (!item.contains(e.relatedTarget)) item.classList.remove('closed'); });
  }
  document.body.prepend(header);
  nextSection(rel);
}

// The path through the site: the last page of each section ends, under its bottom navigation,
// with one link to the next section (Trade's last chapter: back to the landing page).
const NEXT = {
  'basics/': 'vanillas', 'vanillas/': 'exotics', 'exotics/': 'price', 'price/exotics.html': 'volatility',
  'volatility/surface.html': 'trade', 'trade/pnl-distribution.html': '',
};
function nextSection(rel) {
  const key = rel.replace(/index\.html$/, '');
  if (!(key in NEXT)) return;
  const main = document.querySelector('main');
  if (!main) return;
  const slug = NEXT[key];
  const name = SECTIONS.find(([s]) => s === slug)?.[1];
  const p = document.createElement('p');
  const nav = main.querySelector(':scope > .greek-nav');
  p.className = `next-section${nav ? ' after-nav' : ''}`;
  p.innerHTML = slug ? `<a href="${new URL(slug + '/', ROOT).pathname}">Next section: ${name} →</a>` : `<a href="${ROOT.pathname}">Back to the start: all six sections →</a>`;
  main.appendChild(p);
}

export function renderMath(el = document.body) {
  if (!window.renderMathInElement) return;
  window.renderMathInElement(el, {
    delimiters: [
      { left: '$$', right: '$$', display: true },
      { left: '$', right: '$', display: false },
    ],
  });
}

// Derivation bodies get a .body wrapper, so authors can write plain content after <summary>.
export function wrapDerivations(root) {
  for (const d of root.querySelectorAll('details.derivation')) {
    if (d.querySelector(':scope > .body')) continue;
    const body = document.createElement('div');
    body.className = 'body';
    for (const n of [...d.childNodes]) if (n.nodeName !== 'SUMMARY') body.appendChild(n);
    d.appendChild(body);
  }
}

// Closed form with an optional derivation, in one frame: the formula
// centered horizontally and vertically in its own area, a small toggle out of the flow in
// that area's bottom-right corner ("Derivation ↓"), and the derivation expanding below a
// divider inside the same frame, left-aligned. formula: an element holding display math;
// derivations: <details class="derivation"> elements (their content is used, the
// summary gives the toggle label). With no derivation, the frame holds the formula only.
export function formulaBox(formula, derivations = []) {
  const box = document.createElement('div');
  box.className = 'formula-box';
  const main = document.createElement('div');
  main.className = 'formula-main';
  if (formula) main.append(...formula.childNodes);
  box.appendChild(main);
  const body = document.createElement('div');
  body.className = 'formula-deriv';
  for (const d of derivations) {
    for (const n of [...d.childNodes]) {
      if (n.nodeName === 'SUMMARY') continue;
      if (n.nodeType === 1 && n.classList.contains('body')) body.append(...n.childNodes);
      else body.appendChild(n);
    }
  }
  if (!body.textContent.trim()) return box;
  const label = derivations[0]?.querySelector('summary')?.textContent.trim() || 'Derivation';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'formula-toggle';
  body.hidden = true;
  body.id = `deriv-${Math.random().toString(36).slice(2, 8)}`;
  toggle.setAttribute('aria-controls', body.id);
  const set = (open) => {
    body.hidden = !open;
    toggle.setAttribute('aria-expanded', open);
    toggle.textContent = `${label} ${open ? '↑' : '↓'}`;
    box.classList.toggle('open', open);
  };
  toggle.addEventListener('click', () => set(body.hidden));
  set(false);
  main.appendChild(toggle);
  box.appendChild(body);
  return box;
}

// Numbers. Signs use a true minus.
export function fmt(x, dp = 4) {
  if (!Number.isFinite(x)) return '–';
  const s = Math.abs(x).toFixed(dp);
  return (x < 0 && Number(s) !== 0 ? '−' : '') + s;
}
export function fmtSigned(x, dp = 2) {
  const s = fmt(x, dp);
  return x > 0 && Number(Math.abs(x).toFixed(dp)) !== 0 ? '+' + s : s;
}

// Direction tag filled, volatility tag outlined, further tags (a barrier's regime, a
// note's capital at risk) outlined in grey.
export function tagsHTML(entry) {
  return `<span class="tag dir ${entry.dir}">${entry.dir}</span>` + (entry.vol ? `<span class="tag vol">${entry.vol}</span>` : '') +
    (entry.extra || []).map((t) => `<span class="tag kind">${t}</span>`).join('');
}

function slider({ min, max, step, value, label, onInput }) {
  const input = document.createElement('input');
  input.type = 'range';
  Object.assign(input, { min, max, step, value });
  if (label) input.setAttribute('aria-label', label);
  input.addEventListener('input', () => onInput(+input.value));
  return { input, set: (v) => { input.value = v; } };
}

// The control row used by every chart: a grid of sliders with editable numbers.
// specs: [{key, label, title, min, max, step, unit}]; state holds values in display
// units and is mutated in place; onChange(key) runs after each edit.
// Returns {row, set(key, {value, max})} for controls whose range depends on others.
let rowId = 0;
export function controlRow(mount, specs, state, onChange) {
  const row = document.createElement('div');
  row.className = 'ctl-row';
  // Slider grid: at most this many columns (two rows for long rows), each at least 160px.
  row.style.setProperty('--cols', specs.length > 4 ? Math.ceil(specs.length / 2) : specs.length);
  const ctl = {};
  rowId++;
  for (const sp of specs) {
    const box = document.createElement('div');
    box.className = 'ctl';
    const id = `ctl${rowId}-${sp.key}`;
    box.innerHTML = `<div class="top"><label for="${id}"${sp.title ? ` title="${sp.title}"` : ''}>${sp.label}</label>
      <span class="val"><input type="text" id="${id}" value="${state[sp.key]}" inputmode="decimal" autocomplete="off" spellcheck="false"><span class="unit">${sp.unit || ''}</span></span></div>`;
    const num = box.querySelector('input');
    const lim = { min: sp.min, max: sp.max };
    const sl = slider({
      min: sp.min, max: sp.max, step: sp.step, value: state[sp.key], label: sp.title || sp.label,
      onInput: (v) => {
        state[sp.key] = v;
        num.value = v;
        onChange(sp.key);
      },
    });
    // While typing, only values inside the range apply (so "1" on the way to "105" does
    // not move anything); on commit, the value is clamped to the range.
    const apply = (clamp) => {
      const v = parseFloat(num.value.replace(',', '.'));
      if (!Number.isFinite(v) || (!clamp && (v < lim.min || v > lim.max))) return;
      const w = Math.min(lim.max, Math.max(lim.min, v));
      if (w === state[sp.key]) return;
      state[sp.key] = w;
      sl.set(w);
      onChange(sp.key);
    };
    num.addEventListener('input', () => apply(false));
    num.addEventListener('change', () => {
      apply(true);
      num.value = state[sp.key];
    });
    box.appendChild(sl.input);
    row.appendChild(box);
    ctl[sp.key] = { num, sl, lim };
  }
  mount.appendChild(row);
  return {
    row,
    set(key, { value, max }) {
      const c = ctl[key];
      if (max != null) {
        c.lim.max = max;
        c.sl.input.max = max;
      }
      if (value != null) {
        state[key] = value;
        c.num.value = value;
        c.sl.set(value);
      }
    },
  };
}

// Sticky table of contents. sections: [{id, n, label}]. The current section is the
// one crossing a line just under the header, tracked with an IntersectionObserver.
export function toc(mount, sections) {
  mount.innerHTML = `<ol>${sections
    .map((s) => `<li><a href="#${s.id}"><span class="n">${s.n}</span>${s.label}</a></li>`)
    .join('')}</ol>`;
  const links = new Map(sections.map((s) => [s.id, mount.querySelector(`a[href="#${s.id}"]`)]));
  const targets = sections.map((s) => document.getElementById(s.id)).filter(Boolean);
  let current = null;
  const mark = (id) => {
    if (id === current) return;
    current = id;
    for (const [k, a] of links) a.classList.toggle('current', k === id);
  };
  mark(targets[0]?.id);

  // The line, in px from the top of the viewport: 24 px under where a TOC click puts a heading
  // (the scroll padding: 96 on most pages, lower under a sticky bar such as the tutorial's).
  const LINE = (parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 72) + 24;
  let io;
  const observe = () => {
    io?.disconnect();
    io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) mark(e.target.id);
      },
      { rootMargin: `-${LINE}px 0px -${Math.max(0, innerHeight - LINE - 1)}px 0px` },
    );
    targets.forEach((t) => io.observe(t));
  };
  observe();
  addEventListener('resize', observe);
  // A short last section may never reach the line: select it at the bottom of the
  // page, and hand back to the section under the line when leaving the bottom.
  let atBottom = false;
  addEventListener('scroll', () => {
    const bottom = innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
    if (bottom) mark(targets.at(-1).id);
    else if (atBottom) mark((targets.filter((t) => t.getBoundingClientRect().top <= LINE).at(-1) || targets[0]).id);
    atBottom = bottom;
  }, { passive: true });
}
