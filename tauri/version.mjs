import { execFileSync } from "node:child_process";
import { compareSemver, parseSemver } from "./semver.mjs";

const rootDir = process.cwd();

export const CHANNELS = ["alpha", "beta", "stable"];
export const FIRST_STABLE_VERSION = "1.0.0";

// Paths whose changes never reach users: the website, CI tooling, tests and stories.
export const RELEASE_PATHS = [
  ".",
  ":(exclude)website",
  ":(exclude)ci.json",
  ":(exclude)scripts/release",
  ":(exclude).ci",
  ":(exclude).circleci",
  ":(exclude).github",
  ":(exclude).claude",
  ":(exclude).storybook",
  ":(exclude)src/stories",
  ":(exclude)e2e",
  ":(exclude,glob)**/*.test.*",
  ":(exclude,glob)**/*.spec.*",
  ":(exclude,glob)**/*.stories.*",
  ":(exclude,glob)**/tests/**",
];

const LEVELS = ["none", "patch", "minor", "major"];
const PATCH_TYPES = new Set(["fix", "perf", "refactor", "revert"]);
const CONVENTIONAL = /^(\w+)(?:\([^)]*\))?(!)?: \S/;

// feat → minor, fix/perf/refactor/revert → patch, `!` or BREAKING CHANGE → major.
// chore, ci, docs, test, build, style and non-conventional subjects release nothing.
export function commitLevel(subject, body = "") {
  const match = CONVENTIONAL.exec(subject);
  if (!match) return "none";
  const [, type, bang] = match;
  if (bang || /^BREAKING[ -]CHANGE: /m.test(body)) return "major";
  if (type === "feat") return "minor";
  return PATCH_TYPES.has(type) ? "patch" : "none";
}

export function highestLevel(levels) {
  return levels.reduce(
    (highest, level) =>
      LEVELS.indexOf(level) > LEVELS.indexOf(highest) ? level : highest,
    "none",
  );
}

export function bump(version, level) {
  const { major, minor, patch } = parseSemver(version);
  if (level === "major") return `${major + 1}.0.0`;
  if (level === "minor") return `${major}.${minor + 1}.0`;
  if (level === "patch") return `${major}.${minor}.${patch + 1}`;
  return version;
}

// Automatic versioning starts at 1.0.0 and ignores earlier tags.
export function tagVersions(tags) {
  return tags
    .map((tag) => tag.trim())
    .filter((tag) => tag.startsWith("v"))
    .map((tag) => tag.slice(1))
    .filter((version) => {
      try {
        return parseSemver(version).major >= 1;
      } catch {
        return false;
      }
    });
}

function channelOf(version) {
  const { prerelease } = parseSemver(version);
  return prerelease.length === 0 ? "stable" : prerelease[0];
}

function latest(versions) {
  return [...versions].sort(compareSemver).at(-1) ?? null;
}

// The tag a release is compared against: the newest stable or same-channel tag,
// or the newest tag of any channel when that line has not started yet.
export function previousVersion(versions, channel) {
  const sameLine = versions.filter((version) => {
    const versionChannel = channelOf(version);
    return versionChannel === "stable" || versionChannel === channel;
  });
  return latest(sameLine) ?? latest(versions);
}

export function nextPrereleaseNumber(versions, base, channel) {
  const numbers = versions
    .map((version) => parseSemver(version))
    .filter(
      (parsed) =>
        `${parsed.major}.${parsed.minor}.${parsed.patch}` === base &&
        parsed.prerelease.length === 2 &&
        parsed.prerelease[0] === channel &&
        /^\d+$/.test(parsed.prerelease[1]),
    )
    .map((parsed) => Number(parsed.prerelease[1]));
  return Math.max(0, ...numbers) + 1;
}

/**
 * Computes the release for a channel.
 * - Base X.Y.Z: the last stable tag bumped by the commits since it, or 1.0.0 before any stable tag.
 * - stable → X.Y.Z; alpha/beta → X.Y.Z-<channel>.N with N one above the highest existing tag.
 * - A release needs at least one releasable commit since its previous stable or same-channel tag.
 */
export function planRelease({
  channel,
  mergedTags,
  allTags = mergedTags,
  commitsSince,
}) {
  if (!CHANNELS.includes(channel)) {
    throw new Error(
      `Unknown channel: ${channel} (expected ${CHANNELS.join(", ")})`,
    );
  }

  const merged = tagVersions(mergedTags);
  const stable = latest(
    merged.filter((version) => channelOf(version) === "stable"),
  );
  const sinceStable = commitsSince(stable ? `v${stable}` : null);
  const levelSinceStable = highestLevel(
    sinceStable.map((commit) => commit.level),
  );
  const base = stable ? bump(stable, levelSinceStable) : FIRST_STABLE_VERSION;

  const previous = previousVersion(merged, channel);
  const commits = (
    previous === stable ? sinceStable : commitsSince(`v${previous}`)
  ).filter((commit) => commit.level !== "none");

  const version =
    channel === "stable"
      ? base
      : `${base}-${channel}.${nextPrereleaseNumber(tagVersions(allTags), base, channel)}`;

  if (commits.length === 0 || (stable && base === stable)) {
    return {
      channel,
      previous,
      version: null,
      commits,
      reason: "no releasable changes",
    };
  }

  return {
    channel,
    previous,
    version,
    commits,
    reason: `${highestLevel(commits.map((commit) => commit.level))} changes`,
  };
}

const git = (...args) =>
  execFileSync("git", args, {
    cwd: rootDir,
    encoding: "utf8",
    maxBuffer: 1024 * 1024 * 10,
  });

export function gitCommitsSince(ref, run = git) {
  const range = ref ? [`${ref}..HEAD`] : ["HEAD"];
  return run(
    "log",
    "--no-merges",
    "--format=%h%x1f%s%x1f%b%x1e",
    ...range,
    "--",
    ...RELEASE_PATHS,
  )
    .split("\x1e")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [sha, subject, body = ""] = entry.split("\x1f");
      return { sha, subject, level: commitLevel(subject, body) };
    });
}

export function planFromGit(channel, run = git) {
  return planRelease({
    channel,
    mergedTags: run("tag", "--list", "v*", "--merged", "HEAD").split("\n"),
    allTags: run("tag", "--list", "v*").split("\n"),
    commitsSince: (ref) => gitCommitsSince(ref, run),
  });
}

export function describePlan(plan) {
  const head = `${plan.channel}: ${plan.previous ?? "-"} → ${plan.version ?? "no release"} (${plan.reason})`;
  return [
    head,
    ...plan.commits.map(
      (commit) =>
        `  ${commit.level.padEnd(5)} ${commit.subject} (${commit.sha})`,
    ),
  ].join("\n");
}

if (import.meta.main) {
  const [command, channel] = process.argv.slice(2);
  try {
    switch (command) {
      case "plan":
        for (const name of CHANNELS)
          console.log(describePlan(planFromGit(name)));
        break;
      case "next": {
        const plan = planFromGit(channel);
        console.error(describePlan(plan));
        if (!plan.version) throw new Error(`Nothing to release on ${channel}`);
        console.log(plan.version);
        break;
      }
      case "previous-tag": {
        const plan = planFromGit(channel);
        console.log(plan.previous ? `v${plan.previous}` : "");
        break;
      }
      default:
        throw new Error(
          "Usage: version.mjs plan | next <alpha|beta|stable> | previous-tag <alpha|beta|stable>",
        );
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
