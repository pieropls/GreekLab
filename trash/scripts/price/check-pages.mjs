// Browser check of the site's pages (Price batches): opens each page in headless Chrome at
// 1440px through the DevTools protocol, reports console errors and uncaught exceptions,
// evaluates optional expressions, and saves screenshots. No dependency: a small static
// server on the repo root, Chrome's remote debugging, Node's WebSocket.
//
//   node --experimental-websocket scripts/price/check-pages.mjs [options] /path ...
//     --chrome <exe>        Chrome executable (default: the usual Windows and Linux paths)
//     --wait <ms>           time after load before checking (default 1500)
//     --until <expr>        wait until this expression is true (polled, 60 s at most)
//     --eval <expr>         print the value of an expression on each page (repeatable)
//     --shots <dir>         save a full-page screenshot of each page in <dir> (relative to the
//                           repo root, or absolute)
//     --sections <ids>      with --shots: one screenshot per element id (comma separated),
//                           each scrolled into view first
//     --settle <ms>         with --sections: time after scrolling before the shot (default 2500)
//     --width <px>          viewport width (default 1440)
// Exits 1 if a page logs an error or throws.

import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, mkdtemp } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, extname, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const args = process.argv.slice(2);
const opt = { wait: 1500, settle: 2500, until: null, evals: [], shots: null, sections: [], width: 1440, chrome: null, pages: [] };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--wait') opt.wait = +args[++i];
  else if (a === '--settle') opt.settle = +args[++i];
  else if (a === '--until') opt.until = args[++i];
  else if (a === '--eval') opt.evals.push(args[++i]);
  else if (a === '--shots') opt.shots = args[++i];
  else if (a === '--sections') opt.sections = args[++i].split(',').filter(Boolean);
  else if (a === '--width') opt.width = +args[++i];
  else if (a === '--chrome') opt.chrome = args[++i];
  else opt.pages.push(a);
}
if (!opt.pages.length) opt.pages = ['/'];
const CHROMES = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
const chrome = opt.chrome || CHROMES.find((p) => existsSync(p));
if (!chrome) {
  console.log('no Chrome found: pass --chrome <exe>');
  process.exit(2);
}

// Static server on the repo root.
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.bin': 'application/octet-stream', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path.endsWith('/')) path += 'index.html';
  try {
    const body = await readFile(join(ROOT, path));
    res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end('not found');
  }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}`;

// Chrome with remote debugging on a free port (read back from DevToolsActivePort).
const profile = await mkdtemp(join(tmpdir(), 'greeklab-chrome-'));
const proc = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
let port = null;
for (let k = 0; k < 200 && !port; k++) {
  await new Promise((r) => setTimeout(r, 100));
  try {
    port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0];
  } catch {
    /* not yet */
  }
}
if (!port) {
  console.log('Chrome did not start');
  proc.kill();
  process.exit(2);
}
const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
const ws = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((ok, ko) => {
  ws.onopen = ok;
  ws.onerror = ko;
});
let nextId = 0;
const pending = new Map();
const listeners = new Set();
ws.onmessage = ({ data }) => {
  const msg = JSON.parse(data);
  if (msg.id && pending.has(msg.id)) {
    const { ok, ko } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) ko(new Error(msg.error.message));
    else ok(msg.result);
  } else {
    for (const f of listeners) f(msg);
  }
};
const send = (method, params = {}, sessionId) => new Promise((ok, ko) => {
  const id = ++nextId;
  pending.set(id, { ok, ko });
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
});

let failed = false;
for (const page of opt.pages) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const errors = [];
  let loaded = false;
  const onMsg = (m) => {
    if (m.sessionId !== sessionId) return;
    if (m.method === 'Runtime.exceptionThrown') errors.push(`exception: ${m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text}`);
    if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'assert')) errors.push(`console.${m.params.type}: ${m.params.args.map((x) => x.value ?? x.description).join(' ')}`);
    // The site's pages declare a data: icon; a page without one makes Chrome ask for /favicon.ico.
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/favicon\.ico$/.test(m.params.entry.url || '')) errors.push(`log: ${m.params.entry.text} ${m.params.entry.url || ''}`);
    if (m.method === 'Page.loadEventFired') loaded = true;
  };
  listeners.add(onMsg);
  await send('Runtime.enable', {}, sessionId);
  await send('Log.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: opt.width, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  const t0 = Date.now();
  await send('Page.navigate', { url: base + page }, sessionId);
  while (!loaded && Date.now() - t0 < 30000) await new Promise((r) => setTimeout(r, 50));
  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId);
    return r.exceptionDetails ? `exception: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}` : r.result.value;
  };
  if (opt.until) {
    const t1 = Date.now();
    while (Date.now() - t1 < 60000 && (await evaluate(opt.until)) !== true) await new Promise((r) => setTimeout(r, 200));
  }
  await new Promise((r) => setTimeout(r, opt.wait));
  console.log(`${errors.length ? 'FAIL' : 'ok  '}  ${page}  (${Date.now() - t0} ms)`);
  for (const e of errors) console.log(`        ${e}`);
  if (errors.length) failed = true;
  for (const expr of opt.evals) console.log(`        ${expr} = ${JSON.stringify(await evaluate(expr))}`);
  if (opt.shots) {
    const shotsDir = isAbsolute(opt.shots) ? opt.shots : join(ROOT, opt.shots);
    await mkdir(shotsDir, { recursive: true });
    const slug = page.replace(/^\/|\/$/g, '').replace(/[^a-z0-9]+/gi, '-') || 'home';
    const shoot = async (name, clip) => {
      const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, ...(clip ? { clip: { ...clip, scale: 1 } } : {}) }, sessionId);
      await writeFile(join(shotsDir, `${name}.png`), Buffer.from(data, 'base64'));
      console.log(`        saved ${opt.shots}/${name}.png`);
    };
    if (opt.sections.length) {
      for (const id of opt.sections) {
        // Scroll the element into view first (pages may draw what is on screen only), wait.
        await evaluate(`document.getElementById(${JSON.stringify(id)})?.scrollIntoView()`);
        await new Promise((r) => setTimeout(r, opt.settle));
        const rect = await evaluate(`(() => { const e = document.getElementById(${JSON.stringify(id)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: 0, y: r.top + scrollY - 16, width: ${opt.width}, height: r.height + 32 }; })()`);
        if (rect && typeof rect === 'object') await shoot(`${slug}-${id}`, rect);
        else console.log(`        no element #${id}`);
      }
    } else {
      const h = await evaluate('document.documentElement.scrollHeight');
      await shoot(slug, { x: 0, y: 0, width: opt.width, height: h });
    }
  }
  listeners.delete(onMsg);
  await send('Target.closeTarget', { targetId });
}

ws.close();
proc.kill();
server.close();
process.exit(failed ? 1 : 0);
