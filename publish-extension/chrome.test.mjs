import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chrome } from './chrome.mjs';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const env = {
  CHROME_PUBLISHER_ID: 'publisher',
  CHROME_EXTENSION_ID: 'extension',
  CHROME_SERVICE_ACCOUNT_JSON: JSON.stringify({
    client_email: 'publisher@example.iam.gserviceaccount.com',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    private_key_id: 'test-key',
  }),
};

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() { return body; },
  };
}

function mockRequest({ statusBody, uploadBody, publishBody }) {
  const calls = [];
  const request = async (url, init = {}) => {
    calls.push({ url, init });
    if (url === 'https://oauth2.googleapis.com/token') return response({ access_token: 'test-token' });
    if (url.endsWith(':fetchStatus')) return response(statusBody);
    if (url.includes('/upload/')) return response(uploadBody);
    if (url.endsWith(':publish')) return response(publishBody);
    throw new Error('unexpected request');
  };
  request.calls = calls;
  return request;
}

async function zipFixture(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'chrome-store-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'chrome.zip');
  await writeFile(file, 'verified zip bytes');
  return file;
}

test('does not replace a different pending review', async () => {
  const request = mockRequest({
    statusBody: {
      itemId: 'extension',
      submittedItemRevisionStatus: {
        state: 'PENDING_REVIEW',
        distributionChannels: [{ crxVersion: '9.9.9' }],
      },
    },
  });
  const result = await chrome({ mode: 'submit', version: '1.2.3', file: 'C:/verified/chrome.zip', env, request });
  assert.deepEqual(result, { state: 'blocked', id: 'extension' });
  assert.equal(request.calls.length, 2);
  assert.ok(request.calls.every(({ url }) => !url.includes('/upload/')));
});

test('uploads only a validated version, then submits it', async t => {
  const file = await zipFixture(t);
  const request = mockRequest({
    statusBody: { itemId: 'extension', publishedItemRevisionStatus: {
      state: 'PUBLISHED', distributionChannels: [{ crxVersion: '1.2.2' }],
    } },
    uploadBody: { itemId: 'extension', uploadState: 'SUCCEEDED', crxVersion: '1.2.3' },
    publishBody: { itemId: 'extension', state: 'PENDING_REVIEW' },
  });
  const result = await chrome({ mode: 'submit', version: '1.2.3', file, env, request });
  assert.deepEqual(result, { state: 'submitted', id: 'extension' });
  assert.equal(request.calls.length, 4);
  const upload = request.calls[2];
  assert.equal(upload.url, 'https://chromewebstore.googleapis.com/upload/v2/publishers/publisher/items/extension:upload');
  assert.equal(upload.init.headers['content-type'], 'application/zip');
  assert.equal(Buffer.from(upload.init.body).toString(), 'verified zip bytes');
  assert.equal(request.calls[3].init.body, '{}');
});

test('submission tokens require an isolated first dispatch and matching version', async t => {
  const trial = {
    CHROME_PUBLISHER_ID: 'publisher', CHROME_EXTENSION_ID: 'extension', CHROME_SUBMISSION_TOKEN: 'fixture',
    GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_RUN_ATTEMPT: '1',
    GITHUB_REF: 'refs/heads/main', CONFIRM_VERSION: '1.2.3',
  };
  const request = mockRequest({
    statusBody: { itemId: 'extension', publishedItemRevisionStatus: {
      state: 'PUBLISHED', distributionChannels: [{ crxVersion: '1.2.2' }],
    } },
    uploadBody: { itemId: 'extension', uploadState: 'SUCCEEDED', crxVersion: '1.2.3' },
    publishBody: { state: 'PENDING_REVIEW' },
  });
  const submit = { mode: 'submit', version: '1.2.3', file: await zipFixture(t), env: trial, request };
  for (const change of [
    { CHROME_SUBMISSION_TOKEN: '' }, { CHROME_ACCESS_TOKEN: 'read' }, { CHROME_SERVICE_ACCOUNT_JSON: '{}' },
    { GITHUB_ACTIONS: '' }, { GITHUB_EVENT_NAME: 'push' }, { GITHUB_RUN_ATTEMPT: '2' },
    { GITHUB_REF: 'refs/heads/other' }, { CONFIRM_VERSION: '1.2.2' },
  ]) await assert.rejects(chrome({ ...submit, env: { ...trial, ...change } }), /Chrome/);
  await assert.rejects(chrome({ ...submit, mode: 'status' }), /Chrome/);
  assert.equal(request.calls.length, 0);
  assert.equal((await chrome(submit)).state, 'submitted');
  assert.deepEqual(request.calls.map(c => c.url.split(':').at(-1)), ['fetchStatus', 'upload', 'publish']);
  assert.ok(request.calls.every(c => c.init.headers.authorization === 'Bearer fixture'));
  request.calls.length = 0;
  await assert.rejects(chrome({ ...submit, env: { ...trial, CHROME_CONFIRMED_DRAFT: '1.2.2' } }), /draft/);
  assert.deepEqual(request.calls.map(c => c.url.split(':').at(-1)), ['fetchStatus']);
  request.calls.length = 0;
  const draft = { ...submit, env: { ...trial, CHROME_CONFIRMED_DRAFT: '1.2.3' } };
  assert.equal((await chrome(draft)).state, 'submitted');
  assert.deepEqual(request.calls.map(c => c.url.split(':').at(-1)), ['fetchStatus', 'publish']);
});

