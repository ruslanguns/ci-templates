import { product, slug } from "./profile.mjs";
import { readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";

function normalizeBaseUrl(baseUrl) {
  return baseUrl.replace(/\/+$/, "");
}

export function resolveUpdaterAssets(artifactsDirectory, version) {
  const files = readdirSync(artifactsDirectory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith("._"))
    .map((entry) => entry.name);
  const platformAssets = {
    "darwin-aarch64": `${product}.app.tar.gz`,
    "windows-x86_64": `${product}_${version}_x64-setup.exe`,
  };

  return Object.fromEntries(
    Object.entries(platformAssets).map(([platform, asset]) => {
      if (!files.includes(asset)) {
        throw new Error(`Missing updater asset for ${platform}: ${asset}`);
      }

      const signatureFile = `${asset}.sig`;
      if (!files.includes(signatureFile)) {
        throw new Error(`Missing updater signature: ${signatureFile}`);
      }

      const signature = readFileSync(
        join(artifactsDirectory, signatureFile),
        "utf8",
      ).trim();
      if (!signature) {
        throw new Error(`Updater signature is empty: ${signatureFile}`);
      }

      return [platform, { asset, signature }];
    }),
  );
}

export function buildUpdaterManifest({
  version,
  channel,
  notes,
  baseUrl,
  assets,
  pubDate,
}) {
  const releaseBaseUrl = `${normalizeBaseUrl(baseUrl)}/${slug}/${channel}/${version}`;
  const platforms = Object.fromEntries(
    Object.entries(assets).map(([platform, { asset, signature }]) => [
      platform,
      {
        signature,
        url: `${releaseBaseUrl}/${encodeURIComponent(basename(asset))}`,
      },
    ]),
  );

  return {
    version,
    notes: notes.trim(),
    pub_date: pubDate ?? new Date().toISOString(),
    platforms,
  };
}
