import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  'image-id': { type: 'string' }, 'git-commit': { type: 'string' },
  output: { type: 'string' }, syft: { type: 'string', default: 'syft' },
} });
const { 'image-id': image, 'git-commit': revision, output, syft } = values;
if (!/^sha256:[0-9a-f]{64}$/.test(image) || !/^[0-9a-f]{40}$/.test(revision) || !output) {
  throw new Error('Provide --image-id sha256:<hex>, --git-commit <full SHA> and --output <directory>');
}
const label = execFileSync('docker', ['image', 'inspect', '--format',
  '{{index .Config.Labels "org.opencontainers.image.revision"}}', image], { encoding: 'utf8' }).trim();
if (label !== revision) throw new Error('Image source label differs from requested revision');
const bom = execFileSync(syft, ['scan', 'docker:' + image, '-o', 'cyclonedx-json', '--quiet'], {
  env: { ...process.env, SYFT_CHECK_FOR_APP_UPDATE: 'false' }, timeout: 120000,
  maxBuffer: 8 * 1024 * 1024, windowsHide: true,
});
if (JSON.parse(bom).bomFormat !== 'CycloneDX') throw new Error('Unexpected inventory format');
const name = 'bom.cyclonedx.json';
const statement = {
  _type: 'https://in-toto.io/Statement/v1',
  subject: [{ name, digest: { sha256: createHash('sha256').update(bom).digest('hex') } }],
  predicateType: 'https://slsa.dev/provenance/v1',
  predicate: {
    buildDefinition: {
      buildType: 'https://github.com/anchore/syft/blob/main/README.md#sbom',
      externalParameters: { format: 'cyclonedx-json' },
      resolvedDependencies: [{ name: 'docker-image-config', digest: { sha256: image.slice(7) },
        annotations: { sourceRevision: revision } }],
    },
    runDetails: { builder: { id: 'https://github.com/anchore/syft' } },
  },
};
mkdirSync(output, { recursive: true });
writeFileSync(join(output, name), bom, { flag: 'wx' });
writeFileSync(join(output, 'provenance.intoto.json'), JSON.stringify(statement, null, 2) + '\n', { flag: 'wx' });
console.log('Created a CycloneDX inventory and unsigned provenance for that inventory.');
