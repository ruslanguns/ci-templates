import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

export function sign(platform, environment, run = spawnSync) {
  const windows = platform === 'win32';
  if (!windows && platform !== 'darwin') throw new Error('Unsupported signing platform');
  const { SIGN_SCRIPT: script, SIGN_FILE_BASE64: encoded, ...env } = environment;
  const root = realpathSync(env.GITHUB_WORKSPACE || process.cwd());
  const file = realpathSync(resolve(root, script));
  const path = relative(root, file);
  if (isAbsolute(script) || isAbsolute(path) || path.startsWith('..' + sep) ||
      !file.endsWith(windows ? '.ps1' : '.sh')) throw new Error('Invalid signing adapter');
  if (windows && !encoded) throw new Error('Missing signing certificate');
  const dir = mkdtempSync(join(env.RUNNER_TEMP || tmpdir(), 'signing-'));
  try {
    delete env.SIGN_FILE;
    if (encoded) {
      const bytes = Buffer.from(encoded, 'base64');
      if (!bytes.length || bytes.toString('base64') !== encoded.replace(/\s+/g, '')) throw new Error('Invalid signing file');
      env.SIGN_FILE = join(dir, windows ? 'certificate.pfx' : 'AuthKey.p8');
      writeFileSync(env.SIGN_FILE, bytes, { mode: 0o600, flag: 'wx' });
    }
    const result = run(windows ? 'pwsh' : 'bash', windows ? ['-NoProfile', '-File', file] : [file],
      { cwd: root, env, shell: false, stdio: 'inherit', windowsHide: true });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error('Signing adapter failed');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  sign(process.platform, process.env);
}