test('reports rejected upload without attempting publication', async t => {
  const file = await zipFixture(t);
  const request = mockRequest({
    statusBody: { itemId: 'extension', publishedItemRevisionStatus: {
      state: 'PUBLISHED', distributionChannels: [{ crxVersion: '1.2.2' }],
    } },
    uploadBody: { itemId: 'extension', uploadState: 'FAILED' },
  });
  const result = await chrome({ mode: 'submit', version: '1.2.3', file, env, request });
  assert.deepEqual(result, { state: 'rejected', id: 'extension' });
  assert.equal(request.calls.length, 3);
  assert.ok(request.calls.every(({ url }) => !url.endsWith(':publish')));
});

test('fails closed when the upload version is not the requested version', async t => {
  const file = await zipFixture(t);
  const request = mockRequest({
    statusBody: { itemId: 'extension', publishedItemRevisionStatus: {
      state: 'PUBLISHED', distributionChannels: [{ crxVersion: '1.2.2' }],
    } },
    uploadBody: { itemId: 'extension', uploadState: 'SUCCEEDED', crxVersion: '1.2.4' },
  });
  const result = await chrome({ mode: 'submit', version: '1.2.3', file, env, request });
  assert.deepEqual(result, { state: 'unknown', id: 'extension' });
  assert.equal(request.calls.length, 3);
  assert.ok(request.calls.every(({ url }) => !url.endsWith(':publish')));
});

test('temporary token permits only fetchStatus and skips JSON exchange', async () => {
  const request = mockRequest({ statusBody: { itemId: 'extension', publishedItemRevisionStatus: {
    state: 'PUBLISHED', distributionChannels: [{ crxVersion: '1.2.3' }],
  } } });
  const trial = { ...env, CHROME_SERVICE_ACCOUNT_JSON: '', CHROME_ACCESS_TOKEN: 'fixture' };
  const result = await chrome({ mode: 'status', version: '1.2.3', env: trial, request });
  assert.equal(result.state, 'published');
  assert.equal(request.calls.length, 1);
  const [{ url, init }] = request.calls;
  assert.equal(url, 'https://chromewebstore.googleapis.com/v2/publishers/publisher/items/extension:fetchStatus');
  assert.equal(init.method ?? 'GET', 'GET');
  assert.equal(init.headers.authorization, 'Bearer fixture');
});

test('rejects empty or mixed temporary credentials and submission before any request', async () => {
  const request = mockRequest({});
  const trial = { ...env, CHROME_SERVICE_ACCOUNT_JSON: '', CHROME_ACCESS_TOKEN: 'fixture' };
  for (const [mode, config] of [
    ['status', { ...trial, CHROME_ACCESS_TOKEN: '' }],
    ['status', { ...trial, CHROME_ACCESS_TOKEN: '   ' }],
    ['status', { ...env, CHROME_ACCESS_TOKEN: 'fixture' }],
    ['status', { ...env, CHROME_ACCESS_TOKEN: '' }],
    ['submit', trial],
  ]) {
    await assert.rejects(chrome({ mode, env: config, request }), /temporary Chrome token/);
  }
  assert.equal(request.calls.length, 0);
});

test('a failed or mismatched Chrome lookup never retries or discloses the response', async () => {
  const trial = { ...env, CHROME_SERVICE_ACCOUNT_JSON: '', CHROME_ACCESS_TOKEN: 'fixture' };
  for (const [status, message] of [[401, 'Chrome status failed (HTTP 401)'], [200, 'Unexpected Chrome item']]) {
    let calls = 0;
    const request = async () => {
      calls++;
      return response({ itemId: 'different', detail: 'private' }, status);
    };
    await assert.rejects(chrome({ mode: 'status', env: trial, request }), { message });
    assert.equal(calls, 1);
  }
});

test('identifies a failed review request without leaking the response or retrying', async t => {
  const request = mockRequest({
    statusBody: { publishedItemRevisionStatus: { state: 'PUBLISHED', distributionChannels: [{ crxVersion: '1.2.2' }] } },
    uploadBody: { itemId: 'extension', uploadState: 'SUCCEEDED', crxVersion: '1.2.3' },
  });
  const file = await zipFixture(t);
  await assert.rejects(chrome({ mode: 'submit', version: '1.2.3', file, env,
    request: (url, opts) => url.endsWith(':publish') ? response({ error: { message: 'Missing permission justification for private data' } }, 400) : request(url, opts),
  }), { message: 'Chrome review request failed (HTTP 400) Check privacy and permission justifications.' });
  assert.equal(request.calls.filter(c => c.url.endsWith(':upload')).length, 1);
});
