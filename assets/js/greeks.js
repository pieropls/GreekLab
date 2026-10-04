// The ten Greeks shown on every strategy page, in order of importance for trading
// and hedging. Tile order, Greek pages, chart units and readouts all come from this
// list. definition: the Greek as a derivative (LaTeX), shared by tiles, Greek pages
// and Basics. readoutUnit: the short unit code shown once in the hover readout header,
// after the Greek's name ('vega /vol pt · S = …'); delta, gamma and speed have none.
// deskScale converts raw units (per unit of spot, sigma, r, per year) to desk units.

export const GREEKS = [
  { key: 'delta', name: 'Delta', symbol: '\\Delta', definition: '\\frac{\\partial V}{\\partial S}', readoutUnit: '', deskScale: 1 },
  { key: 'gamma', name: 'Gamma', symbol: '\\Gamma', definition: '\\frac{\\partial^2 V}{\\partial S^2}', readoutUnit: '', deskScale: 1 },
  { key: 'vega', name: 'Vega', symbol: '\\nu', definition: '\\frac{\\partial V}{\\partial \\sigma}', readoutUnit: '/vol pt', deskScale: 1 / 100 },
  { key: 'theta', name: 'Theta', symbol: '\\Theta', definition: '\\frac{\\partial V}{\\partial t}', readoutUnit: '/day', deskScale: 1 / 365 },
  { key: 'rho', name: 'Rho', symbol: '\\rho', definition: '\\frac{\\partial V}{\\partial r}', readoutUnit: '/1%', deskScale: 1 / 100 },
  { key: 'vanna', name: 'Vanna', symbol: null, definition: '\\frac{\\partial^2 V}{\\partial S\\,\\partial \\sigma}', readoutUnit: 'Δ/vol pt', deskScale: 1 / 100 },
  { key: 'volga', name: 'Volga', symbol: null, definition: '\\frac{\\partial^2 V}{\\partial \\sigma^2}', readoutUnit: 'vega/vol pt²', deskScale: 1 / 1e4 },
  { key: 'charm', name: 'Charm', symbol: null, definition: '\\frac{\\partial^2 V}{\\partial S\\,\\partial t}', readoutUnit: 'Δ/day', deskScale: 1 / 365 },
  { key: 'veta', name: 'Veta', symbol: null, definition: '\\frac{\\partial^2 V}{\\partial \\sigma\\,\\partial t}', readoutUnit: 'vega/vol pt/day', deskScale: 1 / (100 * 365) },
  { key: 'speed', name: 'Speed', symbol: null, definition: '\\frac{\\partial^3 V}{\\partial S^3}', readoutUnit: '', deskScale: 1 },
];

export const GREEK_KEYS = GREEKS.map((g) => g.key);
