import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const profileFile = 'ci.json';
const legacyProfileFile = '.ci/project.json';

export function profilePath() {
  const current = existsSync(profileFile);
  const legacy = existsSync(legacyProfileFile);
  if (current && legacy) {
    throw new Error(`Ambiguous CI profile: both ${profileFile} and ${legacyProfileFile} exist`);
  }
  if (current) return profileFile;
  if (legacy) return legacyProfileFile;
  throw new Error(`Missing CI profile: expected ${profileFile} (legacy ${legacyProfileFile} is also supported)`);
}

export function readProfile() {
  return JSON.parse(readFileSync(profilePath(), 'utf8'));
}

export function writeProfile(profile) {
  if (existsSync(profileFile) || existsSync(legacyProfileFile)) {
    throw new Error(`CI profile already exists; remove or migrate ${profileFile} or ${legacyProfileFile} first`);
  }
  writeFileSync(profileFile, JSON.stringify(profile, null, 2) + '\n', { flag: 'wx' });
}
