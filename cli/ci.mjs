import { appendFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { plan, measure } from '../plan/plan.mjs';
import { affected, changed, defaultBase, clean, head, build, execute, toolVersion } from './targets.mjs';
import { quickChecks } from './pr.mjs';
import { detect } from './init.mjs';
import { example, version } from './example.mjs';
import { readProfile, writeProfile } from './profile.mjs';
import { usage, reserve, timings, gh } from './usage.mjs';

const args = process.argv.slice(2);
if (args[0] === '--version') args[0] = 'version';
const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
  write: { type: 'boolean' },
  base: { type: 'string' }, run: { type: 'string' }, target: { type: 'string' }, version: { type: 'string' },
  'dry-run': { type: 'boolean' }, candidate: { type: 'boolean' }, force: { type: 'boolean' },
  json: { type: 'boolean' }, recovery: { type: 'boolean' }, dispatch: { type: 'boolean' },
  'tested-sha': { type: 'string' }, 'manual-tests': { type: 'boolean' }, covered: { type: 'boolean' },
} });
const [command] = positionals;
const print = data => console.log(JSON.stringify(data, (_, v) => v instanceof Map ? Object.fromEntries(v) : v, 2));
async function main() {
  if (command === 'example') {
    if (positionals.length !== 2 || Object.keys(values).some(key => key !== 'write')) {
      throw new Error('Use ci example pr|release|nix [--write]');
    }
    return example(positionals[1], values.write);
  }
  if (values.write) throw new Error('--write requires example');
  if (command === 'version') return console.log(version);
  if (!command || command === 'help') {
    console.log('ci ' + version + ' | example pr|release|nix [--write]');
    console.log('ci init | doctor | plan [--base REF] | pr --base REF | check | build [--target NAME] [--candidate] | usage | timings --run ID | release --dry-run');
    return;
  }
  if (positionals.length !== 1) throw new Error('Expected one command');
  if (command === 'init') {
    const detected = detect();
    writeProfile(detected);
    console.log('Created ci.json. Review commands and targets before running.');
    return;
  }
  const loadedProfile = readProfile();
  const profile = loadedProfile.schema === 1 && loadedProfile.tauri &&
      !Object.keys(loadedProfile.targets ?? {}).length
    ? { ...loadedProfile, targets: detect().targets }
    : loadedProfile;
  if (profile.schema !== 1 || !Object.keys(profile.targets ?? {}).length) throw new Error('Configure schema 1 with named targets');
  const { workflow, repository: repo, targets, limits } = profile;
  if (command === 'timings') return print(await timings(repo, values.run));
  const sha = head();
  if (command === 'doctor') {
    const tools = new Set(['node', 'git', ...Object.values(targets).filter(t => !t.host || t.host === process.platform).flatMap(t => t.tools ?? [])]);
    const missing = [];
    for (const tool of tools) {
      try { console.log(toolVersion(tool).split('\n')[0]); }
      catch { missing.push(tool); }
    }
    if (missing.length) throw new Error('Missing tools: ' + missing.join(', '));
    return;
  }
  const base = values.base ?? defaultBase();
  if (command === 'pr') return quickChecks(profile, values.base ?? 'origin/main', values['dry-run']);
  const selected = affected(profile, changed(base));
  if (command === 'build' || command === 'check') {
    const names = values.target ? [values.target] : selected;
    if (names.some(name => !Object.hasOwn(targets, name))) throw new Error('Unknown target');
    if (!names.length) return console.log('No affected targets');
    if (command === 'check') {
      const checks = profile.checkBase && !base ? [profile.checkAll] :
        profile.check ? [profile.check] : names.map(n => targets[n].check);
      if (checks.some(c => !Array.isArray(c))) throw new Error('Configure local checks for all selected targets');
      for (const encoded of new Set(checks.map(c => JSON.stringify(c)))) {
        const args = JSON.parse(encoded);
        if (profile.checkBase && base) args.push('--base', base);
        if (values['dry-run']) print(args);
        else execute(args);
      }
      return;
    }
    const local = names.filter(n => !targets[n].host || targets[n].host === process.platform);
    const remote = names.filter(n => !local.includes(n));
    print({ local, needsAnotherHost: remote });
    if (values.target && !local.length) throw new Error('The requested target needs another host');
    if (values['dry-run']) return;
    for (const name of local) {
      const start = performance.now();
      const result = build(name, targets[name], values);
      print({ name, ...result, elapsedSeconds: Math.round(performance.now() - start) / 1000 });
    }
    return;
  }
  const readUsage = (privateOnly = false) => usage({ privateOnly, repo, workflow, sha, runId: process.env.GITHUB_RUN_ID });
  if (command === 'usage') return print(await readUsage());
  const source = workflow ? readFileSync(workflow, 'utf8') : null;
  const demand = source && measure(source);
  if (command === 'plan' || (command === 'release' && !values.dispatch)) {
    if (values.json) print({ sha, selected, limits, demand });
    else {
      console.log('Affected local targets: ' + (selected.join(', ') || 'none'));
      if (source) console.log(plan(source));
      if (command === 'release') console.log('Preview only. Distribution requires all release targets.');
    }
    return;
  }
  if (command !== 'guard' && command !== 'release') throw new Error('Unknown command');
  if (!source || !limits || !repo) throw new Error('Release policy is missing');
  if (command === 'release' && (values['dry-run'] || !values['manual-tests'] || !values.covered ||
      !/^\d+\.\d+\.\d+$/.test(values.version ?? '') || values['tested-sha'] !== sha || !clean())) {
    throw new Error('Dispatch requires clean tested HEAD, exact version, manual acceptance and confirmed capacity');
  }
  if (command === 'guard' && process.env.GITHUB_ACTIONS === 'true' &&
      (workflow !== process.env.GITHUB_WORKFLOW_REF?.split('@')[0].slice(repo.length + 1) ||
      repo !== process.env.GITHUB_REPOSITORY || sha !== process.env.GITHUB_SHA)) throw new Error('Unexpected release source');
  const used = await readUsage(Object.keys(demand.minutes).length === 0);
  print({ used, demand: { minutes: demand.minutes, mib: demand.mib }, limits });
  reserve(used, demand, limits, values.recovery || (command === 'guard' && process.env.RECOVERY === 'true'));
  if (command === 'guard') {
    if (process.env.GITHUB_STEP_SUMMARY) {
      const lines = [used.month ? '### Repository usage for ' + used.month + ' UTC' : '### Private release storage', '',
        '| Resource | Observed | Reserved | Limit |', '|---|---:|---:|---:|',
        ...Object.entries(demand.minutes).map(([os, cap]) =>
          '| ' + os + ' min | ' + (used.minutes[os] ?? 0) + ' | ' + cap + ' | ' + limits.minutes[os] + ' |'),
        '| Live MiB | ' + used.liveMiB + ' | ' + demand.mib + ' | ' + limits.liveMiB + ' |',
        '', 'Account allowance and billed storage require a separate check.', ''];
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n'));
    }
    return;
  }
  if ((await gh('repos/' + repo + '/git/ref/heads/main')).object.sha !== sha) throw new Error('Main moved');
  execFileSync('gh', ['workflow', 'run', workflow.split('/').pop(), '--repo', repo, '--ref', 'main',
    '-f', 'tested_sha=' + sha, '-f', 'manual_tests=true', '-f', 'covered=true', '-f', 'version=' + values.version,
    '-f', 'recovery=' + Boolean(values.recovery)], { stdio: 'inherit' });
}

try { await main(); } catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
