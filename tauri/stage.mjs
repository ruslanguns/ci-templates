import { slug, defaultUrl } from "./profile.mjs";
import {
  cpSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";

import {
  buildUpdaterManifest,
  resolveUpdaterAssets,
} from "./assets.mjs";
import { stripManagedDownloads } from "./body.mjs";
import { releaseChannel } from "./semver.mjs";

const [
  version,
  artifactsDirectory,
  notesFile,
  outputDirectory,
  baseUrl = defaultUrl,
] = process.argv.slice(2);

if (!version || !artifactsDirectory || !notesFile || !outputDirectory) {
  throw new Error(
    "Usage: stage.mjs <version> <artifacts-dir> <notes-file> <output-dir> [base-url]",
  );
}

const channel = releaseChannel(version);
const releaseDirectory = join(outputDirectory, slug, channel, version);
const channelDirectory = join(outputDirectory, slug, channel);

mkdirSync(outputDirectory);
mkdirSync(releaseDirectory, { recursive: true });

const assets = resolveUpdaterAssets(artifactsDirectory, version);
for (const entry of readdirSync(artifactsDirectory, { withFileTypes: true })) {
  if (
    !entry.isFile() ||
    entry.name.startsWith("._") ||
    entry.name === "latest.json" ||
    entry.name.startsWith("checksums.txt")
  ) {
    continue;
  }
  cpSync(
    join(artifactsDirectory, entry.name),
    join(releaseDirectory, basename(entry.name)),
  );
}

const manifest = buildUpdaterManifest({
  version,
  channel,
  notes: stripManagedDownloads(readFileSync(notesFile, "utf8")),
  baseUrl,
  assets,
});

mkdirSync(channelDirectory, { recursive: true });
writeFileSync(
  join(channelDirectory, "latest.json"),
  `${JSON.stringify(manifest, null, 2)}\n`,
);
console.log(
  `Prepared updater publication for ${channel} channel at ${outputDirectory}`,
);
