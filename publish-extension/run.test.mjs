import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { signatureValid, validate } from './run.mjs';
import { safari } from './safari.mjs';

test('require an explicit target, a plain version and the trusted primary signer', () => {
  const fp = 'A'.repeat(40);
  const env = { STORE: 'safari', VERSION: '1.2.3', GITHUB_REPOSITORY: 'example/app', PREFIX: 'app', FINGERPRINT: fp };
  validate(env);
  const temporary = { ...env, STORE: 'chrome', MODE: 'status', CHROME_ACCESS_TOKEN: 'fixture' };
  validate(temporary);
  assert.throws(() => validate({ ...temporary, MODE: 'submit' }));
  assert.throws(() => validate({ ...temporary, STORE: 'firefox' }));
  const local = { ...env, MODE: 'status', ASC_PASS_PREFIX: 'example/apple', VERSION: '1.0' };
  validate(local);
  assert.throws(() => validate({ ...local, VERSION: '1.0.0', MODE: 'submit' }));
  assert.throws(() => validate({ ...local, GITHUB_ACTIONS: 'true' }));
  assert.throws(() => validate({ ...local, ASC_KEY_PATH: '/key.json' }));
  assert.throws(() => validate({ ...env, VERSION: '1.0' }));
  assert.throws(() => validate({ ...env, STORE: '../other' }));
  assert.throws(() => validate({ ...env, VERSION: '1.2.3/../main' }));
  const status = '[GNUPG:] VALIDSIG subkey 2026-01-01 1 0 4 0 1 10 00 ' + fp;
  assert.ok(signatureValid(status, fp));
  assert.ok(!signatureValid(status, 'B'.repeat(40)));
  assert.ok(!signatureValid('[GNUPG:] REVKEYSIG X\n' + status, fp));
});

test('Safari distinguishes a draft, a conflicting version and an existing review', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'apple-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { ASC_KEY_PATH: join(dir, 'key.json'), SAFARI_BUNDLE_ID: 'org.example.app' };
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  writeFileSync(env.ASC_KEY_PATH, JSON.stringify({
    key_id: 'kid', issuer_id: 'issuer', key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  }));
  const request = async (url, opts) => {
    assert.match(opts.headers.Authorization, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    assert.ok(!opts.method);
    const attributes = url.includes('/apps?') ? { bundleId: env.SAFARI_BUNDLE_ID } : { appStoreState: 'IN_REVIEW' };
    return Response.json({ data: [{ id: '1', attributes }] });
  };
  assert.deepEqual(await safari({ env, mode: 'submit', version: '1.2.3', request }), { state: 'pending' });
  const draft = async url => {
    const filter = new URL(url).searchParams;
    if (url.includes('/preReleaseVersions?')) return Response.json({ data: [] });
    if (url.includes('/apps?')) return Response.json({ data: [{ id: '1', attributes: { bundleId: env.SAFARI_BUNDLE_ID } }] });
    const match = filter.get('filter[versionString]') === '1.0' || filter.get('filter[appStoreState]') === 'PREPARE_FOR_SUBMISSION';
    return Response.json({ data: match ? [{ attributes: { appStoreState: 'PREPARE_FOR_SUBMISSION' } }] : [] });
  };
  assert.deepEqual(await safari({ env, mode: 'status', version: '1.0', request: draft }), { state: 'draft' });
  assert.deepEqual(await safari({ env, mode: 'submit', version: '1.2.0', request: draft }), { state: 'blocked' });
});
