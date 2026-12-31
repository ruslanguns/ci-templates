import { createPrivateKey } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Only Xcode needs the raw key. Keep it separate from the archive and export.
export function withDistributionKey(env, run) {
  if (env.GITHUB_ACTIONS || env.ASC_PASS_PREFIX || !isAbsolute(env.ASC_KEY_PATH || '')) {
    throw new Error('Use an absolute distribution key path on a trusted Mac');
  }
  let key, id, issuer;
  try {
    const json = JSON.parse(readFileSync(env.ASC_KEY_PATH === '/dev/stdin' ? 0 : env.ASC_KEY_PATH, 'utf8'));
    id = json.key_id;
    issuer = json.issuer_id;
    key = createPrivateKey(json.key);
    if (!/^[A-Z0-9]{10}$/.test(id) || !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(issuer) ||
        key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error();
  } catch {
    throw new Error('Invalid App Store Connect distribution key');
  }
  const dir = mkdtempSync(join(tmpdir(), 'safari-sign-'));
  try {
    const path = join(dir, 'AuthKey_' + id + '.p8');
    writeFileSync(path, key.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 });
    return run(['-authenticationKeyPath', path, '-authenticationKeyID', id, '-authenticationKeyIssuerID', issuer]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  withDistributionKey(process.env, auth => {
    // Xcode echoes its arguments. Keep provisioning credentials out of build logs.
    const result = spawnSync('/usr/bin/xcodebuild', [...process.argv.slice(2), ...auth], {
      encoding: 'utf8', timeout: 600000, maxBuffer: 16 * 1024 * 1024,
    });
    if (result.status !== 0) {
      const output = [result.stdout, result.stderr].join('\n');
      const diagnostics = ['Cloud signing permission error', 'No signing certificate', 'No profiles',
        'No Accounts', 'Authentication failed', 'errSecInternalComponent'];
      const reasons = diagnostics.filter(reason => output.includes(reason));
      console.error(reasons.join(', ') || 'Xcode signing failed or timed out');
      process.exitCode = 1;
    }
  });
}
