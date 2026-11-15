// Web Worker for the autocall pages: runs assets/js/mc.js off the main thread, so the page
// stays responsive. Message in: {id, contract, sigma, r, N, paths}; message out: {id,
// curves (value, standard error and five Greeks on 41 spots), stats (outcomes and the
// pieces of the value at S = 100), paths (40 sample paths, when asked)}.
import { autocallCurves, autocallStats, samplePaths } from './mc.js';

self.onmessage = ({ data }) => {
  const { id, contract, sigma, r, N, paths } = data;
  const curves = autocallCurves(contract, { sigma, r, N });
  const stats = autocallStats(contract, { sigma, r, N });
  self.postMessage({ id, curves, stats, paths: paths ? samplePaths(contract, { sigma, r, N }) : null });
};
