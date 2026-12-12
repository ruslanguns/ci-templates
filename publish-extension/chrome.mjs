import { sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { assertion, json } from './api.mjs';

const oauth = 'https://oauth2.googleapis.com/token';
const api = 'https://chromewebstore.googleapis.com';

async function accessToken(request, credentials) {
  let key;
  try { key = JSON.parse(credentials); } catch { throw new Error('Invalid Chrome service account'); }
  if (!key?.client_email || !key.private_key) throw new Error('Missing Chrome credentials');
  const now = Math.floor(Date.now() / 1000);
  const jwt = assertion({ alg: 'RS256', typ: 'JWT', kid: key.private_key_id }, {
    iss: key.client_email, scope: 'https://www.googleapis.com/auth/chromewebstore',
    aud: oauth, iat: now, exp: now + 3600,
  }, data => sign('sha256', data, key.private_key));
  const body = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt });
  const result = await json(request, oauth, { method: 'POST', body });
  if (!result.access_token) throw new Error('No Chrome access token');
  return result.access_token;
}

function stateOf(value) {
  switch (value) {
    case 'PUBLISHED': return 'published';
    case 'PENDING_REVIEW':
    case 'PUBLISHED_TO_TESTERS':
    case 'STAGED': return 'pending';
    case 'REJECTED':
    case 'CANCELLED': return 'rejected';
    default: return 'unknown';
  }
}

export function temporaryToken(env, mode, version) {
  const read = Object.hasOwn(env, 'CHROME_ACCESS_TOKEN');
  const write = Object.hasOwn(env, 'CHROME_SUBMISSION_TOKEN');
  if (!read && !write) return;
  const token = read ? env.CHROME_ACCESS_TOKEN : env.CHROME_SUBMISSION_TOKEN;
  if (read && write || env.CHROME_SERVICE_ACCOUNT_JSON || !token || /[^\x21-\x7e]/.test(token) ||
      (read && mode !== 'status')) {
    throw new Error('Expected only a temporary Chrome token for the selected mode');
  }
  if (write && (mode !== 'submit' || !version || env.CONFIRM_VERSION !== version ||
      env.GITHUB_ACTIONS !== 'true' || env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
      env.GITHUB_REF !== 'refs/heads/main' || env.GITHUB_RUN_ATTEMPT !== '1')) {
    throw new Error('Chrome submission token requires a confirmed first dispatch on main');
  }
  return token;
}

export async function chrome({ mode, version, file, env = process.env, request = fetch }) {
  const { CHROME_PUBLISHER_ID: publisher, CHROME_EXTENSION_ID: id } = env;
  if (![publisher, id].every(v => v && /^[\w-]+$/.test(v))) throw new Error('Invalid Chrome identifiers');
  const temporary = temporaryToken(env, mode, version);
  const token = temporary ?? await accessToken(request, env.CHROME_SERVICE_ACCOUNT_JSON);
  const path = '/v2/publishers/' + publisher + '/items/' + id;
  const auth = { authorization: 'Bearer ' + token };
  const current = await json(request, api + path + ':fetchStatus', { headers: auth }, false, 'Chrome status');
  if (temporary && current.itemId !== id) throw new Error('Unexpected Chrome item');
  const live = current.publishedItemRevisionStatus;
  const pending = current.submittedItemRevisionStatus;
  const matches = revision => revision?.distributionChannels?.some(c => c.crxVersion === version);
  if (matches(live)) return { state: stateOf(live.state), id };
  if (matches(pending)) return { state: stateOf(pending.state), id };
  if (pending && pending.state !== 'REJECTED') return { state: 'blocked', id };
  if (current.lastAsyncUploadState === 'IN_PROGRESS') return { state: 'processing', id };
  if (!live?.distributionChannels?.length || live.state !== 'PUBLISHED') return { state: 'unknown', id };
  if (mode === 'status') return { state: 'absent', id };
  if (mode !== 'submit') throw new Error('Invalid mode');
  // fetchStatus omits unsubmitted drafts. The operator must confirm the version in the dashboard.
  if (env.CHROME_CONFIRMED_DRAFT) {
    if (!temporary || env.CHROME_CONFIRMED_DRAFT !== version || pending ||
        current.lastAsyncUploadState === 'FAILED') throw new Error('Unconfirmed or conflicting Chrome draft');
  } else {
    const upload = await json(request, api + '/upload' + path + ':upload', {
      method: 'POST', headers: { ...auth, 'content-type': 'application/zip' }, body: await readFile(file),
    }, false, 'Chrome ZIP upload');
    if (upload.uploadState === 'FAILED') return { state: 'rejected', id };
    if (upload.uploadState === 'IN_PROGRESS') return { state: 'processing', id };
    if (upload.uploadState !== 'SUCCEEDED' || upload.crxVersion !== version || upload.itemId !== id) {
      return { state: 'unknown', id };
    }
  }
  const published = await json(request, api + path + ':publish', {
    method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: '{}',
  }, false, 'Chrome review request');
  const state = stateOf(published.state);
  return { state: state === 'pending' ? 'submitted' : state, id };
}
