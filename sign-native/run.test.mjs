import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { sign } from './run.mjs';

test('a failed signing adapter leaves no temporary credential', () => {
  let path;
  const env = { SIGN_SCRIPT: 'test.sh', SIGN_FILE_BASE64: Buffer.from('fixture').toString('base64') };
  assert.throws(() => sign('darwin', env, (_, args, { env }) => {
    path = env.SIGN_FILE;
    assert.equal(env.SIGN_FILE_BASE64, undefined);
    assert.equal(readFileSync(path, 'utf8'), 'fixture');
    return { status: 1 };
  }), /adapter failed/);
  assert.ok(path && !existsSync(path));
});
