import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { slug, bundledNotes } from "./profile.mjs";
import { parseSemver } from "./semver.mjs";

const rootDir = process.cwd();
const version = process.argv[2];
const versionOnly = process.argv.includes("--version-only");
const notesFile = versionOnly ? null : process.argv[3];

const packageJsonPath = path.join(rootDir, "package.json");
const cargoTomlPath = path.join(rootDir, "src-tauri", "Cargo.toml");
const cargoLockPath = path.join(rootDir, "src-tauri", "Cargo.lock");
const tauriConfigPath = path.join(rootDir, "src-tauri", "tauri.conf.json");
const changelogPath = path.join(rootDir, "CHANGELOG.md");

function syncCargoVersion(content, nextVersion) {
  const packageSectionRegex =
    /(\[package\][\s\S]*?\r?\nversion\s*=\s*")[^"]*(")/m;
  if (!packageSectionRegex.test(content)) {
    throw new Error(
      "Could not locate [package] version in src-tauri/Cargo.toml",
    );
  }

  return content.replace(packageSectionRegex, `$1${nextVersion}$2`);
}

function syncCargoLockVersion(content, nextVersion) {
  const rootPackageRegex =
    new RegExp(String.raw`(\[\[package\]\]\r?\nname = "${slug}"\r?\nversion = ")[^"]*(")`, "m");
  if (!rootPackageRegex.test(content)) {
    throw new Error(
      'Could not locate root package in src-tauri/Cargo.lock',
    );
  }

  return content.replace(rootPackageRegex, `$1${nextVersion}$2`);
}

export function normalizeReleaseChangelog(content) {
  const trimmed = content.trim();
  return trimmed ? trimmed.replace(/\n{3,}/g, "\n\n") : "No changes";
}

export function releaseNotesAreEmpty(content) {
  return normalizeReleaseChangelog(content) === "No changes";
}

export function updateChangelog(content, nextVersion, releaseNotes, releaseDate = new Date().toISOString().slice(0, 10)) {
  const unreleasedHeading = "## Unreleased";
  const headingIndex = content.indexOf(unreleasedHeading);

  if (headingIndex === -1) {
    throw new Error("CHANGELOG.md must contain a '## Unreleased' heading");
  }

  const tag = `v${nextVersion}`;
  const releaseSection = `## ${tag} - ${releaseDate}\n\n${releaseNotes}`;
  const beforeUnreleased = content.slice(
    0,
    headingIndex + unreleasedHeading.length,
  );
  const afterUnreleased = content
    .slice(headingIndex + unreleasedHeading.length)
    .replace(/^\s+/, "");
  const escapedTag = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const withoutCurrentTag = afterUnreleased.replace(
    new RegExp(
      `^## ${escapedTag} - \\d{4}-\\d{2}-\\d{2}\\n[\\s\\S]*?(?=^## v|(?![\\s\\S]))`,
      "m",
    ),
    "",
  );
  const remainder = withoutCurrentTag.trim();

  return `${beforeUnreleased}\n\n${releaseSection}${remainder ? `\n\n${remainder}` : ""}\n`;
}

async function main() {
  if (!version) {
    throw new Error(
      "Usage: bun prepare.mjs <version> [notes-file | --version-only]",
    );
  }

  parseSemver(version);
  const raw = notesFile ? await readFile(notesFile, "utf8") : process.env.RELEASE_CHANGELOG ?? "";
  const releaseNotes = normalizeReleaseChangelog(raw);
  if (!versionOnly && releaseNotesAreEmpty(releaseNotes)) {
    throw new Error(
      "Release notes are empty. Every release must describe its changes.",
    );
  }

  const packageJson = JSON.parse(await readFile(packageJsonPath, "utf8"));
  packageJson.version = version;
  await writeFile(
    packageJsonPath,
    `${JSON.stringify(packageJson, null, 2)}\n`,
    "utf8",
  );

  const cargoToml = await readFile(cargoTomlPath, "utf8");
  await writeFile(cargoTomlPath, syncCargoVersion(cargoToml, version), "utf8");

  const cargoLock = await readFile(cargoLockPath, "utf8");
  await writeFile(
    cargoLockPath,
    syncCargoLockVersion(cargoLock, version),
    "utf8",
  );

  const tauriConfig = JSON.parse(await readFile(tauriConfigPath, "utf8"));
  tauriConfig.version = version;
  await writeFile(
    tauriConfigPath,
    `${JSON.stringify(tauriConfig, null, 2)}\n`,
    "utf8",
  );

  if (!versionOnly) {
    const date = new Date().toISOString().slice(0, 10);
    const changelog = await readFile(changelogPath, "utf8");
    await writeFile(
      changelogPath,
      updateChangelog(changelog, version, releaseNotes, date),
      "utf8",
    );
    if (bundledNotes) {
      const data = { version, date, notes: releaseNotes };
      await writeFile(bundledNotes, JSON.stringify(data, null, 2) + "\n");
    }
  }

  console.info(
    versionOnly
      ? `Prepared build metadata for v${version}`
      : `Prepared release metadata for v${version}`,
  );
}

if (import.meta.main) {
  main().catch((error) => {
    console.error("Failed to prepare release metadata:", error);
    process.exit(1);
  });
}
