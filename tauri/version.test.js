import { describe, expect, test } from "bun:test";

import {
  bump,
  commitLevel,
  planRelease,
  tagVersions,
} from "./version.mjs";

const commit = (subject, body = "") => ({
  sha: "abc1234",
  subject,
  level: commitLevel(subject, body),
});

function plan(channel, tags, commitsByRef, allTags = tags) {
  return planRelease({
    channel,
    mergedTags: tags,
    allTags,
    commitsSince: (ref) => commitsByRef[ref ?? "root"] ?? [],
  });
}

describe("commitLevel", () => {
  test("maps Conventional Commit types to release levels", () => {
    expect(commitLevel("feat(live): add notes")).toBe("minor");
    expect(commitLevel("fix: stop crash")).toBe("patch");
    expect(commitLevel("perf(audio): faster resampling")).toBe("patch");
    expect(commitLevel("refactor: split manager")).toBe("patch");
    expect(commitLevel("feat!: drop legacy settings")).toBe("major");
    expect(commitLevel("fix: x", "BREAKING CHANGE: settings reset")).toBe(
      "major",
    );
    expect(commitLevel("chore: prepare release v1.0.0-beta.16")).toBe("none");
    expect(commitLevel("style: format")).toBe("none");
    expect(commitLevel("Merge pull request #65")).toBe("none");
  });

  test("bumps stable versions by level", () => {
    expect(bump("1.2.3", "major")).toBe("2.0.0");
    expect(bump("1.2.3", "minor")).toBe("1.3.0");
    expect(bump("1.2.3", "patch")).toBe("1.2.4");
    expect(bump("1.2.3", "none")).toBe("1.2.3");
  });

  test("ignores upstream tags below 1.0.0 and non-version tags", () => {
    expect(tagVersions(["v0.6.9", "v1.0.0-beta.1", "pr-assets", ""])).toEqual([
      "1.0.0-beta.1",
    ]);
  });
});

describe("planRelease before the first stable release", () => {
  const tags = ["v0.6.9", "v1.0.0-beta.15", "v1.0.0-beta.16"];
  const commits = {
    "v1.0.0-beta.16": [commit("feat: agent tools"), commit("chore: tidy")],
  };

  test("beta continues the beta count", () => {
    expect(plan("beta", tags, commits).version).toBe("1.0.0-beta.17");
  });

  test("alpha starts its own count on 1.0.0", () => {
    const result = plan("alpha", tags, commits);
    expect(result.version).toBe("1.0.0-alpha.1");
    expect(result.previous).toBe("1.0.0-beta.16");
  });

  test("alpha counts only alpha tags", () => {
    const withAlpha = [...tags, "v1.0.0-alpha.1", "v1.0.0-alpha.2"];
    const result = plan("alpha", withAlpha, {
      "v1.0.0-alpha.2": [commit("fix: overlay focus")],
    });
    expect(result.version).toBe("1.0.0-alpha.3");
    expect(result.previous).toBe("1.0.0-alpha.2");
  });

  test("stable graduates to 1.0.0", () => {
    expect(plan("stable", tags, commits).version).toBe("1.0.0");
  });

  test("nothing releasable stops the release", () => {
    const result = plan("beta", tags, {
      "v1.0.0-beta.16": [commit("chore: ci")],
    });
    expect(result.version).toBeNull();
    expect(result.reason).toBe("no releasable changes");
  });

  test("the counter skips tags created on other branches", () => {
    const allTags = [...tags, "v1.0.0-beta.17"];
    expect(plan("beta", tags, commits, allTags).version).toBe("1.0.0-beta.18");
  });
});

describe("planRelease after a stable release", () => {
  const tags = ["v1.0.0-beta.17", "v1.0.0"];

  test("a feature opens the next minor prerelease line", () => {
    const result = plan("beta", tags, {
      "v1.0.0": [commit("feat: export notes")],
    });
    expect(result.version).toBe("1.1.0-beta.1");
  });

  test("a fix-only change opens the next patch line", () => {
    const result = plan("alpha", tags, {
      "v1.0.0": [commit("fix: tray icon")],
    });
    expect(result.version).toBe("1.0.1-alpha.1");
  });

  test("later prereleases keep the highest base since stable", () => {
    const withBeta = [...tags, "v1.1.0-beta.1"];
    const result = plan("beta", withBeta, {
      "v1.0.0": [commit("feat: export notes"), commit("fix: tray icon")],
      "v1.1.0-beta.1": [commit("fix: tray icon")],
    });
    expect(result.version).toBe("1.1.0-beta.2");
    expect(result.commits).toHaveLength(1);
  });

  test("stable uses the base computed from commits", () => {
    const result = plan("stable", [...tags, "v1.1.0-beta.2"], {
      "v1.0.0": [commit("feat: export notes")],
      "v1.1.0-beta.2": [],
    });
    expect(result.version).toBe("1.1.0");
  });

  test("a breaking change opens the next major", () => {
    const result = plan("stable", tags, {
      "v1.0.0": [commit("feat!: new storage")],
    });
    expect(result.version).toBe("2.0.0");
  });

  test("rejects unknown channels", () => {
    expect(() => plan("nightly", tags, {})).toThrow("Unknown channel");
  });
});
