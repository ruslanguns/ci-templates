import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { firefox } from './firefox.mjs';

const env = { AMO_ISSUER: 'test-issuer', AMO_SECRET: 'test-secret', FIREFOX_ADDON_ID: 'test@example.invalid' };

function response(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

async function archives() {
  const folder = await mkdtemp(join(tmpdir(), 'firefox-amo-'));
  const file = join(folder, 'sample-v1.2.3-firefox.zip');
  const source = join(folder, 'source.zip');
  await writeFile(file, 'extension');
  await writeFile(source, 'source');
  return { folder, file, source };
}

test('submits a validated listed version with reviewer source', async () => {
  const paths = await archives();
  const calls = [];
  try {
    const request = async (url, options) => {
      calls.push({ url, options });
      if (calls.length === 1) return response({}, 404);
      if (calls.length === 2) return response({ uuid: 'upload-1' });
      if (calls.length === 3) return response({ processed: true, valid: true });
      return response({ id: 91, version: '1.2.3' }, 201);
    };
    const result = await firefox({ mode: 'submit', version: '1.2.3', file: paths.file, source: paths.source, env, request });
    assert.deepEqual(result, { state: 'submitted', id: '91' });
    assert.equal(calls.length, 4);
    assert.equal(new URL(calls[2].url).searchParams.get('addon'), env.FIREFOX_ADDON_ID);
    assert.match(calls[1].options.body.get('upload').name, /firefox\.zip$/u);
    assert.equal(calls[1].options.body.get('channel'), 'listed');
    assert.match(calls[3].options.body.get('source').name, /source\.zip$/u);
  } finally {
    await rm(paths.folder, { recursive: true, force: true });
  }
});
test('does not upload over an existing version', async () => {
  const paths = await archives();
  let calls = 0;
  try {
    const result = await firefox({
      mode: 'submit',
      version: '1.2.3',
      file: paths.file,
      source: paths.source,
      env,
      request: async () => {
        calls += 1;
        return response({ id: 44, file: { status: 'public' } });
      },
    });
    assert.deepEqual(result, { state: 'published', id: '44' });
    assert.equal(calls, 1);
  } finally {
    await rm(paths.folder, { recursive: true, force: true });
  }
});

test('returns rejected when AMO validation rejects the upload', async () => {
  const paths = await archives();
  let calls = 0;
  try {
    const result = await firefox({
      mode: 'submit',
      version: '1.2.3',
      file: paths.file,
      source: paths.source,
      env,
      request: async (url) => {
        calls += 1;
        return calls === 1 ? response({}, 404) : response({ uuid: 'upload-2', processed: true, valid: false, validation: { valid: false } });
      },
    });
    assert.deepEqual(result, { state: 'rejected', id: 'upload-2' });
    assert.equal(calls, 3);
  } finally {
    await rm(paths.folder, { recursive: true, force: true });
  }
});

test('status reports an absent version without attempting a write', async () => {
  let calls = 0;
  const result = await firefox({ mode: 'status', version: '9.9.9', env, request: async () => {
    calls += 1;
    return response({}, 404);
  } });
  assert.deepEqual(result, { state: 'absent' });
  assert.equal(calls, 1);
});
