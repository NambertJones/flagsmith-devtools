// Live end-to-end check against a running self-hosted Flagsmith (after `node scripts/seed.mjs`).
// Usage: node test/live.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FlagsmithClient, buildRows } from '../extension/api.js';

const cfg = JSON.parse(readFileSync('devtools.config.json', 'utf8'));
const c = new FlagsmithClient(cfg);
const get = async (who, name) => (await c.getIdentityFlags(who)).find((f) => f.name === name);

const alice = await c.getIdentity('live-alice', { create: true });
const bob = await c.getIdentity('live-bob', { create: true });
const base = await c.getBaseline();
const dm = base.find((f) => f.name === 'dark_mode');
console.log('baseline dark_mode =', dm.enabled);

// 1) enable dark_mode for alice only
const created = await c.setOverride(alice.id, dm.id, { enabled: !dm.enabled, value: '' });
assert.ok(created?.id, 'override created');
assert.equal((await get('live-alice', 'dark_mode')).enabled, !dm.enabled, 'alice sees override');
assert.equal((await get('live-bob', 'dark_mode')).enabled, dm.enabled, 'bob unaffected');
assert.equal((await c.getBaseline()).find((f) => f.name === 'dark_mode').enabled, dm.enabled, 'baseline unchanged');
console.log('PASS override affects only alice');

// 2) value override via PUT on the existing override
const bannerBase = base.find((f) => f.name === 'welcome_banner');
const b = await c.setOverride(alice.id, bannerBase.id, { enabled: true, value: 'hello alice' });
assert.equal((await get('live-alice', 'welcome_banner')).value, 'hello alice');
assert.equal((await get('live-bob', 'welcome_banner')).value, bannerBase.value);
await c.setOverride(alice.id, bannerBase.id, { enabled: true, value: 'v2' }, { id: b.id });
assert.equal((await get('live-alice', 'welcome_banner')).value, 'v2');
console.log('PASS value override + update');

// 3) rows reflect overrides
const rows = buildRows(base, await c.getIdentityFlags('live-alice'), await c.getOverrides(alice.id));
assert.deepEqual(rows.filter((r) => r.overridden).map((r) => r.name).sort(), ['dark_mode', 'welcome_banner']);
console.log('PASS buildRows marks overrides');

// 4) reset
for (const r of rows.filter((x) => x.overridden)) await c.removeOverride(alice.id, r.overrideId);
assert.equal((await get('live-alice', 'dark_mode')).enabled, dm.enabled);
assert.equal((await c.getOverrides(alice.id)).size, 0);
console.log('PASS reset');
console.log('ALL LIVE CHECKS PASSED');
