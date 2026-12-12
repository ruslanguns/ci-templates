import { product, slug, defaultUrl, optionalDownloads } from "./profile.mjs";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

import { releaseChannel } from "./semver.mjs";

const DOWNLOADS_START = `<!-- ${slug}-direct-downloads:start -->`;
const DOWNLOADS_END = `<!-- ${slug}-direct-downloads:end -->`;

const DOWNLOAD_ASSETS = [
  {
    filename: (version) => `${product}_${version}_x64-setup.exe`,
    label: "Windows x64 installer",
    order: 10,
  },
  {
    filename: (version) => `${product}_${version}_aarch64.dmg`,
    label: "macOS Apple Silicon disk image",
    order: 20,
  },
  {
    filename: (version) => `${product}_${version}_aarch64.zip`,
    label: "macOS Apple Silicon archive",
    order: 30,
  },
];

function normalizeBaseUrl(baseUrl) {
  return baseUrl.replace(/\/+$/, "");
}

export function stripManagedDownloads(body) {
  const start = body.indexOf(DOWNLOADS_START);
  if (start === -1) return body.trim();

  const end = body.indexOf(DOWNLOADS_END, start);
  if (end === -1) {
    throw new Error(
      `Release notes contain ${DOWNLOADS_START} without ${DOWNLOADS_END}`,
    );
  }

  return `${body.slice(0, start)}${body.slice(end + DOWNLOADS_END.length)}`.trim();
}

export function resolveDirectDownloadAssets(artifactsDirectory, version) {
  const files = readdirSync(artifactsDirectory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith("._"))
    .map((entry) => entry.name);

  const downloads = DOWNLOAD_ASSETS.flatMap(({ filename, label, order }) => {
    const asset = filename(version);
    if (!files.includes(asset)) {
      if (optionalDownloads) return [];
      throw new Error(`Missing direct-distribution installer: ${asset}`);
    }
    return { asset, label, order };
  }).sort((left, right) => left.order - right.order);
  if (!downloads.length) throw new Error("No direct-distribution installers found");
  return downloads;
}

export function buildGitHubReleaseBody({ version, notes, baseUrl, downloads }) {
  const channel = releaseChannel(version);
  const normalizedBaseUrl = normalizeBaseUrl(baseUrl);
  const releaseBaseUrl = `${normalizedBaseUrl}/${slug}/${channel}/${version}`;
  const cleanNotes = stripManagedDownloads(notes);
  const links = downloads.map(
    ({ asset, label }) =>
      `- [${label}](${releaseBaseUrl}/${encodeURIComponent(basename(asset))})`,
  );
  links.push(
    `- [Automatic update manifest](${normalizedBaseUrl}/${slug}/${channel}/latest.json)`,
  );

  return [cleanNotes, DOWNLOADS_START, "### Downloads", ...links, DOWNLOADS_END]
    .filter(Boolean)
    .join("\n\n");
}

if (import.meta.main) {
  const [
    version,
    artifactsDirectory,
    notesFile,
    outputFile,
    baseUrl = defaultUrl,
  ] = process.argv.slice(2);

  if (!version || !artifactsDirectory || !notesFile || !outputFile) {
    throw new Error(
      "Usage: body.mjs <version> <artifacts-dir> <notes-file> <output-file> [base-url]",
    );
  }

  const body = buildGitHubReleaseBody({
    version,
    notes: readFileSync(notesFile, "utf8"),
    baseUrl,
    downloads: resolveDirectDownloadAssets(artifactsDirectory, version),
  });
  writeFileSync(outputFile, `${body}\n`);
  console.log(`Prepared GitHub release body at ${outputFile}`);
}
