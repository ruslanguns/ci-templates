import { existsSync, readFileSync } from 'node:fs';

// Only suggest commands backed by files or scripts in this checkout.
// Review the generated profile before running any consumer-owned code.
export function detect() {
  const targets = {};
  const profiles = [];
  if (existsSync('go.mod')) {
    profiles.push('go');
    targets.go = { paths: ['**/*.go', 'go.mod', 'go.sum'], tools: ['go'],
      check: ['go', 'test', './...'], build: ['go', 'build', './...'] };
  }
  if (existsSync('Cargo.toml')) {
    profiles.push('rust');
    targets.rust = { paths: ['**/*.rs', '**/Cargo.toml', 'Cargo.lock'], tools: ['cargo', 'rustc'],
      check: ['cargo', 'check', '--locked'], build: ['cargo', 'build', '--locked'] };
  }
  if (existsSync('package.json')) {
    const { packageManager = '', scripts = {} } = JSON.parse(readFileSync('package.json', 'utf8'));
    profiles.push(existsSync('src-tauri/tauri.conf.json') ? 'desktop-tauri' : 'javascript');
    const bun = packageManager.startsWith('bun@') || existsSync('bun.lock') || existsSync('bun.lockb');
    const run = name => [bun ? 'bun' : packageManager.startsWith('pnpm@') ? 'pnpm' : 'npm', 'run', name];
    const gate = ['check:all', 'check', 'typecheck', 'test'].find(name => scripts[name]);
    if (scripts.build || gate) {
      targets.app = { paths: ['**/*'], tools: [run('build')[0]],
        check: gate && run(gate), build: scripts.build && run('build') };
    }
    if (scripts['web:build']) {
      targets.site = { paths: ['web/**', 'website/**', 'package.json', '*lock*'], tools: [run('web:build')[0]], check: gate && run(gate), build: run('web:build') };
    }
  }
  if (existsSync('Dockerfile')) profiles.push('container');
  if (existsSync('pyproject.toml') && !profiles.includes('python')) profiles.push('python');
  return { schema: 1, profiles, targets, ignore: [] };
}
