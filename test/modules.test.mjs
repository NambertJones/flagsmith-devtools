import test from 'node:test';
import assert from 'node:assert/strict';
import { detectFromRequest, mergeDetected } from '../extension/detect.js';
import { schedule, cancel, split, nextAlarm } from '../extension/expiry.js';

const H = [{ name: 'X-Environment-Key', value: 'KEY1' }];

test('detects env key and identity from identities POST (self-hosted path prefix kept)', () => {
  const d = detectFromRequest({
    url: 'https://flags.corp.example/flagsmith/api/v1/identities/',
    method: 'POST', headers: H, postData: JSON.stringify({ identifier: 'alice', traits: [] }),
  });
  assert.deepEqual(d, { apiUrl: 'https://flags.corp.example/flagsmith', environmentKey: 'KEY1', identity: 'alice' });
});

test('detects identity from GET query and ignores unrelated or keyless requests', () => {
  assert.equal(detectFromRequest({ url: 'http://l:8000/api/v1/identities/?identifier=bob%40x.io', headers: H }).identity, 'bob@x.io');
  assert.equal(detectFromRequest({ url: 'http://l:8000/api/v1/flags/', headers: [] }), null);
  assert.equal(detectFromRequest({ url: 'http://l:8000/other', headers: H }), null);
  assert.equal(detectFromRequest({ url: 'not a url', headers: H }), null);
  assert.equal(detectFromRequest({ url: 'http://l:8000/api/v1/flags/', headers: H }).identity, undefined);
});

test('mergeDetected keeps a known identity when a later request is anonymous', () => {
  const a = { apiUrl: 'http://l', environmentKey: 'K', identity: 'alice' };
  assert.equal(mergeDetected(a, { apiUrl: 'http://l', environmentKey: 'K' }).identity, 'alice');
  assert.equal(mergeDetected(a, { apiUrl: 'http://l', environmentKey: 'OTHER' }).environmentKey, 'OTHER');
});

test('expiry schedule / cancel / split', () => {
  let l = schedule([], { overrideId: 1, identityId: 9 }, 1000, 0);
  l = schedule(l, { overrideId: 2, identityId: 9 }, 5000, 0);
  l = schedule(l, { overrideId: 1, identityId: 9 }, 3000, 0); // replaces, not duplicates
  assert.equal(l.length, 2);
  assert.equal(nextAlarm(l), 3000);
  const { due, pending } = split(l, 3000);
  assert.deepEqual(due.map((e) => e.overrideId), [1]);
  assert.deepEqual(pending.map((e) => e.overrideId), [2]);
  assert.equal(schedule(l, { overrideId: 2, identityId: 9 }, 0).length, 1); // ttl 0 = never
  assert.equal(cancel(l, 1).length, 1);
  assert.equal(nextAlarm([]), null);
});
