// The ten Greeks shown on every strategy page, in order of importance for trading
// and hedging. Tile order, Greek pages, chart units and readouts all come from this
// list. definition: the Greek as a derivative (LaTeX), shared by tiles, Greek pages
// and Basics. glyph: plain Unicode symbol. deskUnit: the full unit wording. readoutUnit:
// the short code shown once in the hover readout header, after the Greek's name
// ('vega /vol pt · S = …'); delta, gamma and speed have none.
// deskScale converts raw units (per unit of spot, sigma, r, per year) to desk units.

export const GREEKS = [
  { key: 'delta', name: 'Delta', symbol: '\\Delta', glyph: 'Δ', definition: '\\frac{\\partial V}{\\partial S}', deskUnit: 'per 1 of spot', readoutUnit: '', deskScale: 1 },
  { key: 'gamma', name: 'Gamma', symbol: '\\Gamma', glyph: 'Γ', definition: '\\frac{\\partial^2 V}{\\partial S^2}', deskUnit: 'per 1 of spot', readoutUnit: '', deskScale: 1 },
  { key: 'vega', name: 'Vega', symbol: '\\nu', glyph: 'ν', definition: '\\frac{\\partial V}{\\partial \\sigma}', deskUnit: 'per vol point', readoutUnit: '/vol pt', deskScale: 1 / 100 },
  { key: 'theta', name: 'Theta', symbol: '\\Theta', glyph: 'Θ', definition: '\\frac{\\partial V}{\\partial t}', deskUnit: 'per day', readoutUnit: '/day', deskScale: 1 / 365 },
  { key: 'rho', name: 'Rho', symbol: '\\rho', glyph: 'ρ', definition: '\\frac{\\partial V}{\\partial r}', deskUnit: 'per 1% rate', readoutUnit: '/1%', deskScale: 1 / 100 },
  { key: 'vanna', name: 'Vanna', symbol: null, glyph: null, definition: '\\frac{\\partial^2 V}{\\partial S\\,\\partial \\sigma}', deskUnit: 'delta per vol point', readoutUnit: 'Δ/vol pt', deskScale: 1 / 100 },
  { key: 'volga', name: 'Volga', symbol: null, glyph: null, definition: '\\frac{\\partial^2 V}{\\partial \\sigma^2}', deskUnit: 'vega per vol point, per vol point', readoutUnit: 'vega/vol pt²', deskScale: 1 / 1e4 },
  { key: 'charm', name: 'Charm', symbol: null, glyph: null, definition: '\\frac{\\partial^2 V}{\\partial S\\,\\partial t}', deskUnit: 'delta per day', readoutUnit: 'Δ/day', deskScale: 1 / 365 },
  { key: 'veta', name: 'Veta', symbol: null, glyph: null, definition: '\\frac{\\partial^2 V}{\\partial \\sigma\\,\\partial t}', deskUnit: 'vega per vol point, per day', readoutUnit: 'vega/vol pt/day', deskScale: 1 / (100 * 365) },
  { key: 'speed', name: 'Speed', symbol: null, glyph: null, definition: '\\frac{\\partial^3 V}{\\partial S^3}', deskUnit: 'gamma per 1 of spot', readoutUnit: '', deskScale: 1 },
];

export const GREEK_KEYS = GREEKS.map((g) => g.key);
