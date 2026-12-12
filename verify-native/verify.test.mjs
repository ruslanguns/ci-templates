import test from 'node:test';
import assert from 'node:assert/strict';
import { validateInput } from './verify.mjs';

test('accepts an exact relative path and a leaf wildcard', () => {
  assert.equal(validateInput('dist/windows/Example.msi'), 'dist/windows/Example.msi');
  assert.equal(validateInput('dist/windows/*.msi'), 'dist/windows/*.msi');
});

test('rejects traversal, absolute paths and directory wildcards', () => {
  for (const value of ['../x.msi', '/tmp/x.msi', 'C:/x.msi', 'output/*/x.msi', 'output//x.msi']) {
    assert.throws(() => validateInput(value));
  }
});
