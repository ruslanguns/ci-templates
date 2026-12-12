import { fastlaneMetadata } from './listing.mjs';
import { assertion } from './api.mjs';
import { createPrivateKey, sign } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isAbsolute } from 'node:path';

function localKey(prefix) {
  if (!prefix || !prefix.split('/').every(part => /^[a-zA-Z0-9][\w.-]*$/.test(part))) {
    throw new Error('Invalid pass prefix');
  }
  const read = entry => execFileSync('pass', ['show', prefix + '/' + entry], {
    encoding: 'utf8', stdio: 'pipe', timeout: 15000, maxBuffer: 16384,
  }).trim();
  return {
    issuer_id: read('issuer-id'),
    key_id: read('distribution/key-id'),
    key: read('distribution/private-key'),
  };
}

function jwt(key) {
  const signingKey = createPrivateKey(key.key);
  if (!key.key_id || !key.issuer_id || signingKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new Error('Invalid Apple signing key');
  }
  const now = Math.floor(Date.now() / 1000);
  return assertion({ alg: 'ES256', kid: key.key_id, typ: 'JWT' }, {
    iss: key.issuer_id, iat: now, exp: now + 300, aud: 'appstoreconnect-v1',
  }, data => sign('sha256', data, { key: signingKey, dsaEncoding: 'ieee-p1363' }));
}

export async function safari({ mode, version, file, env = process.env, request = fetch, notes, metadata }) {
  const { ASC_KEY_PATH: path, SAFARI_BUNDLE_ID: bundle, APPLE_TEAM_ID: team } = env;
  const local = Object.hasOwn(env, 'ASC_PASS_PREFIX');
  if (local && (mode !== 'status' || env.GITHUB_ACTIONS || path)) {
    throw new Error('Use pass only for local Safari status without a key file');
  }
  if ((!local && !isAbsolute(path || '')) || !/^[a-zA-Z0-9.-]+\.[a-zA-Z0-9-]+$/.test(bundle || '')) {
    throw new Error('Provide a Safari bundle ID and an App Store Connect key');
  }
  let token;
  try {
    token = jwt(local ? localKey(env.ASC_PASS_PREFIX) : JSON.parse(readFileSync(path, 'utf8')));
  } catch {
    throw new Error('Could not load the App Store Connect distribution key');
  }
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
  if (record && state !== 'PREPARE_FOR_SUBMISSION') {
    if (['READY_FOR_SALE', 'READY_FOR_DISTRIBUTION'].includes(state)) return { state: 'published' };
    if (['REJECTED', 'METADATA_REJECTED', 'DEVELOPER_REJECTED'].includes(state)) return { state: 'rejected' };
    if (['IN_REVIEW', 'WAITING_FOR_REVIEW', 'PENDING_APPLE_RELEASE', 'PROCESSING_FOR_APP_STORE'].includes(state)) return { state: 'pending' };
    return { state: 'unknown' };
  }
  const otherDraft = !record && await get('apps/' + app.id + '/appStoreVersions', {
    'filter[platform]': 'MAC_OS', 'filter[appStoreState]': 'PREPARE_FOR_SUBMISSION',
  });
  if (otherDraft) return { state: 'blocked' };
  const previous = await get('preReleaseVersions', {
    'filter[app]': app.id, 'filter[platform]': 'MAC_OS', 'filter[version]': version,
  });
  if (previous) return { state: 'processing' };
  if (mode === 'status') return { state: record ? 'draft' : 'absent' };
  if (mode !== 'submit' || process.platform !== 'darwin' || !/^[A-Z0-9]{10}$/.test(team || '') || !notes) {
    throw new Error('Safari submission requires macOS, APPLE_TEAM_ID and release notes');
  }
  if (metadata) {
    notes += '.localized';
    fastlaneMetadata(metadata, notes);
  }
  execFileSync('bash', [fileURLToPath(new URL('safari.sh', import.meta.url)), 'submit', file, version, notes],
    { env, stdio: 'inherit', timeout: 1200000 });
  return { state: 'submitted' };
}
