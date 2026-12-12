import { assertion } from './api.mjs';
import { sign } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isAbsolute } from 'node:path';

function jwt(key) {
  const now = Math.floor(Date.now() / 1000);
  return assertion({ alg: 'ES256', kid: key.key_id, typ: 'JWT' }, {
    iss: key.issuer_id, iat: now, exp: now + 300, aud: 'appstoreconnect-v1',
  }, data => sign('sha256', data, { key: key.key, dsaEncoding: 'ieee-p1363' }));
}

export async function safari({ mode, version, file, env = process.env, request = fetch, notes }) {
  const { ASC_KEY_PATH: path, SAFARI_BUNDLE_ID: bundle, APPLE_TEAM_ID: team } = env;
  if (!isAbsolute(path || '') || !/^[a-zA-Z0-9.-]+\.[a-zA-Z0-9-]+$/.test(bundle || '')) {
    throw new Error('Provide ASC_KEY_PATH and SAFARI_BUNDLE_ID');
  }
  const token = jwt(JSON.parse(readFileSync(path, 'utf8')));
  async function get(resource, filters) {
    const query = new URLSearchParams(filters);
    const response = await request('https://api.appstoreconnect.apple.com/v1/' + resource + '?' + query,
      { headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error('App Store Connect lookup failed (' + response.status + ')');
    const body = await response.json();
    if (!Array.isArray(body.data) || body.data.length > 1 || body.links?.next) throw new Error('Ambiguous App Store record');
    return body.data[0];
  }
  const app = await get('apps', { 'filter[bundleId]': bundle });
  if (!app || app.attributes.bundleId !== bundle) throw new Error('Create or verify the Mac App Store listing first');
  const record = await get('apps/' + app.id + '/appStoreVersions', {
    'filter[platform]': 'MAC_OS', 'filter[versionString]': version,
  });
  const state = record?.attributes.appStoreState;
  if (record) {
    if (['READY_FOR_SALE', 'READY_FOR_DISTRIBUTION'].includes(state)) return { state: 'published' };
    if (['REJECTED', 'METADATA_REJECTED', 'DEVELOPER_REJECTED'].includes(state)) return { state: 'rejected' };
    if (['IN_REVIEW', 'WAITING_FOR_REVIEW', 'PENDING_APPLE_RELEASE', 'PROCESSING_FOR_APP_STORE'].includes(state)) return { state: 'pending' };
    return { state: 'unknown' };
  }
  const previous = await get('preReleaseVersions', {
    'filter[app]': app.id, 'filter[platform]': 'MAC_OS', 'filter[version]': version,
  });
  if (previous) return { state: 'processing' };
  if (mode === 'status') return { state: 'absent' };
  if (mode !== 'submit' || process.platform !== 'darwin' || !/^[A-Z0-9]{10}$/.test(team || '') || !notes) {
    throw new Error('Safari submission requires macOS, APPLE_TEAM_ID and release notes');
  }
  execFileSync('bash', [fileURLToPath(new URL('safari.sh', import.meta.url)), file, version, notes],
    { env, stdio: 'inherit', timeout: 1200000 });
  return { state: 'submitted' };
}
