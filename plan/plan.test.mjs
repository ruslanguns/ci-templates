import assert from 'node:assert/strict';
import test from 'node:test';
import { plan } from './plan.mjs';

const pin = 'a'.repeat(40);
const workflow = `
on: {workflow_dispatch: {}}
jobs:
  prepare:
    runs-on: ubuntu-24.04
    timeout-minutes: 5
    steps:
      - uses: example/shared/plan@${pin}
        with:
          runner-minutes: '{"ubuntu-24.04":15}'
          artifact-mib: 8
  package:
    needs: prepare
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    steps:
      - uses: example/shared/artifact@${pin}
        with: {name: archive, max-mib: 8, max-files: 1}
`;

test('sum job timeouts by runner and reject unbounded work', () => {
  assert.match(plan(workflow), /ubuntu-24.04: 15 min/);
  for (const [before, after, reason] of [
    ['minutes: 10', 'minutes: 11', /timeout budget/],
    ['max-mib: 8', 'max-mib: 9', /workflow budget/],
    ['max-files: 1', 'max-files: 0', /positive integer/],
    ['needs: prepare', 'strategy: {matrix: {os: [a, b]}}\n    needs: prepare', /matrix/],
    ['example/shared/artifact', 'actions/upload-artifact', /unmanaged/],
    ['workflow_dispatch', 'push', /workflow_dispatch/],
  ]) assert.throws(() => plan(workflow.replace(before, after)), reason);
});
