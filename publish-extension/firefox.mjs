import { createHmac, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { syncAMO } from './amo-listing.mjs';
import { assertion, json } from './api.mjs';

const root = 'https://addons.mozilla.org/api/v5/addons/';
const archive = async path => new Blob([await readFile(path)], { type: 'application/zip' });

export async function firefox({ mode, version, file, source, metadata, env = process.env, request = fetch }) {
  const { AMO_ISSUER: iss, AMO_SECRET: secret, FIREFOX_ADDON_ID: addon } = env;
  if (!iss || !secret || !addon) throw new Error('Missing AMO credentials or listing ID');
  function call(operation, path, body, allowMissing = false, method = body ? 'POST' : 'GET') {
    const now = Math.floor(Date.now() / 1000);
    const token = assertion({ alg: 'HS256', typ: 'JWT' }, {
      iss, jti: randomUUID(), iat: now, exp: now + 300,
    }, data => createHmac('sha256', secret).update(data).digest());
    const headers = { Authorization: 'JWT ' + token };
    if (method === 'PATCH') {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    return json(request, root + path, {
      method, headers, body,
    }, allowMissing, 'Firefox ' + operation);
  }
  const versions = 'addon/' + encodeURIComponent(addon) + '/versions/';
  const current = await call('version lookup', versions + 'v' + encodeURIComponent(version) + '/', undefined, true);
  if (current) {
    const status = current.file?.status;
    const state = status === 'public' ? 'published' : ['unreviewed', 'awaiting_review'].includes(status) ? 'pending'
      : ['disabled', 'rejected'].includes(status) ? 'rejected' : 'unknown';
    if (mode === 'submit' && metadata && ['published', 'pending'].includes(state)) {
      await syncAMO(call, addon, current, metadata);
    }
    return { state, id: String(current.id) };
  }
  if (mode === 'status') return { state: 'absent' };
  if (mode !== 'submit') throw new Error('Invalid mode');
  // AMO accepts a manifest GUID on the detail route, but full_check needs a listing ID or slug.
  const listing = await call('listing lookup', 'addon/' + encodeURIComponent(addon) + '/');
  if (!Number.isSafeInteger(listing.id) || listing.id < 1 ||
      ![String(listing.id), listing.slug, listing.guid].includes(addon)) throw new Error('Unexpected AMO listing');
  const upload = new FormData();
  upload.append('channel', 'listed');
  upload.append('upload', await archive(file), basename(file));
  const { uuid } = await call('ZIP upload', 'upload/', upload);
  if (!uuid) throw new Error('Missing AMO upload ID');
  const query = new URLSearchParams({ full_check: 'true', addon: String(listing.id) });
  for (let attempt = 0; attempt < 10; attempt++) {
    if (attempt) await pause(2500);
    const validation = await call('upload validation', 'upload/' + encodeURIComponent(uuid) + '/?' + query);
    if (!validation.processed) continue;
    if (validation.valid !== true || validation.validation?.errors > 0) return { state: 'rejected', id: uuid };
    const submission = new FormData();
    submission.append('upload', uuid);
    submission.append('source', await archive(source), basename(source));
    const result = await call('review request', versions, submission);
    if (!result.id || result.version !== version) throw new Error('Check AMO submission before retrying');
    if (metadata) await syncAMO(call, addon, result, metadata);
    return { state: 'submitted', id: String(result.id) };
  }
  throw new Error('AMO validation incomplete. Check the upload before retrying.');
}
