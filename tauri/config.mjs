import { slug, defaultUrl } from "./profile.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { releaseChannel } from "./semver.mjs";

function normalizeBaseUrl(baseUrl) {
  return baseUrl.replace(/\/+$/, "");
}

function normalizePublicKey(publicKey) {
  const normalized = publicKey.trim();
  if (!normalized) {
    throw new Error("UPDATER_PUBLIC_KEY is missing");
  }

  const compact = normalized.replace(/\s+/g, "");
  const decoded = Buffer.from(compact, "base64");
  const canonical = decoded.toString("base64").replace(/=+$/, "");
  if (canonical !== compact.replace(/=+$/, "")) {
    throw new Error("UPDATER_PUBLIC_KEY is not valid base64");
  }

  const lines = decoded.toString("utf8").trim().split(/\r?\n/);
  const keyBytes =
    lines.length === 2 ? Buffer.from(lines[1], "base64") : Buffer.alloc(0);
  if (
    !/^untrusted comment: minisign public key: [0-9A-F]{16}$/i.test(
      lines[0] || "",
    ) ||
    lines[1]?.length !== 56 ||
    keyBytes.length !== 42 ||
    keyBytes.toString("base64") !== lines[1]
  ) {
    throw new Error("UPDATER_PUBLIC_KEY is not a minisign public key");
  }

  return compact;
}

export function buildUpdaterConfig({
  version,
  publicKey,
  baseUrl = defaultUrl,
}) {
  const channel = releaseChannel(version);
  const normalizedPublicKey = normalizePublicKey(publicKey);

  return {
    $schema: "https://schema.tauri.app/config/2",
    plugins: {
      updater: {
        pubkey: normalizedPublicKey,
        endpoints: [`${normalizeBaseUrl(baseUrl)}/${slug}/${channel}/latest.json`],
        windows: {
          installMode: "passive",
        },
      },
    },
  };
}

if (import.meta.main) {
  const [
    version,
    outputFile,
    baseUrl = defaultUrl,
  ] = process.argv.slice(2);

  if (!version || !outputFile) {
    throw new Error(
      "Usage: UPDATER_PUBLIC_KEY=<public-key> config.mjs <version> <output-file> [base-url]",
    );
  }

  const config = buildUpdaterConfig({
    version,
    publicKey: process.env.UPDATER_PUBLIC_KEY || "",
    baseUrl,
  });
  mkdirSync(dirname(outputFile), { recursive: true });
  writeFileSync(outputFile, `${JSON.stringify(config, null, 2)}\n`);
  console.log(`Prepared updater build configuration at ${outputFile}`);
}
