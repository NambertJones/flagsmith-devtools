// Pure helpers that infer Flagsmith connection details from a page's own SDK traffic,
// so users don't have to configure anything for the app they are already looking at.

/**
 * @param {{url: string, method?: string, headers?: Array<{name:string,value:string}>, postData?: string}} req
 * @returns {{apiUrl:string, environmentKey?:string, identity?:string}|null}
 */
export function detectFromRequest(req) {
  let u;
  try { u = new URL(req.url); } catch { return null; }
  const m = u.pathname.match(/^(.*)\/api\/v1\/(identities|flags)\/?$/);
  if (!m) return null;

  const header = (req.headers || []).find((h) => h.name.toLowerCase() === 'x-environment-key');
  if (!header?.value) return null;

  const out = { apiUrl: `${u.origin}${m[1]}`, environmentKey: header.value };
  if (m[2] === 'identities') {
    const fromQuery = u.searchParams.get('identifier');
    if (fromQuery) out.identity = fromQuery;
    else if (req.postData) {
      try {
        const id = JSON.parse(req.postData)?.identifier;
        if (typeof id === 'string' && id) out.identity = id;
      } catch { /* not JSON */ }
    }
  }
  return out;
}

/** Keep the most informative detection: never lose a known identity to an anonymous request. */
export function mergeDetected(prev, next) {
  if (!next) return prev || null;
  if (!prev || prev.environmentKey !== next.environmentKey || prev.apiUrl !== next.apiUrl) return next;
  return { ...prev, ...next, identity: next.identity || prev.identity };
}
