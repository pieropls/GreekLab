// The ten Greeks shown on every strategy page, in order of importance for trading
// and hedging. Grid order, chart units and readouts all come from this list.
// deskScale converts raw units (per unit of spot, sigma, r, per year) to desk units.

export const GREEKS = [
  { key: 'delta', name: 'Delta', symbol: '\\Delta', deskUnit: 'per 1 of spot', deskScale: 1 },
  { key: 'gamma', name: 'Gamma', symbol: '\\Gamma', deskUnit: 'per 1 of spot', deskScale: 1 },
  { key: 'vega', name: 'Vega', symbol: '\\nu', deskUnit: 'per vol point', deskScale: 1 / 100 },
  { key: 'theta', name: 'Theta', symbol: '\\Theta', deskUnit: 'per day', deskScale: 1 / 365 },
  { key: 'rho', name: 'Rho', symbol: '\\rho', deskUnit: 'per 1% rate', deskScale: 1 / 100 },
  { key: 'vanna', name: 'Vanna', symbol: null, deskUnit: 'delta per vol point', deskScale: 1 / 100 },
  { key: 'volga', name: 'Volga', symbol: null, deskUnit: 'vega per vol point, per vol point', deskScale: 1 / 1e4 },
  { key: 'charm', name: 'Charm', symbol: null, deskUnit: 'delta per day', deskScale: 1 / 365 },
  { key: 'veta', name: 'Veta', symbol: null, deskUnit: 'vega per vol point, per day', deskScale: 1 / (100 * 365) },
  { key: 'speed', name: 'Speed', symbol: null, deskUnit: 'gamma per 1 of spot', deskScale: 1 },
];

export const GREEK_KEYS = GREEKS.map((g) => g.key);
