// GitHub adapter. This is repository operational usage, never an account invoice.
import { execFileSync } from 'node:child_process';

export function gh(path) {
  const result = execFileSync('gh', ['api', path], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000, maxBuffer: 16 << 20,
  });
  return JSON.parse(result);
}

function list(api, path, key, max) {
  const items = [];
  for (let page = 1; ; page++) {
    const data = api(path + (path.includes('?') ? '&' : '?') + 'per_page=100&page=' + page);
    if (!Array.isArray(data[key]) || !Number.isSafeInteger(data.total_count) || data.total_count > max) {
      throw new Error('Unbounded or incomplete GitHub history. Keep this batch local.');
    }
    items.push(...data[key]);
    if (items.length === data.total_count && new Set(items.map(item => item.id)).size === items.length) return items;
    if (data[key].length !== 100 || items.length >= max) throw new Error('History changed or was truncated');
  }
}

export function usage({ repo, workflow, sha, runId, now = new Date(), api = gh }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Expected owner/repository');
  const root = 'repos/' + repo + '/actions/';
  const month = now.toISOString().slice(0, 7);
  const runs = list(api, root + 'runs?created=%3E%3D' + month + '-01', 'workflow_runs', 250);
  const artifacts = list(api, root + 'artifacts', 'artifacts', 1000);
  const minutes = {};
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
    const entries = list(api, root + 'runs/' + run.id + '/jobs?filter=all', 'jobs', 500);
    if (!entries.length && run.conclusion === 'success') throw new Error('Missing job history');
    for (const job of entries) {
      if (job.conclusion === 'skipped' || (!job.started_at && job.conclusion === 'cancelled')) continue;
      const label = job.labels?.find(value => /^(ubuntu|macos|windows)-/.test(value));
      const duration = Date.parse(job.completed_at) - Date.parse(job.started_at);
      if (!label || !Number.isFinite(duration) || duration < 0 || job.status !== 'completed') {
        throw new Error('Cannot account for job ' + job.id);
      }
      const os = label.split('-')[0];
      minutes[os] = (minutes[os] ?? 0) + Math.max(1, Math.ceil(duration / 60000));
      jobs++;
    }
  }
  return { month, jobs, minutes, liveMiB: Math.ceil(bytes / 1048576), previous };
}

export function reserve(used, demand, limits, recovery) {
  for (const [os, minutes] of Object.entries(demand.minutes)) {
    const cap = limits.minutes?.[os];
    if (!Number.isSafeInteger(cap) || cap < minutes + (used.minutes[os] ?? 0)) {
      throw new Error('Monthly ' + os + ' limit insufficient for the complete batch');
    }
  }
  if (!Number.isSafeInteger(limits.liveMiB) || used.liveMiB + demand.mib > limits.liveMiB) {
    throw new Error('Live artifact budget insufficient');
  }
  if (used.previous.some(run => run.result === 'success')) throw new Error('Already released this commit');
  if (used.previous.length && !recovery) throw new Error('Inspect the previous attempt and confirm recovery');
}
