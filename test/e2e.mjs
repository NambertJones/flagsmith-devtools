// Real-Chrome end-to-end test: loads the actual extension, drives panel.html and the background
// service worker over the Chrome DevTools Protocol, and asserts on the live Flagsmith server.
// Requires: Chrome installed, the compose stack running, `node scripts/seed.mjs` done.
// Usage: node test/e2e.mjs   (writes screenshots to docs/)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const cfg = JSON.parse(readFileSync(join(ROOT, 'devtools.config.json'), 'utf8'));
const CHROME = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
].find((p) => p && existsSync(p));
assert.ok(CHROME, 'Chrome not found (set CHROME_PATH)');

// Test copy of the extension with host access pre-granted (Chrome's permission prompt can't be scripted).
const tmp = mkdtempSync(join(tmpdir(), 'fsdt-'));
const extDir = join(tmp, 'extension');
cpSync(join(ROOT, 'extension'), extDir, { recursive: true });
const mf = JSON.parse(readFileSync(join(extDir, 'manifest.json'), 'utf8'));
mf.host_permissions = ['http://localhost/*'];
mf.web_accessible_resources = [{ resources: ['*'], matches: ['<all_urls>'] }];
writeFileSync(join(extDir, 'manifest.json'), JSON.stringify(mf));

