import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { listing, fastlaneMetadata, checkPackage } from './listing.mjs';
import { syncAMO } from './amo-listing.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'listing-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const copy = { summary: 'Search', subtitle: 'Find things', keywords: 'search', notes: 'New filters',
    paragraphs: ['Find a result', { default: 'Use Alt', safari: 'Use Option' }], captions: ['Search'] };
  const url = 'https://example.org';
  const data = { version: '1.0.0', name: 'Example', homepage: url, privacy: url, support: url,
    screens: ['search'], locales: { 'en-US': copy } };
  mkdirSync(join(dir, 'screenshots/en-US'), { recursive: true });
  const image = Buffer.alloc(80);
  image.write('89504e470d0a1a0a0000000d494844520000050000000320', 0, 'hex');
  image.write('IEND', 72);
  writeFileSync(join(dir, 'screenshots/en-US/search.png'), image);
  writeFileSync(join(dir, 'listing.json'), JSON.stringify(data));
  return dir;
}

test('block stale versions and undocumented permissions, export the Mac-specific copy', t => {
  const dir = fixture(t);
  assert.throws(() => listing(dir, '1.1.0'), /release version/);
  const data = listing(dir, '1.0.0');
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ version: data.version, optional_permissions: ['history'] }));
  assert.throws(() => checkPackage(data, dir), /history/);
  mkdirSync(join(dir, '_locales/es'), { recursive: true });
  data.locales['en-US'].permissions = { history: 'Search locally' };
  assert.throws(() => checkPackage(data, dir), /package locales/);
  fastlaneMetadata(data, join(dir, 'output'));
  assert.equal(readFileSync(join(dir, 'output/en-US/description.txt'), 'utf8'), 'Find a result\n\nUse Option');
});

test('retry an AMO sync without duplicating previews or submitting another package', async t => {
  const data = listing(fixture(t), '1.0.0');
  const current = { id: 42, previews: [] };
  const version = { id: 5, version: data.version };
  const writes = [];
  const call = async (operation, path, body, allowMissing, method) => {
    if (!body) return current;
    writes.push(operation);
    if (method === 'PATCH') {
      Object.assign(path.includes('versions/') ? version : path.includes('previews/') ? current.previews[0] : current, body);
      return path.includes('previews/') ? current.previews[0] : {};
    }
    assert.ok(body.get('image'));
    current.previews.push({ id: 100, image_size: [1280, 800] });
    return current.previews[0];
  };
  await syncAMO(call, '42', version, data);
  await syncAMO(call, '42', version, data);
  current.current_version = { version: '1.10.0' };
  await assert.rejects(syncAMO(call, '42', version, data), /newer Firefox/);
  assert.deepEqual(writes, ['listing update', 'release notes', 'preview upload', 'preview caption']);
});
