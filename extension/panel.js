import { FlagsmithClient, buildRows } from './api.js';
import { TTL_OPTIONS, schedule, cancel } from './expiry.js';

const $ = (id) => document.getElementById(id);
const FIELDS = ['apiUrl', 'environmentKey', 'adminToken', 'identity'];
const state = { cfg: null, client: null, identity: null, rows: [], busy: false };

const store = {
  get: () => chrome.storage.local.get([...FIELDS, 'autoReload', 'ttlMs', 'detected', 'expiries']),
  set: (v) => chrome.storage.local.set(v),
};

function showError(e) {
  const el = $('error');
  el.hidden = !e;
  el.textContent = e ? String(e.message || e) : '';
}

function view(name) {
  $('view-settings').hidden = name !== 'settings';
  $('view-flags').hidden = name !== 'flags';
}

async function init() {
  const saved = await store.get();
  $('auto-reload').checked = saved.autoReload !== false;
  const ttlSel = $('ttl');
  for (const o of TTL_OPTIONS) ttlSel.add(new Option(o.label, String(o.ms)));
  ttlSel.value = String(saved.ttlMs ?? 60 * 60_000);
  FIELDS.forEach((k) => { $(`f-${k}`).value = saved[k] || ''; });
  showDetected(saved.detected);
  if (FIELDS.every((k) => saved[k])) {
    state.cfg = saved;
    view('flags');
    await load();
  } else {
    view('settings');
  }
}

async function ensureHostPermission(apiUrl) {
  const origin = `${new URL(apiUrl).origin}/*`;
  if (await chrome.permissions.contains({ origins: [origin] })) return;
  const ok = await chrome.permissions.request({ origins: [origin] });
  if (!ok) throw new Error(`Permission to reach ${origin} was denied.`);
}

async function load() {
  showError(null);
  $('status').textContent = 'loading…';
  try {
    const { cfg } = state;
    await ensureHostPermission(cfg.apiUrl);
    state.client = new FlagsmithClient(cfg);
    state.identity = await state.client.getIdentity(cfg.identity);
    const [baseline, evaluated, overrides] = await Promise.all([
      state.client.getBaseline(),
      state.client.getIdentityFlags(cfg.identity),
      state.identity ? state.client.getOverrides(state.identity.id) : new Map(),
    ]);
    state.rows = buildRows(baseline, evaluated, overrides);
    $('who').textContent = cfg.identity;
    $('status').textContent = `${state.rows.length} flags`;
    render();
  } catch (e) {
    $('status').textContent = 'error';
    showError(e);
  }
}

function render() {
  const q = $('search').value.trim().toLowerCase();
  const ul = $('flags');
  ul.replaceChildren();
  for (const row of state.rows.filter((r) => r.name.toLowerCase().includes(q))) {
    const li = document.createElement('li');
    li.className = row.overridden ? 'over' : '';

    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.checked = row.enabled;
    toggle.addEventListener('change', () => apply(row, { enabled: toggle.checked, value: row.value }));

    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = row.name;

    const right = document.createElement('span');
    if (row.overridden) {
      const b = document.createElement('span');
      b.className = 'badge';
      b.textContent = 'overridden';
      right.append(b);
    }

    const meta = document.createElement('span');
    meta.className = 'meta';
    const val = document.createElement('input');
    val.placeholder = 'value';
    val.value = row.value ?? '';
    val.addEventListener('change', () => apply(row, { enabled: toggle.checked, value: val.value }));
    meta.append(val);
    if (row.overridden) {
      const reset = document.createElement('button');
      reset.className = 'ghost';
      reset.textContent = 'Reset';
      reset.addEventListener('click', () => reset1(row));
      meta.append(reset);
    }
    li.append(toggle, name, right, meta);
    ul.append(li);
  }
}

async function guard(fn) {
  if (state.busy) return;
  state.busy = true;
  showError(null);
  try {
    await fn();
    if ($('auto-reload').checked) reloadActiveTab();
  } catch (e) {
    showError(e);
  } finally {
    state.busy = false;
    await load();
  }
}

async function updateExpiries(fn) {
  const { expiries = [] } = await chrome.storage.local.get('expiries');
  await chrome.storage.local.set({ expiries: fn(expiries) });
  chrome.runtime.sendMessage({ type: 'expiries-changed' }).catch(() => {});
}

const apply = (row, next) => guard(async () => {
  const { client, cfg } = state;
  const identity = state.identity || (state.identity = await client.getIdentity(cfg.identity, { create: true }));
  const existing = row.overrideId ? { id: row.overrideId } : null;
  const saved = await client.setOverride(identity.id, row.id, next, existing);
  const ttlMs = Number($('ttl').value);
  await updateExpiries((l) => schedule(l, { overrideId: saved?.id ?? row.overrideId, identityId: identity.id }, ttlMs));
});

const reset1 = (row) => guard(async () => {
  await state.client.removeOverride(state.identity.id, row.overrideId);
  await updateExpiries((l) => cancel(l, row.overrideId));
});

const resetAll = () => guard(async () => {
  for (const r of state.rows.filter((x) => x.overridden)) {
    await state.client.removeOverride(state.identity.id, r.overrideId);
    await updateExpiries((l) => cancel(l, r.overrideId));
  }
});

function showDetected(d) {
  state.detected = d || null;
  $('detected').hidden = !d;
  if (d) $('detected-text').textContent = `${d.apiUrl} · ${d.identity ? `identity "${d.identity}"` : 'no identity seen'}`;
}

async function reloadActiveTab() {
  try {
    const tabId = chrome.devtools?.inspectedWindow?.tabId;
    if (tabId) return chrome.tabs.reload(tabId);
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id) chrome.tabs.reload(tab.id);
  } catch { /* tab not reloadable (e.g. chrome:// page) */ }
}

$('btn-settings').addEventListener('click', () => view($('view-settings').hidden ? 'settings' : 'flags'));
$('btn-refresh').addEventListener('click', load);
$('search').addEventListener('input', render);
$('btn-reset-all').addEventListener('click', resetAll);
$('auto-reload').addEventListener('change', (e) => store.set({ autoReload: e.target.checked }));
$('ttl').addEventListener('change', (e) => store.set({ ttlMs: Number(e.target.value) }));
$('btn-use-detected').addEventListener('click', () => {
  const d = state.detected;
  if (!d) return;
  $('f-apiUrl').value = d.apiUrl;
  $('f-environmentKey').value = d.environmentKey;
  if (d.identity) $('f-identity').value = d.identity;
  $('settings-msg').textContent = 'Filled in. Add your admin token, then Save.';
});
chrome.storage.onChanged?.addListener((c) => {
  if (c.detected) showDetected(c.detected.newValue);
  // The background worker removed an expired override: refresh so the panel doesn't show stale state.
  if (c.expiries && !state.busy && state.client) load();
});
$('btn-save').addEventListener('click', async () => {
  const cfg = Object.fromEntries(FIELDS.map((k) => [k, $(`f-${k}`).value.trim()]));
  if (FIELDS.some((k) => !cfg[k])) { $('settings-msg').textContent = 'All fields are required.'; return; }
  try { new URL(cfg.apiUrl); } catch { $('settings-msg').textContent = 'API URL is not a valid URL.'; return; }
  $('settings-msg').textContent = '';
  await store.set(cfg);
  state.cfg = cfg;
  view('flags');
  await load();
});

init();