const PORT = 9333;
const chrome = spawn(CHROME, [
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${join(tmp, 'profile')}`,
  '--enable-unsafe-extension-debugging',
  ...(process.env.HEADED ? ['--window-position=-32000,-32000', '--window-size=900,700'] : ['--headless=new']), '--no-first-run', '--no-default-browser-check', 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch { /* retry */ }
    if (Date.now() > end) throw new Error(`timeout: ${label}`);
    await sleep(200);
  }
}

class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); ws.onmessage = (m) => {
    const d = JSON.parse(m.data); if (d.id && this.pending.has(d.id)) { const { res, rej } = this.pending.get(d.id); this.pending.delete(d.id); d.error ? rej(new Error(d.error.message)) : res(d.result); } }; }
  static async connect(url) { const ws = new WebSocket(url); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; }); return new Cdp(ws); }
  send(method, params = {}, sessionId) { const id = ++this.id; this.ws.send(JSON.stringify({ id, method, params, sessionId })); return new Promise((res, rej) => this.pending.set(id, { res, rej })); }
  close() { this.ws.close(); }
}

const api = async (path, headers = {}) => (await fetch(`${cfg.apiUrl}${path}`, { headers })).json();
const aliceDark = async () => (await api('/api/v1/identities/?identifier=alice', { 'X-Environment-Key': cfg.environmentKey }))
  .flags.find((f) => f.feature.name === 'dark_mode').enabled;
const adminHeaders = { Authorization: `Token ${cfg.adminToken}` };

async function cleanAlice() {
  const list = await api(`/api/v1/environments/${cfg.environmentKey}/identities/?q=alice`, adminHeaders);
  const id = list.results.find((i) => i.identifier === 'alice')?.id;
  if (!id) return;
  const o = await api(`/api/v1/environments/${cfg.environmentKey}/identities/${id}/featurestates/`, adminHeaders);
  for (const r of o.results || o) await fetch(`${cfg.apiUrl}/api/v1/environments/${cfg.environmentKey}/identities/${id}/featurestates/${r.id}/`, { method: 'DELETE', headers: adminHeaders });
}

let browser;
try {
  await cleanAlice();
  const version = await until(async () => (await fetch(`http://localhost:${PORT}/json/version`)).json(), 'chrome up');
  browser = await Cdp.connect(version.webSocketDebuggerUrl);

  // Branded Chrome ignores --load-extension, so install via the protocol.
  const { id: extId } = await browser.send('Extensions.loadUnpacked', { path: extDir.split(String.fromCharCode(92)).join('/') });
  await until(async () => (await browser.send('Target.getTargets')).targetInfos.some((t) => t.type === 'service_worker' && t.url.startsWith(`chrome-extension://${extId}/`)), 'extension service worker');
  console.log('extension loaded, id =', extId);

  const swTarget = (await browser.send('Target.getTargets')).targetInfos.find((t) => t.type === 'service_worker' && t.url.startsWith(`chrome-extension://${extId}/`));
  const swSession = (await browser.send('Target.attachToTarget', { targetId: swTarget.targetId, flatten: true })).sessionId;
  const open = async (url) => {
    let targetId;
    if (false) {
      // Chrome blocks direct CDP navigation to extension pages; open it from the extension itself.
      const r = await browser.send('Runtime.evaluate', { expression: `chrome.tabs.create({url: ${JSON.stringify(url)}}).then(t => t.id)`, awaitPromise: true, returnByValue: true }, swSession);
      if (r.exceptionDetails) throw new Error(`tabs.create failed: ${r.exceptionDetails.exception?.description}`);
      targetId = await until(async () => (await browser.send('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url === url)?.targetId, 'extension tab').catch(async (e) => { const t = (await browser.send('Target.getTargets')).targetInfos.map((x) => `${x.type}:${x.url}`); throw new Error(`${e.message} targets=${JSON.stringify(t)}`); });
    } else {
      ({ targetId } = await browser.send('Target.createTarget', { url }));
    }
    const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
    const call = (m, p) => browser.send(m, p, sessionId);
    const ev = async (expr) => {
      const r = await call('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(`eval failed: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
      return r.result.value;
    };
    await until(async () => {
      const href = await ev('location.href');
      return href && href !== 'about:blank' && (await ev('document.readyState')) === 'complete';
    }, `page ${url} loaded`);
    return { call, ev, targetId };
  };
  const shot = async (page, file) => {
    mkdirSync(join(ROOT, 'docs'), { recursive: true });
    const { data } = await page.call('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(ROOT, 'docs', file), Buffer.from(data, 'base64'));
  };

  // Seed settings the way a user would after pressing Save.
  const panel = await open(`chrome-extension://${extId}/panel.html`);
  await panel.call('Emulation.setDeviceMetricsOverride', { width: 440, height: 520, deviceScaleFactor: 2, mobile: false });
  await panel.ev(`chrome.storage.local.set(${JSON.stringify({ ...cfg, ttlMs: 3600000, autoReload: false })})`);
  await panel.call('Page.reload');
  try {
    await until(async () => (await panel.ev(`document.querySelectorAll('#flags li').length`)) === 4, 'four flags rendered');
  } catch (e) {
    const diag = await panel.ev(`({status: document.getElementById('status').textContent, error: document.getElementById('error').textContent, settingsHidden: document.getElementById('view-settings').hidden})`);
    throw new Error(`${e.message} :: panel says ${JSON.stringify(diag)}`);
  }
  console.log('PASS panel renders 4 flags from live Flagsmith');

  // Flip dark_mode for alice through the real UI.
  assert.equal(await aliceDark(), false);
  await panel.ev(`[...document.querySelectorAll('#flags li')].find(li => li.querySelector('.name').textContent==='dark_mode').querySelector('input[type=checkbox]').click()`);
  await until(aliceDark, 'alice override applied');
  await until(async () => (await panel.ev(`document.querySelectorAll('.badge').length`)) === 1, 'badge shown');
  const exp = await panel.ev(`chrome.storage.local.get('expiries').then(d => d.expiries)`);
  assert.equal(exp.length, 1, 'expiry scheduled');
  console.log('PASS UI toggle creates a server-side override and schedules expiry');
  await shot(panel, 'panel-override.png');

  // Auto-expiry: make the entry due and let the real background service worker sweep.
  await panel.ev(`chrome.storage.local.get('expiries').then(d => chrome.storage.local.set({expiries: d.expiries.map(e => ({...e, at: Date.now() - 1000}))})).then(() => chrome.runtime.sendMessage({type:'expiries-changed'}))`);
  await until(async () => !(await aliceDark()), 'background worker removed expired override', 20000);
  const left = await panel.ev(`chrome.storage.local.get('expiries').then(d => d.expiries.length)`);
  assert.equal(left, 0);
  await until(async () => (await panel.ev(`document.querySelectorAll('.badge').length`)) === 0, 'panel refreshed after expiry');
  assert.equal(await panel.ev(`[...document.querySelectorAll('#flags li')].find(li => li.querySelector('.name').textContent==='dark_mode').querySelector('input[type=checkbox]').checked`), false);
  console.log('PASS open panel refreshed itself after the expiry');
  console.log('PASS background service worker auto-reset the expired override');

  // Auto-detect storage -> banner in settings view.
  await panel.ev(`chrome.storage.local.set({detected: {apiUrl: ${JSON.stringify(cfg.apiUrl)}, environmentKey: ${JSON.stringify(cfg.environmentKey)}, identity: 'alice'}})`);
  await panel.ev(`document.getElementById('btn-settings').click()`);
  await until(async () => (await panel.ev(`!document.getElementById('detected').hidden`)), 'detected banner');
  await shot(panel, 'panel-settings.png');
  console.log('PASS detected-from-page banner appears in settings');

  // Demo pages for the README: alice (overridden) vs bob.
  await panel.ev(`document.getElementById('btn-settings').click()`);
  await panel.ev(`[...document.querySelectorAll('#flags li')].find(li => li.querySelector('.name').textContent==='dark_mode').querySelector('input[type=checkbox]').click()`);
  await until(aliceDark, 'alice override re-applied');
  for (const who of ['alice', 'bob']) {
    const demo = await open(`http://localhost:8080/?env=${cfg.environmentKey}&identity=${who}`);
    await demo.call('Emulation.setDeviceMetricsOverride', { width: 760, height: 420, deviceScaleFactor: 1, mobile: false });
    await until(async () => (await demo.ev(`document.querySelectorAll('#flags .card').length`)) > 0, 'demo rendered');
    await shot(demo, `demo-${who}.png`);
  }
  console.log('PASS demo screenshots captured');
  console.log('\nE2E PASSED');
} catch (e) {
  console.error('\nE2E FAILED:', e.message);
  process.exitCode = 1;
} finally {
  try { await cleanAlice(); } catch { /* ignore */ }
  browser?.close();
  chrome.kill();
  await sleep(500);
  try { rmSync(tmp, { recursive: true, force: true }); } catch { /* chrome may still hold files */ }
}
