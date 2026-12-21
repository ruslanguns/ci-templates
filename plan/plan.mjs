import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';

function requireLimit(value, field) {
  const n = Number(value);
  if (!/^[1-9]\d*$/.test(String(value)) || !Number.isSafeInteger(n)) {
    throw new Error(field + ' must be a positive integer');
  }
  return n;
}

// An include-only matrix has exactly one job per literal row. Never guess
// how many combinations an expression, an axis or an exclusion might yield.
function expand(id, job) {
  if (!Object.hasOwn(job, 'strategy')) return [[id, job]];
  const matrix = job.strategy?.matrix;
  const rows = matrix?.include;
  if (!job.needs || Object.keys(matrix ?? {}).join() !== 'include' ||
      !Array.isArray(rows) || !rows.length || rows.length > 256 ||
      job['runs-on'] !== '${{ matrix.os }}') {
    throw new Error(id + ' requires a static include-only matrix');
  }
  return rows.map(row => {
    if (typeof row?.os !== 'string' || typeof row.target !== 'string' ||
        !/^[a-zA-Z0-9._-]+$/.test(row.target)) throw new Error('Invalid matrix row in ' + id);
    const steps = job.steps.map(step => {
      if (!/\/artifact@/i.test(step.uses)) return step;
      const name = step.with?.name?.replaceAll('${{ matrix.target }}', row.target);
      return { ...step, with: { ...step.with, name } };
    });
    return [id + '/' + row.target, { ...job, 'runs-on': row.os, steps }];
  });
}

// Independent manual commands must be single Linux jobs, with no dependents
// or transfers. They are outside the release graph and keep their own timeout.
function releaseJobs(workflow) {
  const entries = Object.entries(workflow.jobs ?? {});
  const roots = entries.filter(([, job]) => !job.needs);
  const plans = roots.filter(([, job]) => job.steps?.some(step => /\/plan@/i.test(step.uses)));
  if (plans.length !== 1) throw new Error('Expected a single preparation job');
  const [id, root] = plans[0];
  const independent = new Set((root.steps.find(step => /\/plan@/i.test(step.uses))
    .with?.['standalone-jobs'] ?? '').split(/\s+/).filter(Boolean));
  for (const name of independent) {
    const job = workflow.jobs[name];
    if (name === id || !job || job.needs || job.strategy || job.uses ||
        !/^ubuntu-\d+\.\d+$/.test(job['runs-on']) || requireLimit(job['timeout-minutes'], name) > 60 ||
        job.steps.some(step => /\/(upload-artifact|upload-pages-artifact|cache|artifact)(\/|@)/i.test(step.uses)) ||
        entries.some(([, other]) => [other.needs].flat().includes(name))) {
      throw new Error('Expected a standalone Linux command: ' + name);
    }
  }
  const graph = entries.filter(([name]) => !independent.has(name));
  if (graph.some(([name, job]) => name !== id && !job.needs)) throw new Error('Unexpected root job');
  return graph.flatMap(([name, job]) => expand(name, job));
}

