import { FlagsmithClient } from './api.js';
import { split, nextAlarm } from './expiry.js';

const ALARM = 'flagsmith-devtools-expiry';

async function sweep() {
  const { expiries = [], apiUrl, environmentKey, adminToken } = await chrome.storage.local.get([
    'expiries', 'apiUrl', 'environmentKey', 'adminToken',
  ]);
  const { due, pending } = split(expiries);
  const failed = [];
  if (due.length && apiUrl && environmentKey && adminToken) {
    const client = new FlagsmithClient({ apiUrl, environmentKey, adminToken });
    for (const e of due) {
      try {
        await client.removeOverride(e.identityId, e.overrideId);
      } catch (err) {
        // Already gone (404) counts as done; anything else is retried next sweep.
        if (!/-> 404/.test(String(err.message))) failed.push({ ...e, at: Date.now() + 60_000 });
      }
    }
  }
  const remaining = [...pending, ...failed];
  await chrome.storage.local.set({ expiries: remaining });
  const at = nextAlarm(remaining);
  if (at) chrome.alarms.create(ALARM, { when: Math.max(at, Date.now() + 1000) });
}

chrome.alarms.onAlarm.addListener((a) => { if (a.name === ALARM) sweep(); });
chrome.runtime.onMessage.addListener((msg) => { if (msg?.type === 'expiries-changed') sweep(); });
chrome.runtime.onStartup.addListener(sweep);
chrome.runtime.onInstalled.addListener(sweep);
