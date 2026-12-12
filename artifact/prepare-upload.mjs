import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const MIB = 1024 * 1024;

function fail(message) {
  throw new Error(`artifact: ${message}`);
}

function positiveInteger(value, name) {
  if (!/^\d+$/.test(value ?? '') || Number(value) < 1 || !Number.isSafeInteger(Number(value))) {
    fail(`${name} must be a positive integer`);
  }
  return Number(value);
}

function relativePath(workspace, value) {
  if (!value || value.includes('\0') || path.isAbsolute(value) || path.win32.isAbsolute(value)) {
    fail(`unsafe path: ${value || '<empty>'}`);
  }
  const resolved = path.resolve(workspace, value);
  const relative = path.relative(workspace, resolved);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    fail(`path must stay inside the workspace: ${value}`);
  }
  return resolved;
}

async function assertNoSymlink(workspace, target) {
  if (target === workspace) return;
  const relative = path.relative(workspace, target);
  let current = workspace;
  for (const segment of relative.split(path.sep)) {
    current = path.join(current, segment);
    const stat = await fs.lstat(current).catch(() => fail(`missing input: ${relative}`));
    if (stat.isSymbolicLink()) fail(`symlinks are not allowed: ${relative}`);
  }
}

async function regularFile(workspace, target) {
  await assertNoSymlink(workspace, target);
  const stat = await fs.lstat(target).catch(() => fail(`missing input: ${path.relative(workspace, target)}`));
  if (!stat.isFile() || !stat.size || path.basename(target).startsWith('.')) fail(`expected a nonempty, visible regular file: ${path.relative(workspace, target)}`);
  return { target, size: stat.size };
}

async function resolveInputs(workspace, input) {
  const lines = input.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) fail('path must name at least one file');

  const wildcardLines = lines.filter((line) => line.includes('*'));
  if (wildcardLines.length) {
    const normalized = lines[0].replaceAll('\\', '/');
    const parentValue = path.posix.dirname(normalized);
    const leaf = path.posix.basename(normalized);
    const parts = leaf.split('*');
    if (lines.length !== 1 || parts.length !== 2 || parentValue.includes('*') || /[?\[\]]/.test(leaf)) {
      fail('only one leaf wildcard is supported');
    }
    const parent = parentValue === '.' ? workspace : relativePath(workspace, parentValue);
    await assertNoSymlink(workspace, parent);
    const matches = (await fs.readdir(parent))
      .filter(name => name.length >= leaf.length - 1 && name.startsWith(parts[0]) && name.endsWith(parts[1]))
      .map(name => path.join(parent, name));
    if (matches.length === 0) fail(`wildcard matched no files: ${lines[0]}`);
    const files = [];
    for (const match of matches) files.push(await regularFile(workspace, match));
    return files.sort((a, b) => a.target.localeCompare(b.target));
  }

  const seen = new Set();
  const files = [];
  for (const line of lines) {
    const target = relativePath(workspace, line.replaceAll('\\', path.sep));
    if (seen.has(target)) fail(`duplicate input: ${line}`);
    seen.add(target);
    files.push(await regularFile(workspace, target));
  }
  return files;
}

export async function prepareUpload({ workspace, input, maxMib = '', maxFiles = '', tempRoot = os.tmpdir() }) {
  if (!input?.trim()) fail('path must name at least one file');
  const bounded = Boolean(maxMib || maxFiles);
  if (!bounded) return { uploadPath: input, files: null };
  if (!workspace || !path.isAbsolute(workspace)) fail('workspace must be an absolute path');
  const mib = positiveInteger(maxMib, 'max-mib');
  const fileLimit = positiveInteger(maxFiles, 'max-files');
  const files = await resolveInputs(path.resolve(workspace), input);
  if (files.length > fileLimit) fail(`file count ${files.length} exceeds max-files ${fileLimit}`);
  const bytes = files.reduce((total, file) => total + file.size, 0);
  if (bytes > mib * MIB) fail(`size ${bytes} bytes exceeds max-mib ${mib}`);

  const names = new Set();
  for (const file of files) {
    const name = path.basename(file.target);
    if (names.has(name.toLowerCase())) fail(`duplicate filename would break flat layout: ${name}`);
    names.add(name.toLowerCase());
  }
  const staging = await fs.mkdtemp(path.join(tempRoot, 'ci-artifact-'));
  await fs.chmod(staging, 0o700);
  for (const file of files) {
    const dest = path.join(staging, path.basename(file.target));
    await fs.copyFile(file.target, dest, fs.constants.COPYFILE_EXCL);
    if ((await fs.stat(dest)).size !== file.size) fail('input size changed while staging');
  }
  return { uploadPath: staging, files };
}

async function main() {
  const env = process.env;
  const result = await prepareUpload({
    workspace: env.GITHUB_WORKSPACE || process.cwd(),
    tempRoot: env.RUNNER_TEMP || os.tmpdir(),
    input: env.INPUT_PATH || '',
    maxMib: env.INPUT_MAX_MIB || '',
    maxFiles: env.INPUT_MAX_FILES || '',
  });
  const delimiter = randomUUID();
  await fs.appendFile(env.GITHUB_OUTPUT, ['path<<' + delimiter, result.uploadPath, delimiter, ''].join('\n'));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
