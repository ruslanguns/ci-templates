import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { affectedPaths, changed, execute, git } from './targets.mjs';
import { readProfile } from './profile.mjs';

// Select test packages and their reverse dependencies, including transitive users.
export function consumers(packages, files) {
  const selected = new Set();
  for (const file of files) {
    const owner = packages.find(p => file.startsWith(p.dir + '/'));
    if (!owner || file.endsWith('/package.json')) return packages;
    selected.add(owner.name);
  }
  for (const name of selected) {
    for (const pkg of packages) if (pkg.deps.includes(name)) selected.add(pkg.name);
  }
  return packages.filter(pkg => selected.has(pkg.name));
}

function workspaceFilters(root, files) {
  const manifests = git('ls-files', '-z', '--', root + '/**/package.json').split('\0').filter(Boolean);
  const packages = manifests.map(file => {
    const pkg = JSON.parse(readFileSync(file, 'utf8'));
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies, ...pkg.optionalDependencies });
    return { dir: file.slice(0, -'/package.json'.length), name: pkg.name, deps };
  }).sort((a, b) => b.dir.length - a.dir.length);
  const selected = consumers(packages, files);
  if (!selected.length || selected.length === packages.length) return [];
  return selected.map(pkg => pkg.dir.slice(root.length + 1) + '/');
}

export function planChecks(profile, files) {
  const selected = affectedPaths(profile, files);
  return Object.fromEntries([...selected].map(([name, paths]) => {
    const { check, workspace } = profile.targets[name];
    const filters = workspace && paths ? workspaceFilters(workspace, paths) : [];
    return [name, [...check, ...filters]];
  }));
}

export function quickChecks(profile, base, dryRun) {
  if (!profile.pr || !base) throw new Error('Provide a PR profile and comparison base');
  const plan = planChecks(profile.pr, changed(base));
  console.log(JSON.stringify(plan, null, 2));
  if (dryRun) return Object.keys(plan);
  for (const [name, command] of Object.entries(plan)) {
    const start = Date.now();
    execute(command);
    console.log(name + ' passed in ' + ((Date.now() - start) / 1000).toFixed(2) + 's');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const profile = readProfile();
  const preview = process.argv[2] === 'plan';
  const names = quickChecks(profile, process.env.PR_BASE, preview);
  if (preview) appendFileSync(process.env.GITHUB_OUTPUT, 'groups=' + JSON.stringify(names) + '\n');
}
