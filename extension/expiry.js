// Pure bookkeeping for auto-expiring overrides, so a forgotten override can't linger.
// Entries: { overrideId, identityId, at }  (at = epoch ms when it should be removed)

export const TTL_OPTIONS = [
  { label: 'Never', ms: 0 },
  { label: '15 min', ms: 15 * 60_000 },
  { label: '1 hour', ms: 60 * 60_000 },
  { label: '8 hours', ms: 8 * 60 * 60_000 },
];

/** Add or replace the expiry for an override; ttlMs <= 0 clears it. */
export function schedule(list, { overrideId, identityId }, ttlMs, now = Date.now()) {
  const rest = list.filter((e) => e.overrideId !== overrideId);
  return ttlMs > 0 ? [...rest, { overrideId, identityId, at: now + ttlMs }] : rest;
}

export const cancel = (list, overrideId) => list.filter((e) => e.overrideId !== overrideId);

export const split = (list, now = Date.now()) => ({
  due: list.filter((e) => e.at <= now),
  pending: list.filter((e) => e.at > now),
});

export const nextAlarm = (list) => (list.length ? Math.min(...list.map((e) => e.at)) : null);
