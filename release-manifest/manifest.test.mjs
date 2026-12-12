import test from 'node:test';
import assert from 'node:assert/strict';
import { expectedSet, parseManifest } from './manifest.mjs';

test('parses GNU sha256sum text and binary markers', () => {
  const entries = parseManifest(`${'a'.repeat(64)}  one.pkg\n${'b'.repeat(64)} *two.msi\n`);
  assert.equal(entries.size, 2);
  assert.equal(entries.get('two.msi'), 'b'.repeat(64));
});

test('rejects traversal and duplicate expected names', () => {
  assert.throws(() => expectedSet('../secret'));
  assert.throws(() => expectedSet('one.pkg\none.pkg'));
  assert.throws(() => parseManifest(`${'a'.repeat(64)}  nested/file`));
});
