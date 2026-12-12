import { appendFileSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

function check(value, field) {
  if (!value) throw new Error('Invalid store listing: ' + field);
}

function text(value, limit, field) {
  check(typeof value === 'string' && value.trim() && value.length <= limit, field);
  return value;
}

export function listing(folder, version) {
  const root = realpathSync(folder);
  function read(name, max) {
    const file = join(root, name);
    const stat = lstatSync(file);
    check(stat.isFile() && stat.size <= max && realpathSync(file).startsWith(root + sep), name);
    return readFileSync(file);
  }
  const input = JSON.parse(read('listing.json', 65536));
  check(/^\d+\.\d+\.\d+$/.test(version) && input.version === version, 'release version');
  text(input.name, 30, 'name');
  for (const key of ['homepage', 'support', 'privacy']) {
    const url = new URL(input[key]);
    check(url.protocol === 'https:' && !url.username && !url.password, key);
  }
  const languages = Object.keys(input.locales);
  check(languages.length > 0 && languages.length <= 40, 'locales');
  const screens = input.screens;
  check(Array.isArray(screens) && screens.length && screens.length <= 5 &&
    new Set(screens).size === screens.length && screens.every(s => /^[a-z0-9-]+$/.test(s)), 'screens');
  let budget = 16 * 1024 ** 2;
  const images = [];
  for (const locale of languages) {
    check(/^[a-z]{2,3}(-[A-Z][a-z]{3})?(-[A-Z]{2})?$/.test(locale), 'locale');
    const copy = input.locales[locale];
    for (const [key, max] of Object.entries({ subtitle: 30, summary: 128, keywords: 100, notes: 4000 })) {
      text(copy[key], max, locale + ' ' + key);
    }
    check(Buffer.byteLength(copy.keywords) <= 100, locale + ' keywords');
    check(Array.isArray(copy.paragraphs), locale + ' paragraphs');
    const description = platform => text(copy.paragraphs.map(p => {
      if (typeof p === 'string') return p;
      const paragraph = p[platform] ?? p.default;
      check(typeof paragraph === 'string', locale + ' ' + platform);
      return paragraph;
    }).filter(Boolean).join('\n\n'), 4000, locale + ' description');
    copy.description = description('default');
    copy.mac = description('safari');
    check(Array.isArray(copy.captions) && copy.captions.length === screens.length, 'captions');
    for (const [index, screen] of screens.entries()) {
      text(copy.captions[index], 120, 'caption');
      const path = 'screenshots/' + (copy.folder || locale) + '/' + screen + '.png';
      check(!copy.folder || /^[a-zA-Z-]+$/.test(copy.folder), 'image folder');
      const bytes = read(path, 2 * 1024 ** 2);
      budget -= bytes.length;
      check(budget >= 0 && bytes.length > 64 && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
        bytes.toString('ascii', 12, 16) === 'IHDR' && bytes.readUInt32BE(16) === 1280 &&
        bytes.readUInt32BE(20) === 800 && bytes.toString('ascii', bytes.length - 8, bytes.length - 4) === 'IEND', path);
      images.push({ path, bytes, locale, index });
    }
  }
  return { ...input, languages, images };
}

export function checkPackage(data, directory) {
  const manifest = JSON.parse(readFileSync(join(directory, 'manifest.json')));
  check(manifest.version === data.version, 'manifest version');
  for (const permission of [...(manifest.permissions ?? []), ...(manifest.optional_permissions ?? []),
    ...(manifest.host_permissions ?? []), ...(manifest.optional_host_permissions ?? [])]) {
    for (const locale of data.languages) text(data.locales[locale].permissions?.[permission], 1000, locale + ' ' + permission);
  }
  const folders = data.languages.map(locale => data.locales[locale].folder || locale.replaceAll('-', '_'));
  const packaged = readdirSync(join(directory, '_locales'), { withFileTypes: true }).filter(entry => entry.isDirectory());
  check(packaged.length === folders.length && packaged.every(entry => folders.includes(entry.name)), 'package locales');
  for (const folder of folders) {
    const messages = JSON.parse(readFileSync(join(directory, '_locales', folder, 'messages.json')));
    text(messages.description?.message, 132, 'extension description');
  }
  const icon = realpathSync(join(directory, manifest.icons?.['128'] || '.'));
  check(icon.startsWith(realpathSync(directory) + sep) && lstatSync(icon).isFile(), '128px icon');
  const bytes = readFileSync(icon);
  check(bytes.length >= 24 && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
    bytes.readUInt32BE(16) === 128 && bytes.readUInt32BE(20) === 128, '128px icon');
}

export function appleFields(data, locale) {
  const copy = data.locales[locale];
  return { name: data.name, subtitle: copy.subtitle, privacy_url: data.privacy,
    description: copy.mac, keywords: copy.keywords, support_url: data.support,
    marketing_url: data.homepage, release_notes: copy.notes };
}

export function fastlaneMetadata(data, folder) {
  for (const locale of data.languages) {
    const directory = join(folder, locale);
    mkdirSync(directory, { recursive: true });
    for (const [field, value] of Object.entries(appleFields(data, locale))) {
      writeFileSync(join(directory, field + '.txt'), value, { flag: 'wx' });
    }
  }
}

export function chromeCopy(data, link = '') {
  const lines = ['# ' + data.name + ' ' + data.version, '', data.homepage, data.support, data.privacy];
  for (const lang of data.languages) {
    lines.push('', '## ' + lang, '', data.locales[lang].summary, '', data.locales[lang].description, '', data.locales[lang].notes, '');
    for (const image of data.images.filter(i => i.locale === lang)) {
      lines.push('[' + data.locales[lang].captions[image.index] + '](' + link + image.path + ')');
    }
    lines.push('');
    for (const [key, value] of Object.entries(data.locales[lang].permissions ?? {})) lines.push('- **' + key + '** — ' + value);
  }
  return lines.join('\n') + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [folder, version, directory] = process.argv.slice(2);
  const data = listing(folder, version);
  if (directory) checkPackage(data, directory);
  const message = 'Store listing ' + version + ' verified for ' + data.languages.join(', ') +
    ' with ' + data.images.length + ' screenshots.';
  console.log(message);
  if (!process.env.GITHUB_STEP_SUMMARY) console.log(chromeCopy(data));
  if (process.env.GITHUB_STEP_SUMMARY) {
    const base = process.env.GITHUB_SERVER_URL + '/' + process.env.GITHUB_REPOSITORY + '/blob/' + process.env.GITHUB_SHA;
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, message + '\n\n' + chromeCopy(data, base + '/' + folder + '/'));
  }
}
