import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { consumers } from './pr.mjs';
import { affected, build } from './targets.mjs';
import { usage, reserve, timings } from './usage.mjs';

test('reserve the full batch including failed jobs and live transfers, fail closed on gaps', async () => {
  const prior = { id: 1, path: 'release.yml', head_sha: 'abc', status: 'completed', conclusion: 'failure' };
  const job = { id: 11, labels: ['windows-2022'], started_at: '2026-03-01T10:00:00Z',
    completed_at: '2026-03-01T10:01:01Z', status: 'completed', conclusion: 'failure' };
  const api = path => {
    if (path.includes('/runs?')) return { total_count: 2, workflow_runs: [prior, { ...prior, id: 2, status: 'in_progress' }] };
    if (path.includes('/artifacts?')) return { total_count: 2, artifacts: [
      { id: 7, expired: false, size_in_bytes: 100 }, { id: 8, expired: true, size_in_bytes: 1 << 24 },
    ] };
    assert.match(path, /runs\/1\/jobs\?filter=all/);
    return { total_count: 1, jobs: [job] };
  };
  const read = () => usage({ repo: 'example/app', workflow: prior.path, sha: 'abc', runId: '2', api });
  const used = await read();
  const demand = { minutes: { windows: 5 }, mib: 3 };
  const limits = { minutes: { windows: 7 }, liveMiB: 4 };
  assert.deepEqual(used.minutes, { windows: 2 });
  assert.equal(used.liveMiB, 1);
  assert.throws(() => reserve(used, demand, limits), /recovery/);
  reserve(used, demand, limits, true);
  assert.throws(() => reserve(used, demand, { ...limits, liveMiB: 3 }, true), /artifact/);
  assert.throws(() => reserve(used, demand, { ...limits, minutes: { windows: 6 } }, true), /Monthly/);
  prior.conclusion = 'success';
  const released = await read();
  assert.throws(() => reserve(released, demand, limits, true), /Already released/);
  job.labels = ['self-hosted', 'linux', 'x64', 'loop-pilot'];
  const local = await read();
  assert.equal(local.privateMinutes, 2);
  assert.deepEqual(local.minutes, {});
  assert.equal(local.liveMiB, 1);
  const begun = job.started_at;
  Object.assign(job, { conclusion: 'cancelled', started_at: '2026-03-01T10:01:02Z', runner_name: null });
  assert.equal((await read()).privateMinutes, 0);
  job.runner_name = 'linux';
  await assert.rejects(read, /account/);
  Object.assign(job, { conclusion: 'failure', started_at: begun });
  job.labels = [];
  await assert.rejects(read, /account/);
});

test('timings count overlapping runners once and report gaps separately', async () => {
  const jobs = [[0, 10], [5, 12], [15, 20]].map(([start, end], id) => ({
    id, started_at: new Date(start * 1000).toISOString(), completed_at: new Date(end * 1000).toISOString(),
  }));
  const result = await timings('example/app', '7', path => path.includes('/attempts/2/jobs')
    ? { total_count: 3, jobs } : { status: 'completed', run_attempt: 2 });
  assert.deepEqual([result.elapsedSeconds, result.runnerSeconds, result.idleSeconds], [20, 22, 3]);
});

test('shared paths select all owners, unclassified changes never skip a target', () => {
  const targets = { a: { paths: ['src/**', 'api/**'], exclude: ['src/b/**'] }, b: { paths: ['src/b/**', 'api/**'] } };
  const select = files => affected({ targets, ignore: ['docs/**'] }, files);
  assert.deepEqual(select(['docs/guide.md']), []);
  assert.deepEqual(select(['src/b/file']), ['b']);
  const graph = ['app', 'view', 'api', 'other'].map((name, i) => ({ name, dir: name, deps: [['view'], ['api'], [], []][i] }));
  assert.deepEqual(consumers(graph, ['api/source']), graph.slice(0, 3));
  assert.deepEqual(consumers(graph, ['view/source']), graph.slice(0, 2));
  assert.deepEqual(consumers(graph, ['deleted/source']), graph);
  for (const files of [null, ['api/types'], ['config']]) assert.deepEqual(select(files), ['a', 'b']);
});

test('candidate reuse requires a clean source and unchanged output bytes', t => {
  const dir = mkdtempSync(join(tmpdir(), 'candidate-'));
  const original = process.cwd();
  t.after(() => { process.chdir(original); rmSync(dir, { recursive: true, force: true }); });
  process.chdir(dir);
  const git = (...args) => execFileSync('git', args, { stdio: 'pipe' });
  git('init', '-q');
  writeFileSync('.gitignore', 'app.bin\n');
  git('add', '.gitignore');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.org', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture');
  const target = { build: [process.execPath, '-e', "require('node:fs').writeFileSync('app.bin','ok')"], outputs: ['app.bin'] };
  const run = () => build('app', target, { candidate: true });
  const first = run();
  assert.equal(run().reused, true);
  writeFileSync('app.bin', 'tampered');
  const rebuilt = run();
  assert.ok(!rebuilt.reused);
  assert.deepEqual(rebuilt.outputs, first.outputs);
  writeFileSync('untracked', 'changed');
  assert.throws(run, /isolate/);
});

test('read a busy month past 250 runs and reject incomplete or oversized history', async () => {
  let total = 318;
  const api = async path => {
    if (path.includes('/artifacts?')) return { total_count: 0, artifacts: [] };
    if (path.includes('/jobs?')) return { total_count: 0, jobs: [] };
    const start = (Number(new URLSearchParams(path.split('?')[1]).get('page')) - 1) * 100;
    return { total_count: total, workflow_runs: Array.from({ length: Math.min(100, 318 - start) },
      (_, i) => ({ id: start + i + 1, path: 'pr.yml', head_sha: 'abc', status: 'completed', conclusion: 'skipped' })) };
  };
  const read = () => usage({ repo: 'example/app', api });
  assert.equal((await read()).jobs, 0);
  total = 319;
  await assert.rejects(read, /truncated/);
  total = 501;
  await assert.rejects(read, /Unbounded/);
});

test('private releases check storage, active work and this revision without monthly job history', async () => {
  const sha = 'a'.repeat(40);
  const prior = { id: 1, path: 'release.yml', head_sha: sha, status: 'completed', conclusion: 'failure' };
  const current = { ...prior, id: 2, status: 'in_progress' };
  let busy = false;
  const api = path => {
    if (path.includes('/artifacts?')) return { total_count: 1, artifacts: [{ id: 3, expired: false, size_in_bytes: 10 }] };
    assert.match(path, /runs\?(head_sha|status)=/);
    const runs = path.includes('head_sha=' + sha) ? [prior, current] :
      path.includes('status=in_progress') ? [current] : busy && path.includes('status=queued') ? [{ id: 4 }] : [];
    return { total_count: runs.length, workflow_runs: runs };
  };
  const read = () => usage({ repo: 'example/app', privateOnly: true, workflow: prior.path, sha, runId: '2', api });
  const demand = { minutes: {}, mib: 3 };
  const used = await read();
  assert.throws(() => reserve(used, demand, { liveMiB: 4 }), /recovery/);
  reserve(used, demand, { liveMiB: 4 }, true);
  assert.throws(() => reserve(used, demand, { liveMiB: 3 }, true), /artifact/);
  prior.conclusion = 'success';
  const awaited = await read();
  assert.throws(() => reserve(awaited, demand, { liveMiB: 4 }, true), /Already released/);
  busy = true;
  await assert.rejects(read, /Another run/);
});
