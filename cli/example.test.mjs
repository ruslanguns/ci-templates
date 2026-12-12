import assert from 'node:assert/strict';
import test from 'node:test';
import { render } from './example.mjs';
import { measure } from '../plan/plan.mjs';

test('starters pin every shared action, bound the rehearsal and reject unexpected origins', () => {
  const sha = 'a'.repeat(40);
  const remote = 'git@github.com:sample/ci-templates.git';
  for (const name of ['pr', 'release', 'nix']) {
    const source = render(name, remote, sha);
    const calls = source.split('\n').filter(line => line.includes('ci-templates/'));
    assert.ok(calls.length && calls.every(line => line.includes('sample/ci-templates/') && line.endsWith('@' + sha)));
    if (name === 'release') {
      const { minutes, mib, files } = measure(source);
      assert.deepEqual({ minutes, mib, files }, { minutes: { ubuntu: 5 }, mib: 1, files: 1 });
    }
  }
  assert.throws(() => render('pr', 'https://other.invalid/example/ci-templates', sha));
  assert.throws(() => render('../other', remote, sha));
});
