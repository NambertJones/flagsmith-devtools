#!/usr/bin/env node
// Seeds a fresh self-hosted Flagsmith with an admin user, project, demo flags,
// and writes everything the extension needs to ./devtools.config.json.
// Usage: node scripts/seed.mjs [baseUrl]   (default http://localhost:8000)
import { writeFileSync } from 'node:fs';

const BASE = (process.argv[2] || process.env.FLAGSMITH_URL || 'http://localhost:8000').replace(/\/$/, '');
const EMAIL = process.env.SEED_EMAIL || 'admin@example.com';
const PASSWORD = process.env.SEED_PASSWORD || 'DevTools-demo-1234';

async function call(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Token ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const json = text ? safeJson(text) : null;
  return { ok: res.ok, status: res.status, json, text };
}
const safeJson = (t) => { try { return JSON.parse(t); } catch { return null; } };

async function waitForApi() {
  process.stdout.write(`Waiting for Flagsmith at ${BASE} `);
  for (let i = 0; i < 90; i++) {
    try {
      const r = await fetch(`${BASE}/health/liveness`);
      if (r.ok) { console.log(' up.'); return; }
    } catch {}
    process.stdout.write('.');
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error('Flagsmith did not become healthy in time. Check `docker compose logs flagsmith`.');
}

async function getToken() {
  let r = await call('/api/v1/auth/users/', {
    method: 'POST',
    body: { email: EMAIL, first_name: 'Dev', last_name: 'Tools', password: PASSWORD, re_password: PASSWORD },
  });
  if (r.ok && r.json?.key) return r.json.key;
  r = await call('/api/v1/auth/login/', { method: 'POST', body: { email: EMAIL, password: PASSWORD } });
  if (r.ok && r.json?.key) return r.json.key;
  throw new Error(`Could not register or log in as ${EMAIL} (${r.status}): ${r.text}`);
}

const FLAGS = [
  { name: 'new_checkout', default_enabled: false, initial_value: null },
  { name: 'dark_mode', default_enabled: false, initial_value: null },
  { name: 'welcome_banner', default_enabled: true, initial_value: 'Welcome to Flagsmith DevTools!' },
  { name: 'max_items_per_page', default_enabled: true, initial_value: '10' },
];

async function main() {
  await waitForApi();
  const token = await getToken();
  console.log(`Admin user ready: ${EMAIL}`);

  let r = await call('/api/v1/organisations/', { token });
  let org = r.json?.results?.[0];
  if (!org) {
    r = await call('/api/v1/organisations/', { method: 'POST', token, body: { name: 'DevTools Demo' } });
    org = r.json;
  }
  if (!org?.id) throw new Error(`No organisation: ${r.text}`);

  r = await call(`/api/v1/projects/?organisation=${org.id}`, { token });
  let project = (Array.isArray(r.json) ? r.json : r.json?.results || []).find((p) => p.name === 'Demo App');
  if (!project) {
    r = await call('/api/v1/projects/', { method: 'POST', token, body: { name: 'Demo App', organisation: org.id } });
    project = r.json;
  }
  if (!project?.id) throw new Error(`No project: ${r.text}`);

  r = await call(`/api/v1/environments/?project=${project.id}`, { token });
  const envs = r.json?.results || r.json || [];
  let env = envs.find((e) => /development/i.test(e.name)) || envs[0];
  if (!env) {
    // Some versions don't auto-create environments for new projects.
    r = await call('/api/v1/environments/', { method: 'POST', token, body: { name: 'Development', project: project.id } });
    env = r.json;
  }
  if (!env?.api_key) throw new Error(`No environment: ${r.text}`);

  r = await call(`/api/v1/projects/${project.id}/features/?page_size=100`, { token });
  const existing = new Set((r.json?.results || []).map((f) => f.name));
  for (const f of FLAGS) {
    if (existing.has(f.name)) continue;
    const c = await call(`/api/v1/projects/${project.id}/features/`, { method: 'POST', token, body: f });
    if (!c.ok) throw new Error(`Creating flag ${f.name} failed: ${c.text}`);
  }
  console.log(`Flags ready: ${FLAGS.map((f) => f.name).join(', ')}`);

  const config = { apiUrl: BASE, environmentKey: env.api_key, adminToken: token, identity: 'alice' };
  writeFileSync('devtools.config.json', JSON.stringify(config, null, 2) + '\n');

  console.log('\nDone. Paste these into the extension settings (also saved to devtools.config.json):');
  console.log(`  API URL          ${config.apiUrl}`);
  console.log(`  Environment key  ${config.environmentKey}`);
  console.log(`  Admin API token  ${config.adminToken}`);
  console.log(`  Identity         ${config.identity}`);
  console.log(`\nDashboard: ${BASE}  (login ${EMAIL} / ${PASSWORD})`);
  console.log(`Demo app:  http://localhost:8080/?env=${config.environmentKey}&identity=${config.identity}`);
}

main().catch((e) => { console.error(`\nSeed failed: ${e.message}`); process.exit(1); });
