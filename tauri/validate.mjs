import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { slug, channels } from "./profile.mjs";

import {
  compareSemver,
  parseSemver,
  releaseChannel,
} from "./semver.mjs";

const rootDir = process.cwd();
const version = process.argv[2];
const sourceRef = process.argv[3] ?? "HEAD";
const mainRef = process.argv[4] ?? "origin/main";

if (!version) {
  throw new Error(
    "Usage: bun validate.mjs <version> [source-ref] [main-ref]",
  );
}

function git(...args) {
  return execFileSync("git", args, {
    cwd: rootDir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function readCargoPackageVersion(filePath, packageName = null) {
  const content = readFileSync(filePath, "utf8");
  const pattern = packageName
    ? new RegExp(
        `\\[\\[package\\]\\]\\r?\\nname = "${packageName}"\\r?\\nversion = "([^"]+)"`,
      )
    : /\[package\][\s\S]*?\r?\nversion\s*=\s*"([^"]+)"/m;
  const match = pattern.exec(content);
  if (!match)
    throw new Error(`Could not read package version from ${filePath}`);
  return match[1];
}

function gitRefExists(ref) {
  try {
    git("show-ref", "--verify", "--quiet", ref);
    return true;
  } catch (error) {
    if (error && typeof error === "object" && error.status === 1) return false;
    throw error;
  }
}

parseSemver(version);

const sourceSha = git("rev-parse", sourceRef);
const mainSha = git("rev-parse", mainRef);
if (sourceSha !== mainSha) {
  throw new Error(
    `Release source ${sourceRef} (${sourceSha}) must match ${mainRef} (${mainSha})`,
  );
}

const tag = `v${version}`;
if (gitRefExists(`refs/tags/${tag}`)) {
  throw new Error(`Release tag ${tag} already exists`);
}

const packageVersion = JSON.parse(
  readFileSync(path.join(rootDir, "package.json"), "utf8"),
).version;
const versions = new Map([
  ["package.json", packageVersion],
  [
    "src-tauri/tauri.conf.json",
    JSON.parse(
      readFileSync(path.join(rootDir, "src-tauri", "tauri.conf.json"), "utf8"),
    ).version,
  ],
  [
    "src-tauri/Cargo.toml",
    readCargoPackageVersion(path.join(rootDir, "src-tauri", "Cargo.toml")),
  ],
  [
    "src-tauri/Cargo.lock",
    readCargoPackageVersion(
      path.join(rootDir, "src-tauri", "Cargo.lock"),
      slug,
    ),
  ],
]);

for (const [file, currentVersion] of versions) {
  if (currentVersion !== packageVersion) {
    throw new Error(
      `${file} has version ${currentVersion}; expected ${packageVersion}`,
    );
  }
}

if (!channels) {
  if (compareSemver(version, packageVersion) <= 0) {
    throw new Error(`Release version ${version} must be newer than ${packageVersion}`);
  }
} else {
  const channel = releaseChannel(version);
  const newerTag = git("tag", "--list", "v*")
    .split("\n")
    .map((existing) => existing.trim().slice(1))
    .filter((existing) => {
      try {
        return (
          parseSemver(existing).major >= 1 && releaseChannel(existing) === channel
        );
      } catch {
        return false;
      }
    })
    .find((existing) => compareSemver(existing, version) >= 0);
  if (newerTag) {
    throw new Error(
      `Release version ${version} must be newer than the existing ${channel} tag v${newerTag}`,
    );
  }
}

console.info(`Validated ${tag} from ${sourceSha}`);