function checkCondition(id, job, rootName) {
  const condition = job.if ?? '';
  if (!/\b(always|failure|cancelled)\s*\(/i.test(condition)) return;
  // A finalizer can depend on an optional, skipped job. Require a direct
  // successful preflight even when the normal success() check is disabled.
  const prefix = "needs." + rootName + ".result == 'success' && !cancelled() && ";
  if (![job.needs].flat().includes(rootName) || !condition.startsWith(prefix) ||
      condition.includes('||') || /\b(always|failure|cancelled)\s*\(/i.test(condition.slice(prefix.length))) {
    throw new Error(id + ' may bypass a failed preparation job');
  }
}

// Private jobs require a literal OS, architecture and dedicated pool. The
// full selector is budgeted, so two pools cannot share a timeout by accident.
function runnerKey(labels) {
  if (typeof labels === 'string') {
    return /^(?:ubuntu-\d+\.\d+(?:-arm)?|(?:windows|macos)-\d+(?:\.\d+)?)$/.test(labels) ? labels : null;
  }
  if (!Array.isArray(labels) || labels.length !== 4 || !labels.every(label => typeof label === 'string')) return null;
  const [kind, os, arch, pool] = labels;
  if (kind !== 'self-hosted' || !['linux', 'windows', 'macos'].includes(os) ||
      !['x64', 'arm64'].includes(arch) || !/^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(pool)) return null;
  return labels.join('/');
}

export function measure(source) {
  const workflow = parse(source, { maxAliasCount: 0 });
  if (Object.keys(workflow.on ?? {}).join() !== 'workflow_dispatch') {
    throw new Error('Expected only workflow_dispatch');
  }
  const jobs = releaseJobs(workflow);
  const roots = jobs.filter(([, job]) => !job.needs);
  if (roots.length !== 1) throw new Error('Expected a single preparation job');
  const [rootName, root] = roots[0];
  const guards = root.steps?.filter(step => /\/plan@[a-f0-9]{40}$/.test(step.uses)) ?? [];
  if (guards.length !== 1 || Object.hasOwn(guards[0], 'if') || guards[0]['continue-on-error']) {
    throw new Error('Expected one unconditional pinned plan action');
  }
  const guard = guards[0];
  const upload = guard.uses.replace('/plan@', '/artifact@');
  const limits = JSON.parse(guard.with['runner-minutes']);
  const maxMiB = requireLimit(guard.with['artifact-mib'], 'artifact-mib');
  const runners = new Map();
  const names = new Set();
  let mib = 0;
  let files = 0;

  for (const [id, job] of jobs) {
    const runner = runnerKey(job['runs-on']);
    if (job.uses || !runner || !Object.hasOwn(limits, runner)) {
      throw new Error(id + ' has an unbudgeted runner, matrix or called workflow');
    }
    checkCondition(id, job, rootName);
    const minutes = requireLimit(job['timeout-minutes'], id + ' timeout');
    const used = (runners.get(runner) ?? 0) + minutes;
    if (used > requireLimit(limits[runner], runner)) {
      throw new Error(runner + ' exceeds its combined timeout budget');
    }
    runners.set(runner, used);
    for (const step of job.steps) {
      const action = step.uses ?? '';
      if (/^actions\/(upload-artifact|upload-pages-artifact|cache)(\/|@)/i.test(action)) {
        throw new Error(id + ' uses an unmanaged transfer or cache');
      }
      if (!/\/artifact@/i.test(action)) continue;
      if (action !== upload) throw new Error('Pin artifact and plan to the same commit');
      const name = step.with?.name;
      if (!/^[a-zA-Z0-9._-]+$/.test(name ?? '') || names.has(name)) {
        throw new Error('Use unique literal artifact names');
      }
      names.add(name);
      mib += requireLimit(step.with['max-mib'], name + ' max-mib');
      files += requireLimit(step.with['max-files'], name + ' max-files');
      if (mib > maxMiB || !Number.isSafeInteger(files)) {
        throw new Error('Artifact limits exceed the workflow budget');
      }
    }
  }
  if (!/^(ubuntu-|self-hosted\/linux\/)/.test(runnerKey(root['runs-on'])) || root['continue-on-error']) {
    throw new Error(rootName + ' must be a blocking Linux job');
  }
  const minutes = {};
  for (const [label, value] of runners) {
    if (label.startsWith('self-hosted/')) continue; // no hosted minutes to reserve
    const os = label.split('-')[0];
    minutes[os] = (minutes[os] ?? 0) + value;
  }
  return { minutes, mib, files, jobs: jobs.length, runners };
}

export function plan(source) {
  const { runners, jobs, files, mib, minutes } = measure(source);
  return [
    '### Release resource limits',
    jobs + (jobs === 1 ? ' job.' : ' jobs.') + ' Combined job timeouts by runner:',
    ...Array.from(runners, ([runner, minutes]) => '- ' + runner + ': ' + minutes + ' min'),
    '',
    'Temporary uploads: at most ' + files + (files === 1 ? ' file, ' : ' files, ') + mib + ' MiB before compression, retained for one day.',
    Object.keys(minutes).length
      ? 'These are declared limits. Check remaining account minutes, storage and spending controls separately.'
      : 'No hosted minutes reserved. Check artifact storage and spending controls separately.',
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = plan(readFileSync(process.argv[2], 'utf8'));
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + '\n');
  }
}
