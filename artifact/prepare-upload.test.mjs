import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { prepareUpload } from './prepare-upload.mjs';

test('legacy paths pass through unchanged', async () => {
  const input = 'dist/**\n!dist/cache';
  assert.equal((await prepareUpload({ input })).uploadPath, input);
});

test('only the selected files fit the transfer budget', async t => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'transfer-'));
  t.after(() => fs.rm(workspace, { recursive: true, force: true }));
  const dist = path.join(workspace, 'dist');
  await fs.mkdir(dist);
  const stage = (input, maxFiles = '1') =>
    prepareUpload({ workspace, input, maxMib: '1', maxFiles, tempRoot: workspace });

  await fs.writeFile(path.join(dist, 'app.pkg'), Buffer.alloc(1024 * 1024));
  await fs.writeFile(path.join(dist, 'not-a-pkg'), 'other');
  const selected = await stage('dist/*.pkg');
  assert.deepEqual(await fs.readdir(selected.uploadPath), ['app.pkg']);
  const list = 'dist/app.pkg\ndist/not-a-pkg';
  await assert.rejects(stage(list, '2'), /exceeds max-mib/);
  await assert.rejects(stage('dist/*'), /exceeds max-files/);
  await assert.rejects(stage('dist/*.msi'), /matched no files/);
  await assert.rejects(stage('../outside'), /workspace/);
  await assert.rejects(stage('dist/*.pkg', ''), /positive integer/);
  await fs.writeFile(path.join(dist, 'app.pkg'), 'small');
  const pair = await stage(list, '2');
  assert.deepEqual((await fs.readdir(pair.uploadPath)).sort(), ['app.pkg', 'not-a-pkg']);
});
