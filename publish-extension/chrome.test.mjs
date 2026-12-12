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
