import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';

// Only edit Xcode's disposable generated macOS catalog, never the signed ZIP.
const [extension, catalog] = process.argv.slice(2);
const { icons } = JSON.parse(readFileSync(join(extension, 'manifest.json')));
const largest = Math.max(...Object.keys(icons).map(Number));
const source = realpathSync(join(extension, icons[largest]));
if (largest < 128 || !source.startsWith(realpathSync(extension) + sep)) throw new Error('Missing extension icon');

const file = join(catalog, 'Contents.json');
const contents = JSON.parse(readFileSync(file));
const slots = new Set();
for (const image of contents.images) {
  if (image.idiom !== 'mac') continue;
  const [size, height] = image.size.split('x').map(Number);
  if (![16, 32, 128, 256, 512].includes(size) || size !== height || !/^[12]x$/.test(image.scale)) {
    throw new Error('Unexpected macOS icon size');
  }
  slots.add(image.size + image.scale);
  const pixels = String(size * Number(image.scale[0]));
  const name = image.filename || 'store-' + size + '@' + image.scale + '.png';
  if (!/^[a-zA-Z0-9_@.-]+[.]png$/.test(name)) throw new Error('Invalid catalog filename');
  const output = join(catalog, name);
  execFileSync('/usr/bin/sips', ['-s', 'format', 'png', '-z', pixels, pixels, source, '--out', output]);
  const bytes = readFileSync(output);
  if (bytes.readUInt32BE(16) !== Number(pixels) || bytes.readUInt32BE(20) !== Number(pixels)) {
    throw new Error('Unexpected rendered icon size');
  }
  image.filename = name;
}
if (slots.size !== 10) throw new Error('Incomplete macOS app icon catalog');
writeFileSync(file, JSON.stringify(contents, null, 2));
console.log('Verified ten macOS app icon slots from the ' + largest + 'px extension icon.');
