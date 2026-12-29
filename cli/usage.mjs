// GitHub adapter. This is repository operational usage, never an account invoice.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
export async function gh(path) {
  const { stdout } = await run('gh', ['api', path], {
    encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 16 << 20,
  });
  return JSON.parse(stdout);
}

async function list(api, path, key, max) {
  const items = [];
  for (let page = 1; ; page++) {
    const data = await api(path + (path.includes('?') ? '&' : '?') + 'per_page=100&page=' + page);
    if (!Array.isArray(data[key]) || !Number.isSafeInteger(data.total_count) || data.total_count > max) {
      throw new Error('Unbounded or incomplete GitHub history. Keep this batch local.');
    }
    items.push(...data[key]);
    if (items.length === data.total_count && new Set(items.map(item => item.id)).size === items.length) return items;
    if (data[key].length !== 100 || items.length >= max) throw new Error('History changed or was truncated');
  }
}

export async function usage({ repo, workflow, sha, runId, privateOnly = false, now = new Date(), api = gh }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Expected owner/repository');
  const root = 'repos/' + repo + '/actions/';
  const month = now.toISOString().slice(0, 7);
  // Only hosted or mixed plans need the account of monthly job minutes.
  // Private plans still share storage and must detect prior attempts across month boundaries.
  let runs;
  if (privateOnly) {
    if (!/^[a-f0-9]{40}$/.test(sha) || !workflow) throw new Error('Missing release identity');
    runs = await list(api, root + 'runs?head_sha=' + sha, 'workflow_runs', 500);
    for (const status of ['in_progress', 'queued', 'waiting', 'pending', 'requested']) {
      const active = await list(api, root + 'runs?status=' + status, 'workflow_runs', 500);
      if (active.some(run => !Number.isSafeInteger(run.id) || String(run.id) !== String(runId))) {
        throw new Error('Another run is active. Check capacity when it finishes.');
      }
    }
  } else {
    runs = await list(api, root + 'runs?created=%3E%3D' + month + '-01', 'workflow_runs', 500);
  }
  const artifacts = await list(api, root + 'artifacts', 'artifacts', 1000);
  const minutes = {};
  let privateMinutes = 0;
  let bytes = 0;
  let jobs = 0;
  const previous = [];
  for (const artifact of artifacts) {
    if (typeof artifact.expired !== 'boolean' || !Number.isSafeInteger(artifact.size_in_bytes) ||
        artifact.size_in_bytes < 0) throw new Error('Incomplete artifact metadata');
    if (!artifact.expired) bytes += artifact.size_in_bytes;
  }
  for (const run of runs) {
    if (!Number.isSafeInteger(run.id) || !run.path || !run.head_sha) throw new Error('Missing workflow identity');
    if (String(run.id) === String(runId)) continue; // reserve this whole run below
    if (run.status !== 'completed') throw new Error('Another run is active. Check capacity when it finishes.');
    if (run.path === workflow && run.head_sha === sha && run.conclusion !== 'skipped') {
      previous.push({ id: run.id, result: run.conclusion });
    }
  }

  if (privateOnly) return { liveMiB: Math.ceil(bytes / 1048576), previous };

  // Bounded batches avoid a serial round trip per run. Never trust a saved
  // monthly total for a release. Failed requests stop the next batch.
  const history = runs.filter(run => String(run.id) !== String(runId));
  for (let i = 0; i < history.length; i += 4) {
    await Promise.all(history.slice(i, i + 4).map(async run => {
      const entries = await list(api, root + 'runs/' + run.id + '/jobs?filter=all', 'jobs', 500);
      if (!entries.length && run.conclusion === 'success') throw new Error('Missing job history');
      for (const job of entries) {
        // Cancelled before any runner took it, a job can still carry times, and end before it starts.
        const never = job.conclusion === 'cancelled' && (!job.started_at || job.runner_name === null || job.runner_name === '');
        if (job.conclusion === 'skipped' || never) continue;
        const privateRunner = job.labels?.includes('self-hosted');
        const label = job.labels?.find(value => /^(ubuntu|macos|windows)-/.test(value));
        const duration = Date.parse(job.completed_at) - Date.parse(job.started_at);
        if ((!label && !privateRunner) || !Number.isFinite(duration) || duration < 0 || job.status !== 'completed') {
          throw new Error('Cannot account for job ' + job.id);
        }
        const elapsed = Math.max(1, Math.ceil(duration / 60000));
        if (privateRunner) privateMinutes += elapsed;
        else {
          const os = label.split('-')[0];
          minutes[os] = (minutes[os] ?? 0) + elapsed;
        }
        jobs++;
      }
    }));
  }
  return { month, jobs, minutes, privateMinutes, liveMiB: Math.ceil(bytes / 1048576), previous };
}

// The latest attempt only. Parallel jobs overlap in elapsed time but
// each occupies its own runner. Queueing and approvals can add idle gaps.
export async function timings(repo, id, api = gh) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^[1-9]\d*$/.test(id ?? '')) {
    throw new Error('Provide owner/repository and --run ID');
  }
  const path = 'repos/' + repo + '/actions/runs/' + id;
  const run = await api(path);
  if (run.status !== 'completed') throw new Error('Wait for a completed run');
  const jobs = (await list(api, path + '/attempts/' + run.run_attempt + '/jobs', 'jobs', 500))
    .filter(job => job.started_at && job.conclusion !== 'skipped')
    .map(job => {
      const start = Date.parse(job.started_at);
      const end = Date.parse(job.completed_at);
      if (!Number.isFinite(end - start) || end < start) throw new Error('Missing job timing data');
      return { name: job.name, result: job.conclusion, start, end, seconds: (end - start) / 1000 };
    }).sort((a, b) => a.start - b.start);
  if (!jobs.length) throw new Error('No runner time recorded');
  const first = jobs[0].start;
  let last = first;
  let gaps = 0;
  for (const { start, end } of jobs) {
    gaps += Math.max(0, start - last);
    last = Math.max(last, end);
  }
  return {
    id, attempt: run.run_attempt, sha: run.head_sha, result: run.conclusion,
    elapsedSeconds: (last - first) / 1000, idleSeconds: gaps / 1000,
    runnerSeconds: jobs.reduce((sum, job) => sum + job.seconds, 0),
    jobs: jobs.map(({ name, result, seconds }) => ({ name, result, seconds })),
  };
}

export function reserveCapacity(used, demand, limits) {
  for (const [os, minutes] of Object.entries(demand.minutes)) {
    const cap = limits.minutes?.[os];
    if (!Number.isSafeInteger(cap) || cap < minutes + (used.minutes[os] ?? 0)) {
      throw new Error('Monthly ' + os + ' limit insufficient for the complete batch');
    }
  }
  if (!Number.isSafeInteger(limits.liveMiB) || used.liveMiB + demand.mib > limits.liveMiB) {
    throw new Error('Live artifact budget insufficient');
  }
}

export function reserve(used, demand, limits, recovery) {
  reserveCapacity(used, demand, limits);
  if (used.previous.some(run => run.result === 'success')) throw new Error('Already released this commit');
  if (used.previous.length && !recovery) throw new Error('Inspect the previous attempt and confirm recovery');
}
