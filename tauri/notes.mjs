import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { channels } from "./profile.mjs";
import { formatReleaseTitle } from "./semver.mjs";

const configPath = new URL(channels ? "all.json" : "public.json", import.meta.url);

function getCommits(fromRef, toRef) {
  const output = execFileSync(
    "git",
    [
      "log",
      `${fromRef}..${toRef}`,
      "--first-parent",
      "--pretty=format:%s%x1f%b%x1f%H%x1e",
    ],
    { encoding: "utf8", maxBuffer: 1024 * 1024 * 10 },
  ).trim();

  if (!output) return [];

  return output
    .split("\x1e")
    .map((record) => record.trim())
    .filter(Boolean)
    .map((record) => {
      const [subject, body, hash] = record.split("\x1f");
      const releaseSubject = channels ? resolveReleaseSubject(subject, body) : subject;
      return {
        subject: releaseSubject,
        title: formatReleaseTitle(releaseSubject),
        hash: hash.slice(0, 7),
      };
    });
}

export function resolveReleaseSubject(subject, body) {
  if (!/^Merge pull request #\d+/.test(subject)) return subject;

  const pullRequestTitle = body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);

  return pullRequestTitle ?? subject;
}

function categorize(commits, config) {
  const buckets = new Map();
  const matched = new Set();

  for (const cat of config.categories) {
    const re = new RegExp(cat.pattern);
    const matchedCommits = commits.filter((c) => re.test(c.subject));
    if (matchedCommits.length > 0) {
      buckets.set(cat.title, matchedCommits);
      matchedCommits.forEach((c) => matched.add(c.hash));
    }
  }

  return { buckets, unmatched: commits.filter((c) => !matched.has(c.hash)) };
}

export function formatChangelog(commits, config) {
  if (commits.length === 0) return config.empty_template;

  const { buckets, unmatched } = categorize(commits, config);
  const sections = [];

  for (const [title, categoryCommits] of buckets) {
    const lines = categoryCommits
      .map((c) => config.commit_template.replace("{{TITLE}}", c.title))
      .join("\n");
    sections.push(`${title}\n\n${lines}`);
  }

  if (unmatched.length > 0 && config.include_unmatched !== false) {
    const title = config.fallback_title ?? "### Other Changes";
    const lines = unmatched
      .map((c) => config.commit_template.replace("{{TITLE}}", c.title))
      .join("\n");
    sections.push(`${title}\n\n${lines}`);
  }

  const result = sections.join("\n\n");
  return result || config.empty_template;
}

if (import.meta.main) {
  const fromRef = process.argv[2];
  const toRef = process.argv[3] || "HEAD";

  if (!fromRef) {
    console.error(
      "Usage: bun notes.mjs <from-ref> [to-ref]",
    );
    process.exit(1);
  }

  const config = JSON.parse(readFileSync(configPath, "utf8"));

  const commits = getCommits(fromRef, toRef);
  const changelog = formatChangelog(commits, config);

  process.stdout.write(changelog);
}
