// Never log response bodies or authentication values from store requests.
export async function json(request, url, init, allowMissing = false) {
  const response = await request(url, { ...init, signal: AbortSignal.timeout(30000), redirect: 'error' });
  if (allowMissing && response.status === 404) return null;
  if (!response.ok) throw new Error('Store request failed (HTTP ' + response.status + ')');
  const body = await response.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid store response');
  return body;
}

export function assertion(header, claims, sign) {
  const data = [header, claims].map(value => Buffer.from(JSON.stringify(value)).toString('base64url')).join('.');
  return data + '.' + sign(Buffer.from(data)).toString('base64url');
}
