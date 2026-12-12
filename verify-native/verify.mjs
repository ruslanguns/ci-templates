import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { existsSync, lstatSync } from 'node:fs';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

export function validateInput(value) {
  if (!value || /^[A-Za-z]:|^\\/.test(value) || isAbsolute(value) || value.startsWith('~')) throw new Error('path must be a non-empty workspace-relative path');
  const clean = value.replaceAll('\\', '/');
  const parts = clean.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) throw new Error('path must not contain empty, . or .. segments');
  if (/[\[\]]/.test(value)) throw new Error('unsupported wildcard');
  const wildcard = parts.filter((part) => /[*?\[\]]/.test(part));
  if (wildcard.length > 1 || (wildcard.length === 1 && wildcard[0] !== parts.at(-1))) {
    throw new Error('path may contain a wildcard only in its final component');
  }
  return parts.join('/');
}

async function findOne(workspace, input) {
  const clean = validateInput(input);
  const parts = clean.split('/');
  const leaf = parts.pop();
  const parent = resolve(workspace, ...parts);
  for (let dir = parent; dir !== resolve(workspace); dir = resolve(dir, '..')) {
    if (!dir.startsWith(resolve(workspace) + sep) || lstatSync(dir).isSymbolicLink()) throw new Error('unsafe installer path');
  }
  const names = /[*?\[\]]/.test(leaf)
    ? (await readdir(parent)).filter((name) => new RegExp(`^${leaf.replace(/[.+^${}()|\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')}$`).test(name))
    : [leaf];
  if (names.length !== 1) throw new Error(`expected exactly one installer for ${input}, found ${names.length}`);
  const result = resolve(parent, names[0]);
  if (!result.startsWith(resolve(workspace) + sep) || !existsSync(result) || !lstatSync(result).isFile()) throw new Error(`installer is not a regular file: ${clean}`);
  return result;
}

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit', shell: false });
  if (result.error) throw new Error(`${command} is required: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${command} failed with exit code ${result.status}`);
}

async function verifyMac(pkg, requireOuter) {
  if (requireOuter) run('pkgutil', ['--check-signature', pkg]);
  const extracted = await mkdtemp(join(tmpdir(), 'verify-native-'));
  try {
    run('pkgutil', ['--expand-full', pkg, join(extracted, 'package')]);
    const apps = [];
    async function walk(dir) {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory() && entry.name.endsWith('.app')) apps.push(path);
        else if (entry.isDirectory()) await walk(path);
      }
    }
    await walk(extracted);
    if (!apps.length) throw new Error('pkg contains no .app bundle');
    for (const app of apps) {
      run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app]);
      // spctl validates the Developer ID signature and the notarization ticket as Gatekeeper sees it.
      run('spctl', ['--assess', '--type', 'execute', '--verbose=2', app]);
    }
  } finally { await rm(extracted, { recursive: true, force: true }); }
}

export async function verify({ workspace = process.env.GITHUB_WORKSPACE || process.cwd(), path, requireOuter = false } = {}) {
  const file = await findOne(workspace, path);
  const extension = extname(file).toLowerCase();
  if (process.platform === 'win32') {
    if (extension !== '.msi') throw new Error('Windows native verification accepts only .msi');
    run('signtool.exe', ['verify', '/pa', '/all', '/tw', file]);
  } else if (process.platform === 'darwin') {
    if (extension !== '.pkg') throw new Error('macOS native verification accepts only .pkg');
    await verifyMac(file, requireOuter);
  } else throw new Error(`native signature verification requires Windows or macOS (running on ${process.platform})`);
  return file;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  verify({ path: process.env.VERIFY_NATIVE_PATH, requireOuter: /^true$/i.test(process.env.VERIFY_NATIVE_REQUIRE_OUTER || '') })
    .then((file) => console.log(`Verified native installer: ${relative(process.env.GITHUB_WORKSPACE || process.cwd(), file)}`))
    .catch((error) => { console.error(`Native verification failed: ${error.message}`); process.exitCode = 1; });
}
