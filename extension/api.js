// Minimal Flagsmith client for the identity-overrides workflow (core/Postgres API).
// Reads use the client (SDK) environment key; writes use an admin API token.

export class FlagsmithClient {
  constructor({ apiUrl, environmentKey, adminToken }, fetchImpl = globalThis.fetch.bind(globalThis)) {
    this.base = String(apiUrl || '').replace(/\/+$/, '');
    this.envKey = environmentKey;
    this.token = adminToken;
    this.fetch = fetchImpl;
    this._env = null;
  }

  async #req(path, { method = 'GET', body, admin = false } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (admin) headers.Authorization = `Token ${this.token}`;
    else headers['X-Environment-Key'] = this.envKey;
    const res = await this.fetch(`${this.base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 204) return null;
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok) {
      const msg = typeof data === 'string' ? data : JSON.stringify(data);
      throw new Error(`${method} ${path} -> ${res.status}${msg ? `: ${msg.slice(0, 200)}` : ''}`);
    }
    return data;
  }

  /** Environment-level flags (no identity, no overrides). */
  async getBaseline() {
    return normalise(await this.#req('/api/v1/flags/'));
  }

  /** Flags as evaluated for one identity, overrides applied. */
  async getIdentityFlags(identifier) {
    const data = await this.#req(`/api/v1/identities/?identifier=${encodeURIComponent(identifier)}`);
    return normalise(data.flags);
  }

  async #environment() {
    if (!this._env) this._env = await this.#req(`/api/v1/environments/${this.envKey}/`, { admin: true });
    return this._env;
  }

  /** Find the identity row, optionally creating it (overrides need a stored identity). */
  async getIdentity(identifier, { create = false } = {}) {
    const list = await this.#req(
      `/api/v1/environments/${this.envKey}/identities/?q=${encodeURIComponent(identifier)}&page_size=100`,
      { admin: true },
    );
    const found = (list?.results || []).find((i) => i.identifier === identifier);
    if (found || !create) return found || null;
    return this.#req(`/api/v1/environments/${this.envKey}/identities/`, {
      method: 'POST',
      admin: true,
      body: { identifier },
    });
  }

  /** Current overrides for an identity, keyed by feature id. */
  async getOverrides(identityId) {
    const data = await this.#req(
      `/api/v1/environments/${this.envKey}/identities/${identityId}/featurestates/?page_size=200`,
      { admin: true },
    );
    const rows = Array.isArray(data) ? data : data?.results || [];
    return new Map(rows.map((r) => [featureId(r.feature), r]));
  }

  /** Create or update an override so only `identifier` sees the new state. */
  async setOverride(identityId, featureIdValue, { enabled, value }, existing) {
    const env = await this.#environment();
    const body = {
      feature: featureIdValue,
      enabled,
      feature_state_value: value === '' ? null : value,
      environment: env.id,
      identity: identityId,
    };
    const base = `/api/v1/environments/${this.envKey}/identities/${identityId}/featurestates/`;
    if (existing) return this.#req(`${base}${existing.id}/`, { method: 'PUT', admin: true, body });
    return this.#req(base, { method: 'POST', admin: true, body });
  }

  async removeOverride(identityId, overrideId) {
    await this.#req(
      `/api/v1/environments/${this.envKey}/identities/${identityId}/featurestates/${overrideId}/`,
      { method: 'DELETE', admin: true },
    );
  }
}

const featureId = (f) => (typeof f === 'object' && f !== null ? f.id : f);

function normalise(flags) {
  return (flags || []).map((f) => ({
    id: f.feature.id,
    name: f.feature.name,
    enabled: !!f.enabled,
    value: f.feature_state_value ?? null,
  }));
}

/**
 * Merge baseline, evaluated identity flags and overrides into rows for the UI.
 * `overridden` is true when a stored override exists for that feature.
 */
export function buildRows(baseline, evaluated, overrides) {
  const base = new Map(baseline.map((f) => [f.id, f]));
  return evaluated
    .map((f) => ({
      ...f,
      overridden: overrides.has(f.id),
      overrideId: overrides.get(f.id)?.id ?? null,
      baseline: base.get(f.id) || null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
