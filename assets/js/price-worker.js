// Web Worker of the Price page (module worker): runs the tier 3 jobs off the main thread, so
// the page stays responsive (price-spec.md 6.4). Message in: {id, job, args}; messages out:
// {id, progress} when the job starts, then {id, result} (or {id, error}). The page keeps the
// latest id per mount and terminates a running worker when a newer job replaces it.

import { solvePDE } from './price-pde.js';
import { lsm, mcGreeksSweep, mcDeltaConvergence, mcHeston, mcSurface } from './price-mc.js';

const JOBS = {
  // The American put reference off the reference parameters: PDE 2000 x 2000 (Brennan-
  // Schwartz, Crank-Nicolson, Rannacher 2), on the page's display grid, plus a gamma slice.
  americanReference({ p, display, slice }) {
    const opts = { M: 2000, N: 2000, theta: 0.5, rannacher: 2, exercise: 'brennan-schwartz' };
    const res = solvePDE(p, { ...opts, display });
    const sl = slice ? solvePDE(p, { ...opts, display: slice }) : null;
    const step = Math.max(1, Math.floor(res.tau.length / 400));
    const bt = [];
    const bs = [];
    for (let n = 0; n < res.tau.length; n += step) {
      bt.push(res.tau[n]);
      bs.push(res.boundary[n]);
    }
    return {
      price: res.price, delta: res.delta, gamma: res.gamma, theta: res.theta,
      surface: { S: res.surface.S, tau: res.surface.tau, V: res.surface.V, gamma: res.surface.gamma },
      boundary: { tau: bt, S: bs },
      slice: sl ? { S: sl.surface.S, gamma: sl.surface.gamma, V: sl.surface.V } : null,
    };
  },
  lsm: (args) => lsm(args.p, args.opts),
  mcGreeksSweep: (args) => mcGreeksSweep(args.p, args.opts),
  mcDeltaConvergence: (args) => mcDeltaConvergence(args.p, args.opts),
  mcHeston: (args) => mcHeston(args.p, args.heston, args.opts),
  mcSurface: (args) => mcSurface(args.p, args.opts),
};

self.onmessage = ({ data }) => {
  const { id, job, args } = data;
  self.postMessage({ id, progress: 'computing' });
  try {
    const t0 = performance.now();
    const result = JOBS[job](args);
    self.postMessage({ id, result, ms: performance.now() - t0 });
  } catch (e) {
    self.postMessage({ id, error: String(e && e.message ? e.message : e) });
  }
};
