import assert from 'node:assert/strict';
import test from 'node:test';
import { measure, plan } from './plan.mjs';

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

test('count each literal matrix row, including ARM and repeated labels', () => {
  const matrix = workflow.replace('":15}', '":25,"ubuntu-24.04-arm":10}')
    .replace('artifact-mib: 8', 'artifact-mib: 24')
    .replace('needs: prepare\n    runs-on: ubuntu-24.04', `needs: prepare
    strategy:
      matrix:
        include:
          - {os: ubuntu-24.04, target: one}
          - {os: ubuntu-24.04, target: two}
          - {os: ubuntu-24.04-arm, target: arm}
    runs-on: \${{ matrix.os }}`)
    .replace('name: archive', 'name: "archive-${{ matrix.target }}"');
  assert.match(plan(matrix), /4 jobs[\s\S]*ubuntu-24.04: 25 min[\s\S]*3 files, 24 MiB/);
  assert.throws(() => plan(matrix.replace('target: two', 'target: one')), /unique/);
  assert.throws(() => plan(matrix.replace('":25', '":24')), /timeout budget/);
  assert.throws(() => plan(matrix.replace('include:', 'extra: [1, 2]\n        include:')), /matrix/);
});

test('isolate standalone commands and require preflight success after skips', () => {
  const separate = workflow.replace('artifact-mib: 8', 'artifact-mib: 8\n          standalone-jobs: lint')
    + '  lint: {runs-on: ubuntu-24.04, timeout-minutes: 10, steps: []}\n';
  const condition = "needs.prepare.result == 'success' && !cancelled() && github.run_attempt == 1";
  const gated = separate.replace('needs: prepare', 'needs: prepare\n    if: ' + condition);
  assert.match(plan(gated), /2 jobs/);
  assert.throws(() => plan(gated.replace('needs: prepare', 'needs: [prepare, lint]')), /standalone/);
  assert.throws(() => plan(gated.replace(condition, condition + ' || always()')), /bypass/);
  assert.throws(() => plan(gated.replace('standalone-jobs: lint', 'standalone-jobs: package')), /standalone/);
});

test('private runners retain explicit time and transfer budgets without reserving hosted minutes', () => {
  const local = workflow.replaceAll('runs-on: ubuntu-24.04', 'runs-on: [self-hosted, linux, x64, app-release]')
    .replace('ubuntu-24.04', 'self-hosted/linux/x64/app-release');
  assert.deepEqual(measure(local).minutes, {});
  assert.match(plan(local), /No hosted minutes reserved/);
  assert.match(plan(workflow), /Check remaining account minutes/);
  assert.match(plan(local), /app-release: 15 min/);
  assert.throws(() => plan(local.replace('minutes: 10', 'minutes: 11')), /timeout budget/);
  assert.throws(() => plan(local.replace('max-mib: 8', 'max-mib: 9')), /workflow budget/);
  assert.throws(() => plan(local.replaceAll('linux', 'windows')), /blocking Linux/);
  for (const bad of ['other-release', 'app-release, extra', '"${{ inputs.pool }}"', '[app-release]']) {
    assert.throws(() => plan(local.replace('app-release', bad)), /unbudgeted/);
  }
});
