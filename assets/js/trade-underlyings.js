// Underlyings of the Trade page, data only: the mirror of UNDERLYINGS in
// scripts/trade/config.py. A live underlying has its files in _gen/trade/<key>-*.
// Adding one: set live: true here and in the config, run the three scripts, commit _gen/trade.

// Market episodes shown when inside the data (the same for the three indices).
const EVENTS = [['Aug 2015', '2015-08-17', '2015-09-04'], ['Feb 2018', '2018-01-29', '2018-02-16'],
  ['Mar 2020', '2020-02-19', '2020-04-09'], ['2022', '2022-01-03', '2022-12-30']];

export const UNDERLYINGS = [
  { key: 'spx', name: 'S&P 500', label: 'SPX', strikeStep: 5, exercise: 'european', live: true, events: EVENTS },
  { key: 'ndx', name: 'Nasdaq-100', label: 'NDX', strikeStep: 10, exercise: 'european', live: true, events: EVENTS },
  { key: 'rut', name: 'Russell 2000', label: 'RUT', strikeStep: 5, exercise: 'european', live: true, events: EVENTS },
];
