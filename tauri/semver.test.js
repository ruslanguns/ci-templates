import { describe, expect, test } from "bun:test";

import {
  formatChangelog,
  resolveReleaseSubject,
} from "./notes.mjs";
import {
  compareSemver,
  formatReleaseTitle,
  parseSemver,
} from "./semver.mjs";
import {
  normalizeReleaseChangelog,
  releaseNotesAreEmpty,
  updateChangelog,
} from "./prepare.mjs";

describe("release version handling", () => {
  test("accepts stable and prerelease SemVer versions", () => {
    expect(parseSemver("1.2.3").prerelease).toEqual([]);
    expect(parseSemver("1.2.3-beta.4").prerelease).toEqual(["beta", "4"]);
  });

  test("rejects versions that are not canonical SemVer", () => {
    expect(() => parseSemver("v1.2.3")).toThrow();
    expect(() => parseSemver("1.2")).toThrow();
    expect(() => parseSemver("01.2.3")).toThrow();
    expect(() => parseSemver("1.2.3-beta.01")).toThrow();
  });

  test("orders prereleases before stable releases", () => {
    expect(compareSemver("1.0.0-beta.2", "1.0.0-beta.1")).toBe(1);
    expect(compareSemver("1.0.0", "1.0.0-beta.2")).toBe(1);
    expect(compareSemver("1.0.0-beta.2", "1.0.0-beta.10")).toBe(-1);
  });
});

describe("release changelog", () => {
  test("requires user-facing notes for every release", () => {
    expect(normalizeReleaseChangelog("  ")).toBe("No changes");
    expect(releaseNotesAreEmpty("No changes")).toBe(true);
    expect(releaseNotesAreEmpty("- Harden the release pipeline")).toBe(false);
  });

  test("writes one trailing newline after updating the changelog", () => {
    const changelog =
      "# Changelog\n\n## Unreleased\n\n## v1.0.0 - 2026-01-01\n\n- Initial release\n\n";

    const updated = updateChangelog(
      changelog,
      "1.0.1",
      "- Fix release validation",
    );

    expect(updated.endsWith("\n")).toBe(true);
    expect(updated.endsWith("\n\n")).toBe(false);
  });

  test("groups known types and keeps unmatched changes visible", () => {
    const config = {
      categories: [{ title: "### Features", pattern: "^feat" }],
      fallback_title: "### Other Changes",
      commit_template: "- {{TITLE}}",
      empty_template: "No changes",
    };
    const commits = [
      { subject: "feat: add updates", title: "Add updates", hash: "1234567" },
      {
        subject: "build: adjust packaging",
        title: "Adjust packaging",
        hash: "7654321",
      },
    ];

    expect(formatChangelog(commits, config)).toBe(
      "### Features\n\n- Add updates\n\n### Other Changes\n\n- Adjust packaging",
    );
  });

  test("removes redundant conventional commit prefixes", () => {
    expect(formatReleaseTitle("feat: add offline fallback (#24)")).toBe(
      "Add offline fallback (#24)",
    );
  });

  test("uses the pull request title for merge commits", () => {
    expect(
      resolveReleaseSubject(
        "Merge pull request #23 from example/feat/atomic-frontend-refactor",
        "feat: atomic frontend refactor",
      ),
    ).toBe("feat: atomic frontend refactor");
  });
});
