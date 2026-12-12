import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, globSync, lstatSync, readFileSync, writeFileSync, mkdirSync, realpathSync } from 'node:fs';
import { matchesGlob, resolve, dirname, relative, isAbsolute, sep, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trimEnd();
export const head = () => git('rev-parse', 'HEAD');
const hash = data => createHash('sha256').update(data).digest('hex');
export const clean = () => !git('status', '--porcelain', '--untracked-files=normal');

export function defaultBase() {
  try { return git('describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', 'HEAD'); }
  catch { return undefined; }
}

export function changed(base = defaultBase()) {
  if (!base) return null;
  try {
    const from = base;
    const commit = git('rev-parse', '--verify', '--end-of-options', from + '^{commit}');
    return [...new Set([git('diff', '--name-only', '--no-renames', '-z', commit, '--'),
      git('ls-files', '--others', '--exclude-standard', '-z')].flatMap(s => s.split('\0')).filter(Boolean))];
  } catch {
    throw new Error('Cannot resolve comparison base');
  }
}

export function affectedPaths({ targets, ignore = [] }, files) {
  const all = Object.keys(targets);
  const fallback = () => new Map(all.map(name => [name, null]));
  if (!files) return fallback();
  const needed = new Map();
  for (const file of files) {
    if (ignore.some(pattern => matchesGlob(file, pattern))) continue;
    const owners = all.filter(name => targets[name].paths.some(pattern => matchesGlob(file, pattern)) &&
      !targets[name].exclude?.some(pattern => matchesGlob(file, pattern)));
    if (!owners.length) return fallback();
    for (const name of owners) {
      if (!needed.has(name)) needed.set(name, []);
      needed.get(name).push(file);
    }
  }
  return needed;
}

export function affected(profile, files) {
  return [...affectedPaths(profile, files).keys()].sort();
}

function bash() {
  if (process.platform !== 'win32') return 'bash';
  const gitBash = join(process.env.ProgramFiles, 'Git', 'bin', 'bash.exe');
  if (!existsSync(gitBash)) throw new Error('Git Bash is required on Windows');
  return gitBash;
}

function invocation(file, args) {
  if (file === 'bash') return [bash(), args];
  if (process.platform === 'win32' && ['npm', 'pnpm'].includes(file)) {
    const cli = file === 'npm' ? 'npm/bin/npm-cli.js' : 'corepack/dist/pnpm.js';
    const entry = join(dirname(process.execPath), 'node_modules', cli);
    if (existsSync(entry)) return [process.execPath, [entry, ...args]];
  }
  return [file, args];
}

export function toolVersion(tool) {
  const [file, args] = invocation(tool, [tool === 'go' ? 'version' : '--version']);
  return execFileSync(file, args, { encoding: 'utf8', windowsHide: true }).trim();
}

export function execute(command, env = {}) {
  if (!Array.isArray(command) || !command.length || command.some(part => typeof part !== 'string')) {
    throw new Error('Use an argv array for each trusted command');
  }
  const [file, args] = invocation(command[0], command.slice(1));
  const result = spawnSync(file, args, {
    shell: false, stdio: 'inherit', env: { ...process.env, ...env },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(file + ' failed');
}

function fingerprint(name, target) {
  const tools = (target.tools ?? []).map(toolVersion);
  return hash(JSON.stringify([name, target, head(), process.platform, process.arch, process.version, tools, hash(readFileSync(fileURLToPath(import.meta.url))),
    target.image && hash(readFileSync(new URL("../build-image/build.sh", import.meta.url)))]));
}

function outputs(patterns) {
  return patterns.map(pattern => {
    const files = globSync(pattern);
    if (files.length !== 1) throw new Error('Expected one output for ' + pattern);
    const file = files[0];
    const stat = lstatSync(file);
    const rel = relative(realpathSync('.'), realpathSync(file));
    if (rel.startsWith('..' + sep) || isAbsolute(rel) || !stat.isFile() || !stat.size) throw new Error('Invalid build output');
    return { file, bytes: stat.size, sha256: hash(readFileSync(file)) };
  });
}

// Records are local to the checkout. Never use them as production attestations.
export function build(name, target, { force = false, candidate = false } = {}) {
  if (!target || !/^[a-z0-9_-]+$/.test(name)) throw new Error('Unknown target ' + name);
  if (target.host && target.host !== process.platform) throw new Error(name + ' requires ' + target.host);
  const immutable = clean();
  if (candidate && !immutable) throw new Error('Commit or isolate changes before preparing a candidate');
  const key = fingerprint(name, target);
  const dir = git('rev-parse', '--git-path', 'local-candidates');
  const record = join(dir, name + '.json');
  const patterns = target.outputs ?? [];
  if (!force && immutable && (patterns.length || target.image) && existsSync(record)) {
    const saved = JSON.parse(readFileSync(record, 'utf8'));
    if (saved.key === key && target.image && /^sha256:[a-f0-9]{64}$/.test(saved.image?.id)) {
      const current = spawnSync('docker', ['image', 'inspect', '--format', '{{.Id}}', 'local/' + name + ':v' + head().slice(0, 12)], { encoding: 'utf8' });
      if (current.status === 0 && current.stdout.trim() === saved.image.id) {
        execute([...target.image.smoke, saved.image.id, head().slice(0, 12)], { MSYS2_ARG_CONV_EXCL: target.image.msysExclude ?? '' });
        return { ...saved, reused: true };
      }
    } else if (saved.key === key && patterns.length) {
      let actual;
      try { actual = outputs(patterns); } catch { /* Missing or ambiguous output requires a fresh build. */ }
      if (actual && JSON.stringify(saved.outputs) === JSON.stringify(actual)) {
        return { ...saved, reused: true };
      }
    }
  }
  let image;
  if (target.image) {
    const script = fileURLToPath(new URL('../build-image/build.sh', import.meta.url));
    const version = head().slice(0, 12) + (immutable ? '' : '-dev');
    mkdirSync(dir, { recursive: true });
    const output = resolve(dir, name + '.output');
    writeFileSync(output, '');
    execute(['bash', script], {
      REUSE: 'false', IMAGE: 'local/' + name, VERSION: version, DOCKERFILE: target.image.dockerfile, CONTEXT: target.image.context || '.',
      GITHUB_REPOSITORY: target.image.source, GITHUB_SERVER_URL: 'https://github.com',
      GITHUB_SHA: head(), GITHUB_OUTPUT: output.replaceAll('\\', '/'),
    });
    image = Object.fromEntries(readFileSync(output, 'utf8').trim().split(/\r?\n/).map(line => line.split('=')));
    if (!/^sha256:[a-f0-9]{64}$/.test(image.id)) throw new Error('Missing local image identity');
    execute([...target.image.smoke, image.id, version], { MSYS2_ARG_CONV_EXCL: target.image.msysExclude ?? '' });
  } else {
    execute(target.build);
  }
  const result = { key, sha: head(), platform: process.platform, arch: process.arch, outputs: outputs(patterns), image };
  if (immutable && clean() && key === fingerprint(name, target)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(record, JSON.stringify(result));
  } else if (candidate) throw new Error('Source changed during build');
  return result;
}
