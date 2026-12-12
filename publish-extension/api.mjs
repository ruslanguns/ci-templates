// Never log response bodies or authentication values from store requests.
export async function json(request, url, init, allowMissing = false, operation = 'Store request') {
  const response = await request(url, { ...init, signal: AbortSignal.timeout(30000), redirect: 'error' });
  if (allowMissing && response.status === 404) return null;
  if (!response.ok) {
    let hint = '';
    if (response.status === 400 && operation.startsWith('Chrome ')) {
      // Only emit fixed labels. Store errors can contain private listing data.
      const error = await response.json().catch(() => null);
      const message = error?.error?.message;
      if (typeof message === 'string') {
        if (/justification|privacy|permission/i.test(message)) hint = ' Check privacy and permission justifications.';
        else if (/version/i.test(message)) hint = ' Check the version already uploaded.';
        else if (/store listing|screenshot|description|metadata/i.test(message)) hint = ' Check required listing fields.';
      }
    }
    throw new Error(operation + ' failed (HTTP ' + response.status + ')' + hint);
  }
  const body = await response.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid store response');
  return body;
}

export function assertion(header, claims, sign) {
  const data = [header, claims].map(value => Buffer.from(JSON.stringify(value)).toString('base64url')).join('.');
  return data + '.' + sign(Buffer.from(data)).toString('base64url');
}
