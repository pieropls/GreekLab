// The heavy part of the volatility tutorial, off the main thread: runs the pipeline of
// assets/js/vol.js from the first stage whose settings changed, reports each stage as it
// finishes (the page fills its pipeline dots), then posts every result but the quotes (the
// page builds those itself from the same day file).

import { run } from './vol.js';

let day = null;
let R = null;

self.onmessage = ({ data }) => {
  const { id, settings } = data;
  if (data.day) { day = data.day; R = null; }
  const from = R ? data.from : 0;
  const t0 = performance.now();
  R = run(day, settings, R, from, (stage) => self.postMessage({ id, stage }));
  const { quotes, ...out } = R;
  self.postMessage({ id, from, result: out, ms: performance.now() - t0 });
};
