import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyManifest } from '../release-manifest/manifest.mjs';
import { listing } from './listing.mjs';
import { temporaryToken } from './chrome.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const stores = ['chrome', 'firefox', 'safari'];
const run = (bin, args, opts = {}) => execFileSync(bin, args, {
  encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 45000, ...opts,
});

export function validate(env) {
  const { STORE, VERSION, MODE = 'verify', PREFIX, FINGERPRINT, GITHUB_REPOSITORY } = env;
  const safariStatus = STORE === 'safari' && MODE === 'status';
  if (Object.hasOwn(env, 'ASC_PASS_PREFIX') && (!safariStatus || env.GITHUB_ACTIONS || env.ASC_KEY_PATH)) {
    throw new Error('Use pass only for local Safari status without a key file');
  }
  if (temporaryToken(env, MODE, VERSION) && STORE !== 'chrome') {
    throw new Error('Unexpected Chrome token for another store');
  }
  const versionPattern = safariStatus ? /^\d+\.\d+(?:\.\d+)?$/ : /^\d+\.\d+\.\d+$/;
  if (!stores.includes(STORE) || !['verify', 'status', 'submit'].includes(MODE) ||
      !versionPattern.test(VERSION ?? '') ||
      !/^[a-zA-Z0-9][\w.-]+$/.test(PREFIX ?? '') ||
      !/^[A-F0-9]{40}$/.test(FINGERPRINT ?? '') ||
      !/^[\w.-]+\/[\w.-]+$/.test(GITHUB_REPOSITORY ?? '')) throw new Error('Invalid release settings');
}

export function signatureValid(status, fingerprint) {
  const valid = status.split('\n').filter(line => line.startsWith('[GNUPG:] VALIDSIG '));
  return valid.length === 1 && valid[0].split(' ').at(-1) === fingerprint &&
    !/\[GNUPG:\] (?:BADSIG|ERRSIG|REVKEYSIG|EXPKEYSIG|EXPSIG|NO_PUBKEY)/.test(status);
}

export async function prepare(root, env) {
  validate(env);
  const { VERSION: version, STORE: store, PREFIX: prefix, GITHUB_REPOSITORY: repo, FINGERPRINT: fp } = env;
  const tag = 'v' + version;
  const sha = run('git', ['rev-parse', '--verify', 'refs/tags/' + tag + '^{commit}']).trim();
  const api = 'repos/' + repo + '/releases';
  const release = JSON.parse(run('gh', ['api', api + '/tags/' + tag]));
  const names = stores.map(browser => prefix + '-' + tag + '-' + browser + '.zip');
  const files = [...names, 'checksums.txt', 'checksums.txt.asc'];
  if (release.draft || release.prerelease || release.tag_name !== tag ||
      (env.MODE === 'submit' && release.target_commitish !== sha) ||
      release.assets.length !== files.length) throw new Error('Expected the published release and its source commit');
  const bundle = join(root, 'bundle');
  mkdirSync(bundle);
  for (const name of files) {
    const asset = release.assets.find(item => item.name === name);
    if (!asset || asset.state !== 'uploaded' || !Number.isSafeInteger(asset.id) ||
        asset.size < 1 || asset.size > 5 * 1024 ** 2) throw new Error('Invalid release asset');
    const data = run('gh', ['api', api + '/assets/' + asset.id, '-H', 'Accept: application/octet-stream'],
      { encoding: 'buffer', maxBuffer: 5 * 1024 ** 2 });
    if (asset.size !== data.length) throw new Error('Truncated release asset');
    writeFileSync(join(name.endsWith('.asc') ? root : bundle, name), data, { flag: 'wx' });
  }
  const key = env.EXTENSION_PUBLIC_KEY || run('gpg', ['--batch', '--armor', '--export', fp]);
  if (!key.startsWith('-----BEGIN PGP PUBLIC KEY BLOCK-----')) throw new Error('Expected a public signing key');
  const home = join(root, 'keyring');
  mkdirSync(home, { mode: 0o700 });
  const gpg = ['--batch', '--no-options', '--homedir', home];
  run('gpg', [...gpg, '--import'], { input: key });
  const status = run('gpg', [...gpg, '--status-fd', '1', '--verify', join(root, 'checksums.txt.asc'), join(bundle, 'checksums.txt')]);
  if (!signatureValid(status, fp)) throw new Error('Unexpected release signer');
  await verifyManifest({ directory: bundle, manifest: 'checksums.txt', expected: names.join(',') });
  const packages = Object.fromEntries(stores.map((name, i) => [name, {
    file: names[i], settings: {firefox: 'gecko', safari: 'safari'}[name],
  }]));
  run('python3', [join(here, '../webextension/verify.py'), '--version', version,
    '--max-mib', '4', '--packages', JSON.stringify(packages)], { cwd: bundle });
  const source = join(root, 'source.zip');
  if (store === 'firefox') run('git', ['archive', '--format=zip', '--output=' + source, sha]);
  const notes = join(root, 'release.txt');
  if (store === 'safari') {
    if (!release.body?.trim()) throw new Error('Missing Safari release notes');
    writeFileSync(notes, release.body);
  }
  return { file: join(bundle, packages[store].file), source, sha, notes };
}

async function main() {
  const env = { ...process.env };
  // Keep the write token out of git, gh, GPG and package verification processes.
  delete process.env.CHROME_SUBMISSION_TOKEN;
  const { STORE: store, MODE: mode = 'verify', VERSION: version } = env;
  validate(env);
  if (mode === 'submit' && (env.CONFIRM_VERSION !== version || (env.GITHUB_ACTIONS &&
      (env.GITHUB_REF !== 'refs/heads/main' || env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
       env.GITHUB_RUN_ATTEMPT !== '1')))) throw new Error('Submission requires an explicit version on an approved first dispatch');
  const root = mkdtempSync(join(tmpdir(), 'store-'));
  try {
    let result = { state: 'verified' };
    const inputs = mode === 'status' ? {} : await prepare(root, env);
    if (mode === 'submit' && env.STORE_LISTING_DIR) inputs.metadata = listing(env.STORE_LISTING_DIR, version);
    if (mode !== 'verify') {
      const adapter = await import('./' + store + '.mjs');
      result = await adapter[store]({ mode, version, env, ...inputs });
    }
    const { state } = result;
    if (!/^[a-z-]+$/.test(state ?? '')) throw new Error('Invalid result');
    const line = store + ' ' + version + ' — ' + state;
    console.log(line);
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, 'state=' + state + '\n');
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, line + '\n');
    if (mode === 'submit' && !['published', 'submitted', 'pending'].includes(state)) process.exitCode = 1;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error.code || error.signal || error.status !== undefined ? 'Release tool failed. Check the tag, signing key and required tools.' : error.message);
    process.exitCode = 1;
  });
}
