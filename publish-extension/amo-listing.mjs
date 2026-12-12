import { setTimeout as pause } from 'node:timers/promises';

// AMO renders URLs and escapes punctuation on reads.
const plain = value => value?.replace(/<a [^>]+>([^<]+)<\/a>/g, '$1')
  .replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&');

export async function syncAMO(call, addon, version, data) {
  const base = 'addon/' + encodeURIComponent(addon) + '/';
  const current = await call('listing lookup', base);
  if (![current.guid, current.slug, String(current.id)].includes(addon) ||
      !Number.isSafeInteger(version.id) || version.version !== data.version) {
    throw new Error('Unexpected AMO listing or version');
  }
  if (current.current_version?.version &&
      current.current_version.version.localeCompare(data.version, 'en', { numeric: true }) > 0) {
    throw new Error('Refusing to overwrite a newer Firefox listing');
  }
  const translations = fn => Object.fromEntries(data.languages.map(lang => [lang, fn(data.locales[lang], lang)]));
  const fields = {
    name: translations(() => data.name),
    summary: translations(copy => copy.summary),
    description: translations(copy => [copy.description, data.support, data.privacy].join('\n\n')),
    homepage: translations(() => data.homepage),
  };
  const changed = Object.fromEntries(Object.entries(fields).filter(([key, values]) =>
    data.languages.some(lang => plain((current[key]?.url ?? current[key])?.[lang]) !== values[lang])));
  if (Object.keys(changed).length) await call('listing update', base, changed, false, 'PATCH');
  const notes = translations(copy => copy.notes);
  if (data.languages.some(lang => version.release_notes?.[lang] !== notes[lang])) {
    await call('release notes', base + 'versions/' + version.id + '/', { release_notes: notes }, false, 'PATCH');
  }
  // AMO has a single ordered gallery for all languages. Preserve any owner-managed images.
  const previews = current.previews ?? [];
  const gallery = data.images.map(({ locale, index, bytes }) => ({
    bytes, caption: translations(copy => copy.captions[index] + ' (' + locale + ')'),
  }));
  const matches = (preview, image) => data.languages.every(lang => preview.caption?.[lang] === image.caption[lang]);
  if (previews.some(preview => !gallery.some(image => matches(preview, image)))) {
    console.warn('Review the existing Firefox gallery. No images were changed.');
    return;
  }
  for (const [position, image] of gallery.entries()) {
    if (previews.some(preview => matches(preview, image))) continue;
    const upload = new FormData();
    upload.append('image', new Blob([image.bytes], { type: 'image/png' }), 'preview.png');
    upload.append('position', String(position));
    const result = await call('preview upload', base + 'previews/', upload);
    if (!Number.isSafeInteger(result.id)) throw new Error('Check AMO gallery before retrying');
    // Resizing finishes asynchronously and may overwrite captions set immediately after upload.
    let ready = false;
    for (let attempt = 0; attempt < 6; attempt++) {
      if (attempt) await pause(1200);
      const refreshed = await call('preview processing', base);
      const preview = refreshed.previews?.find(item => item.id === result.id);
      if (preview?.image_size?.[0] && preview.image_size[1]) { ready = true; break; }
    }
    if (!ready) throw new Error('Review pending Firefox image processing before retrying');
    const saved = await call('preview caption', base + 'previews/' + result.id + '/', { caption: image.caption }, false, 'PATCH');
    if (!matches(saved, image)) throw new Error('Check Firefox preview captions');
  }
}
