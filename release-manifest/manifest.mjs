import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { createReadStream, lstatSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const HASH = /^[a-f0-9]{64}$/i;

function flatName(value, label = 'filename') {
  const name = value.trim();
  if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\\') || isAbsolute(name) || name.includes('\0')) {
    throw new Error(`${label} must be a flat relative filename: ${JSON.stringify(value)}`);
  }
  return name;
}

export function expectedSet(value) {
  const names = String(value || '').trim().split(/[\r\n,]+/).map((part) => flatName(part, 'expected filename'));
  if (!names.length) throw new Error('expected-files must contain at least one filename');
  const set = new Set(names);
  if (set.size !== names.length) throw new Error('expected-files contains a duplicate filename');
  return set;
}

export function parseManifest(text) {
  const entries = new Map();
  for (const [index, raw] of String(text).split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    const match = line.match(/^([a-f0-9]{64})[ \t]+(?:\*)?(.+)$/i);
    if (!match) throw new Error(`invalid SHA256SUMS line ${index + 1}`);
    const name = flatName(match[2], `manifest filename on line ${index + 1}`);
    if (entries.has(name)) throw new Error(`duplicate manifest entry: ${name}`);
    entries.set(name, match[1].toLowerCase());
  }
  if (!entries.size) throw new Error('manifest is empty');
  return entries;
}

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export async function verifyManifest({ directory, manifest = 'SHA256SUMS', expected } = {}) {
  if (!directory) throw new Error('directory is required');
  const root = resolve(directory);
  const manifestName = flatName(manifest, 'manifest');
  const expectedNames = expected instanceof Set ? expected : expectedSet(expected);
  if (!lstatSync(join(root, manifestName)).isFile()) throw new Error('manifest must be a regular file');
  const entries = parseManifest(await readFile(join(root, manifestName), 'utf8'));
  for (const name of [ ...expectedNames, ...entries.keys() ]) if (!expectedNames.has(name) || !entries.has(name)) throw new Error(`manifest and expected set differ at ${name}`);
  const actual = new Set();
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (entry.name === manifestName) continue;
    if (!entry.isFile() || lstatSync(join(root, entry.name)).isSymbolicLink()) throw new Error(`release directory contains non-regular file: ${entry.name}`);
    actual.add(entry.name);
  }
  for (const name of [ ...actual, ...expectedNames ]) if (!actual.has(name) || !expectedNames.has(name)) throw new Error(`release files and expected set differ at ${name}`);
  for (const name of expectedNames) {
    const actualHash = await digest(join(root, name));
    if (actualHash !== entries.get(name)) throw new Error(`checksum mismatch: ${name}`);
  }
  return [...expectedNames].sort();
}

function arg(name) { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; }
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  verifyManifest({ directory: process.env.RELEASE_MANIFEST_DIRECTORY || arg('--directory'), manifest: process.env.RELEASE_MANIFEST_FILE || arg('--manifest'), expected: process.env.RELEASE_MANIFEST_EXPECTED || arg('--expected') })
    .then((files) => console.log(`Verified ${files.length} release files against SHA256SUMS`))
    .catch((error) => { console.error(`Release manifest failed: ${error.message}`); process.exitCode = 1; });
}
