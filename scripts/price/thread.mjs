// Worker thread of scripts/price/build_reference.mjs: runs engine calls in parallel.
// Message in: {id, mod: 'mc' | 'pde', fn, args}; message out: {id, result} or {id, error}.

import { parentPort } from 'node:worker_threads';

const MODULES = {
  mc: await import('../../assets/js/price-mc.js'),
  pde: await import('../../assets/js/price-pde.js'),
};

parentPort.on('message', ({ id, mod, fn, args }) => {
  try {
    parentPort.postMessage({ id, result: MODULES[mod][fn](...args) });
  } catch (e) {
    parentPort.postMessage({ id, error: String(e && e.message ? e.message : e) });
  }
});
