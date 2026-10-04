// Shared UI: header injection, parameter panel, sliders, KaTeX rendering, number formats.

const ROOT = new URL('../../', import.meta.url);

const SECTIONS = [
  ['explore', 'Explore'],
  ['price', 'Price'],
  ['trade', 'Trade'],
  ['volatility', 'Volatility'],
];

export function injectHeader() {
  const rel = location.pathname.startsWith(ROOT.pathname) ? location.pathname.slice(ROOT.pathname.length) : '';
  const current = rel.split('/')[0];
  const links = SECTIONS.map(([slug, name]) => {
    const cur = slug === current ? ' class="current" aria-current="page"' : '';
    return `<a href="${new URL(slug + '/', ROOT).pathname}"${cur}>${name}</a>`;
  }).join('');
  const header = document.createElement('header');
  header.className = 'site-header';
  header.innerHTML = `<div class="inner"><a class="logo" href="${ROOT.pathname}">GreekLab</a><nav class="site-nav">${links}</nav></div>`;
  document.body.prepend(header);
}

export function renderMath(el = document.body) {
  if (!window.renderMathInElement) return;
  window.renderMathInElement(el, {
    delimiters: [
      { left: '$$', right: '$$', display: true },
      { left: '$', right: '$', display: false },
    ],
    ignoredClasses: ['nomath'],
  });
}

// Numbers. Desk readouts use 4 decimals; signs use a true minus.
export function fmt(x, dp = 4) {
  if (!Number.isFinite(x)) return '–';
  const s = Math.abs(x).toFixed(dp);
  return (x < 0 && Number(s) !== 0 ? '−' : '') + s;
}
export function fmtSigned(x, dp = 2) {
  const s = fmt(x, dp);
  return x > 0 && Number(Math.abs(x).toFixed(dp)) !== 0 ? '+' + s : s;
}
export function fmtDays(d) {
  return `${Number.isInteger(d) ? d : +d.toFixed(2)} d`;
}

// A range input bound to a value; returns {el, input, set(v)}.
export function slider({ min, max, step, value, label, onInput }) {
  const input = document.createElement('input');
  input.type = 'range';
  Object.assign(input, { min, max, step, value });
  if (label) input.setAttribute('aria-label', label);
  input.addEventListener('input', () => onInput(+input.value));
  return { input, set: (v) => { input.value = v; } };
}

// Parameter panel. Model units out: sigma and r as decimals, T in years (ACT/365).
export const DAYS_PER_YEAR = 365;

const PARAMS = [
  { key: 'S0', label: 'S₀', min: 40, max: 200, step: 0.5, value: 100, unit: '', name: 'spot' },
  { key: 'K', label: 'K', min: 40, max: 200, step: 1, value: 100, unit: '', name: 'strike' },
  { key: 'sigma', label: 'σ', min: 5, max: 80, step: 0.5, value: 20, unit: '%', name: 'volatility' },
  { key: 'r', label: 'r', min: 0, max: 10, step: 0.25, value: 4, unit: '%', name: 'risk-free rate' },
  // 91.25 days = 0.25 years exactly, so default readouts match the worked example.
  { key: 'T', label: 'T', min: 1, max: 730, step: 0.25, value: 91.25, unit: 'd', name: 'time to expiry' },
];

export function createPanel(mount, onChange) {
  const raw = Object.fromEntries(PARAMS.map((p) => [p.key, p.value]));
  const state = () => ({
    S0: raw.S0,
    K: raw.K,
    sigma: raw.sigma / 100,
    r: raw.r / 100,
    T: raw.T / DAYS_PER_YEAR,
    Tdays: raw.T,
  });

  const inner = document.createElement('div');
  inner.className = 'inner';
  for (const p of PARAMS) {
    const box = document.createElement('div');
    box.className = 'param';
    const id = `param-${p.key}`;
    box.innerHTML = `<div class="top"><label for="${id}" title="${p.name}">${p.label}</label>
      <span class="val"><input type="text" id="${id}" value="${p.value}" inputmode="decimal" autocomplete="off" spellcheck="false"><span class="unit">${p.unit}</span></span></div>`;
    const num = box.querySelector('input');
    const sl = slider({
      ...p,
      label: p.name,
      onInput: (v) => {
        raw[p.key] = v;
        num.value = v;
        onChange(state());
      },
    });
    num.addEventListener('input', () => {
      const v = parseFloat(num.value.replace(',', '.'));
      if (!Number.isFinite(v)) return;
      raw[p.key] = Math.min(p.max, Math.max(p.min, v));
      sl.set(raw[p.key]);
      onChange(state());
    });
    num.addEventListener('change', () => { num.value = raw[p.key]; });
    box.appendChild(sl.input);
    inner.appendChild(box);
  }
  mount.appendChild(inner);
  return state;
}
