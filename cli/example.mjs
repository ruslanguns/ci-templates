import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { measure } from '../plan/plan.mjs';

const root = resolve(import.meta.dirname, '..');
export const version = readFileSync(join(root, 'VERSION'), 'utf8').trim();
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

export function render(name, remote, sha) {
  if (!['pr', 'release', 'nix'].includes(name)) throw new Error('Choose pr, release or nix');
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w-]+\/ci-templates)(?:\.git)?$/i.exec(remote);
  if (!match || !/^[0-9a-f]{40}$/.test(sha)) throw new Error('Expected a GitHub ci-templates origin and full commit SHA');
  const source = readFileSync(join(root, 'examples', name + '.yml'), 'utf8');
  const workflow = source.replaceAll(/example\/ci-templates\/([\w-]+)@v[\d.]+/g, (_, action) => {
    if (!existsSync(join(root, action, 'action.yml'))) throw new Error('Unknown action ' + action);
    return match[1] + '/' + action + '@' + sha;
  });
  if (name === 'release') measure(workflow);
  return workflow;
}

export function example(name, write) {
  if (git('status', '--porcelain')) throw new Error('Use a clean template checkout to pin the workflow');
  const workflow = render(name, git('remote', 'get-url', 'origin'), git('rev-parse', 'HEAD'));
  if (!write) return process.stdout.write(workflow);
  for (const dir of ['.github', '.github/workflows']) {
    if (!existsSync(dir)) mkdirSync(dir);
    if (!lstatSync(dir).isDirectory()) throw new Error('Expected a directory at ' + dir);
  }
  const file = '.github/workflows/' + name + '.yml';
  writeFileSync(file, workflow, { flag: 'wx' });
  console.log('Created ' + file + '. Review before committing.');
}
