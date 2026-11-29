// Runs FlagsmithClient against an in-memory fake of the Flagsmith endpoints we use.
// `node --test test/api.test.mjs`
import test from 'node:test';
import assert from 'node:assert/strict';
import { FlagsmithClient, buildRows } from '../extension/api.js';

function fakeFlagsmith() {
  const ENV = 'ENVKEY';
  const features = [{ id: 1, name: 'dark_mode', on: false, value: null }, { id: 2, name: 'banner', on: true, value: 'hi' }];
  const identities = [];
  const overrides = []; // {id, identity, feature, enabled, feature_state_value}
  let seq = 100;
  const calls = [];

  const flagsFor = (identityId) => features.map((f) => {
    const o = overrides.find((x) => x.identity === identityId && x.feature === f.id);
    return { feature: { id: f.id, name: f.name }, enabled: o ? o.enabled : f.on, feature_state_value: o ? o.feature_state_value : f.value };
  });

  const fetchImpl = async (url, { method = 'GET', headers = {}, body } = {}) => {
    const u = new URL(url);
    const p = u.pathname;
    const b = body ? JSON.parse(body) : undefined;
    calls.push({ method, p, headers });
    const json = (data, status = 200) => ({ ok: status < 400, status, text: async () => (data === null ? '' : JSON.stringify(data)) });
    const admin = headers.Authorization === 'Token tok';
    const sdk = headers['X-Environment-Key'] === ENV;
    let m;
    if (p === '/api/v1/flags/' && sdk) return json(flagsFor(-1));
    if (p === '/api/v1/identities/' && sdk) {
      const ident = identities.find((i) => i.identifier === u.searchParams.get('identifier'));
      return json({ flags: flagsFor(ident?.id ?? -1) });
    }
    if (!admin) return json({ detail: 'nope' }, 401);
    if (p === `/api/v1/environments/${ENV}/`) return json({ id: 7, api_key: ENV });
    if (p === `/api/v1/environments/${ENV}/identities/`) {
      if (method === 'POST') { const i = { id: ++seq, identifier: b.identifier }; identities.push(i); return json(i, 201); }
      return json({ results: identities.filter((i) => i.identifier.includes(u.searchParams.get('q') || '')) });
    }
    if ((m = p.match(/identities\/(\d+)\/featurestates\/(?:(\d+)\/)?$/))) {
      const iid = +m[1];
      if (method === 'GET') return json({ results: overrides.filter((o) => o.identity === iid) });
      if (method === 'POST') { assert.equal(b.environment, 7); const o = { id: ++seq, identity: iid, ...b }; overrides.push(o); return json(o, 201); }
      const idx = overrides.findIndex((o) => o.id === +m[2]);
      if (idx < 0) return json({ detail: 'missing' }, 404);
      if (method === 'PUT') { overrides[idx] = { ...overrides[idx], ...b }; return json(overrides[idx]); }
      if (method === 'DELETE') { overrides.splice(idx, 1); return { ok: true, status: 204, text: async () => '' }; }
    }
    return json({ detail: 'not found' }, 404);
  };
  return { fetchImpl, calls, overrides };
}

const cfg = { apiUrl: 'http://x:8000/', environmentKey: 'ENVKEY', adminToken: 'tok' };

test('override only affects the chosen identity; reset removes it', async () => {
  const fake = fakeFlagsmith();
  const c = new FlagsmithClient(cfg, fake.fetchImpl);

  assert.equal(await c.getIdentity('alice'), null);
  const alice = await c.getIdentity('alice', { create: true });
  await c.getIdentity('bob', { create: true });

  await c.setOverride(alice.id, 1, { enabled: true, value: '' });
  assert.equal(fake.overrides.length, 1);

  const aliceFlags = await c.getIdentityFlags('alice');
  const bobFlags = await c.getIdentityFlags('bob');
  assert.equal(aliceFlags.find((f) => f.name === 'dark_mode').enabled, true);
  assert.equal(bobFlags.find((f) => f.name === 'dark_mode').enabled, false);
  assert.equal((await c.getBaseline()).find((f) => f.name === 'dark_mode').enabled, false);

  const ov = await c.getOverrides(alice.id);
  const rows = buildRows(await c.getBaseline(), aliceFlags, ov);
  assert.deepEqual(rows.map((r) => [r.name, r.overridden]), [['banner', false], ['dark_mode', true]]);

  // updating uses PUT on the existing override, not a second POST
  await c.setOverride(alice.id, 1, { enabled: false, value: 'x' }, { id: rows[1].overrideId });
  assert.equal(fake.overrides.length, 1);
  assert.equal(fake.overrides[0].feature_state_value, 'x');

  await c.removeOverride(alice.id, rows[1].overrideId);
  assert.equal(fake.overrides.length, 0);
  assert.equal((await c.getIdentityFlags('alice')).find((f) => f.name === 'dark_mode').enabled, false);
});

test('never writes to environment-level feature states', async () => {
  const fake = fakeFlagsmith();
  const c = new FlagsmithClient(cfg, fake.fetchImpl);
  const a = await c.getIdentity('alice', { create: true });
  await c.setOverride(a.id, 2, { enabled: false, value: 'bye' });
  const writes = fake.calls.filter((x) => x.method !== 'GET');
  assert.ok(writes.every((w) => w.p.includes('/identities/')), JSON.stringify(writes));
});

test('surfaces API errors with status', async () => {
  const fake = fakeFlagsmith();
  const c = new FlagsmithClient({ ...cfg, adminToken: 'wrong' }, fake.fetchImpl);
  await assert.rejects(() => c.getIdentity('alice'), /401/);
});
