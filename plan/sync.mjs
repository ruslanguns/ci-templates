import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { parseArgs } from 'node:util';
import { parse } from 'yaml';

const { values, positionals } = parseArgs({
  allowPositionals: true, options: { write: { type: 'boolean' } },
});
if (!positionals.length) throw new Error('Provide one or more consumer directories');
const root = resolve(import.meta.dirname, '..');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const pin = git('rev-parse', 'HEAD');
if (git('status', '--porcelain')) throw new Error('Use a clean template checkout');
const origin = git('remote', 'get-url', 'origin').replace(/\.git$/, '').split(/[/:]/);
const repository = origin.slice(-2).join('/').toLowerCase();
const pending = [];
for (const dir of positionals) {
  const workflows = join(dir, '.github', 'workflows');
  const files = readdirSync(workflows).filter(f => /\.ya?ml$/.test(f));
  const actions = new Set();
  if (existsSync(join(dir, '.ci')) || existsSync(join(dir, '.circleci'))) {
    throw new Error(dir + ': review legacy CI directories first');
  }
  for (const file of files) {
    const path = join(workflows, file);
    const source = readFileSync(path, 'utf8');
    const workflow = parse(source);
    let expected = 0;
    for (const job of Object.values(workflow.jobs)) {
      for (const { uses } of [job, ...(job.steps ?? [])]) {
        if (!uses || !/^[^/]+\/ci-templates\//i.test(uses)) continue;
        const match = /^[^/]+\/ci-templates\/([\w-]+)@[a-f0-9]{40}$/i.exec(uses);
        if (!match || !uses.toLowerCase().startsWith(repository + "/") || !existsSync(join(root, match[1], 'action.yml'))) {
          throw new Error(path + ': review unknown action or unpinned reference ' + uses);
        }
        actions.add(match[1]);
        expected++;
      }
    }
    let count = 0;
    const updated = source.replace(/^(\s*(?:-\s+)?uses:\s*['"]?[^/\s]+\/ci-templates\/[\w-]+@)[a-f0-9]{40}(?=['"\s]|$)/gim,
      (_, prefix) => { count++; return prefix + pin; });
    if (count !== expected) throw new Error(path + ': expected one literal uses line per action');
    if (updated !== source) pending.push({ path, updated });
  }
  if (!actions.size) throw new Error(dir + ': missing shared actions');
  console.log(dir, [...actions].join(', '));
}
for (const { path, updated } of pending) {
  console.log(values.write ? 'Updating' : 'Outdated', path);
  if (values.write) writeFileSync(path, updated);
}
if (!values.write && pending.length) process.exitCode = 1;
