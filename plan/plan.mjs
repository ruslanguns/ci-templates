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

// Count every declared job, even when its condition might skip it. The first
// profile deliberately excludes fan-out and nested workflows with unknown cost.
export function measure(source) {
  const workflow = parse(source, { maxAliasCount: 0 });
  if (Object.keys(workflow.on ?? {}).join() !== 'workflow_dispatch') {
    throw new Error('Expected only workflow_dispatch');
  }
  const jobs = Object.entries(workflow.jobs ?? {});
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
    const runner = job['runs-on'];
    if (job.strategy || job.uses || typeof runner !== 'string' ||
        !/^(ubuntu|windows|macos)-\d+(\.\d+)?$/.test(runner) ||
        !Object.hasOwn(limits, runner)) {
      throw new Error(id + ' has an unbudgeted runner, matrix or called workflow');
    }
    if (/\b(always|failure|cancelled)\s*\(/i.test(job.if ?? '')) {
      throw new Error(id + ' may bypass a failed preparation job');
    }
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
  if (!root['runs-on'].startsWith('ubuntu-') || root['continue-on-error']) {
    throw new Error(rootName + ' must be a blocking Linux job');
  }
  const minutes = {};
  for (const [label, value] of runners) {
    const os = label.split('-')[0];
    minutes[os] = (minutes[os] ?? 0) + value;
  }
  return { minutes, mib, files, jobs: jobs.length, runners };
}

export function plan(source) {
  const { runners, jobs, files, mib } = measure(source);
  return [
    '### Release resource limits',
    jobs + ' jobs. Combined job timeouts by runner:',
    ...Array.from(runners, ([runner, minutes]) => '- ' + runner + ': ' + minutes + ' min'),
    '',
    'Temporary uploads: at most ' + files + ' files, ' + mib + ' MiB before compression, retained for one day.',
    'These are declared limits. Check remaining account minutes, storage and spending controls separately.',
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = plan(readFileSync(process.argv[2], 'utf8'));
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + '\n');
  }
}
