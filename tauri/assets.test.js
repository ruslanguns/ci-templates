import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import {
  buildGitHubReleaseBody,
  resolveDirectDownloadAssets,
  stripManagedDownloads,
} from "./body.mjs";
import { buildUpdaterConfig } from "./config.mjs";
import { publishUpdaterPublication } from "./publish.mjs";
import {
  buildUpdaterManifest,
  resolveUpdaterAssets,
} from "./assets.mjs";

const UPDATER_PUBLIC_KEY =
  "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDI5OTM5QTExRDQ4N0I3OEQKUldTTnQ0ZlVFWnFUS1JObDVsV0ZvNUhiWkFYbDdaTEUrZmFQeXcwVVNkK1I4aGQrdnNuRXY1Ny8K";
const temporaryDirectories = [];

function createTemporaryDirectory(prefix) {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("updater publication", () => {
  test("isolates alpha, beta and stable updater endpoints", () => {
    expect(
      buildUpdaterConfig({
        version: "1.0.0-alpha.1",
        publicKey: UPDATER_PUBLIC_KEY,
      }).plugins.updater.endpoints,
    ).toEqual(["https://downloads.example.invalid/sample/alpha/latest.json"]);
    expect(
      buildUpdaterConfig({
        version: "1.0.0-beta.6",
        publicKey: UPDATER_PUBLIC_KEY,
      }).plugins.updater.endpoints,
    ).toEqual(["https://downloads.example.invalid/sample/beta/latest.json"]);
    expect(
      buildUpdaterConfig({
        version: "1.0.0",
        publicKey: UPDATER_PUBLIC_KEY,
      }).plugins.updater.endpoints,
    ).toEqual(["https://downloads.example.invalid/sample/stable/latest.json"]);
  });

  test("requires an updater public key", () => {
    expect(() =>
      buildUpdaterConfig({
        version: "1.0.0-beta.6",
        publicKey: " ",
      }),
    ).toThrow("UPDATER_PUBLIC_KEY is missing");
  });

  test("rejects malformed updater public keys", () => {
    expect(() =>
      buildUpdaterConfig({
        version: "1.0.0-beta.6",
        publicKey: "not-base64",
      }),
    ).toThrow("UPDATER_PUBLIC_KEY is not valid base64");
    expect(() =>
      buildUpdaterConfig({
        version: "1.0.0-beta.6",
        publicKey: Buffer.from("not a minisign key").toString("base64"),
      }),
    ).toThrow("UPDATER_PUBLIC_KEY is not a minisign public key");
  });

  test("resolves signed updater artifacts for every supported platform", () => {
    const artifactsDirectory = createTemporaryDirectory("sample-artifacts-");
    writeFileSync(join(artifactsDirectory, "Sample.app.tar.gz"), "mac");
    writeFileSync(join(artifactsDirectory, "Sample.app.tar.gz.sig"), "mac-sig");
    writeFileSync(
      join(artifactsDirectory, "Sample_1.0.0-beta.6_x64-setup.exe"),
      "win",
    );
    writeFileSync(
      join(artifactsDirectory, "Sample_1.0.0-beta.6_x64-setup.exe.sig"),
      "win-sig",
    );
    writeFileSync(
      join(artifactsDirectory, "Sample_1.0.0-beta.5_x64-setup.exe"),
      "stale-win",
    );
    writeFileSync(
      join(artifactsDirectory, "Sample_1.0.0-beta.5_x64-setup.exe.sig"),
      "stale-win-sig",
    );

    expect(resolveUpdaterAssets(artifactsDirectory, "1.0.0-beta.6")).toEqual({
      "darwin-aarch64": {
        asset: "Sample.app.tar.gz",
        signature: "mac-sig",
      },
      "windows-x86_64": {
        asset: "Sample_1.0.0-beta.6_x64-setup.exe",
        signature: "win-sig",
      },
    });
  });

  test("requires updater signatures", () => {
    const artifactsDirectory = createTemporaryDirectory("sample-artifacts-");
    writeFileSync(join(artifactsDirectory, "Sample.app.tar.gz"), "mac");
    writeFileSync(join(artifactsDirectory, "Sample.app.tar.gz.sig"), "mac-sig");
    writeFileSync(
      join(artifactsDirectory, "Sample_1.0.0-beta.6_x64-setup.exe"),
      "win",
    );

    expect(() =>
      resolveUpdaterAssets(artifactsDirectory, "1.0.0-beta.6"),
    ).toThrow("Missing updater signature");
  });

  test("builds a static manifest with literal signatures", () => {
    const manifest = buildUpdaterManifest({
      version: "1.0.0-beta.6",
      channel: "beta",
      notes: "  Fix update delivery  ",
      baseUrl: "https://downloads.example.invalid/",
      pubDate: "2026-07-25T12:00:00.000Z",
      assets: {
        "darwin-aarch64": {
          asset: "Sample.app.tar.gz",
          signature: "mac-signature",
        },
        "windows-x86_64": {
          asset: "Sample_1.0.0-beta.6_x64-setup.exe",
          signature: "windows-signature",
        },
      },
    });

    expect(manifest).toEqual({
      version: "1.0.0-beta.6",
      notes: "Fix update delivery",
      pub_date: "2026-07-25T12:00:00.000Z",
      platforms: {
        "darwin-aarch64": {
          signature: "mac-signature",
          url: "https://downloads.example.invalid/sample/beta/1.0.0-beta.6/Sample.app.tar.gz",
        },
        "windows-x86_64": {
          signature: "windows-signature",
          url: "https://downloads.example.invalid/sample/beta/1.0.0-beta.6/Sample_1.0.0-beta.6_x64-setup.exe",
        },
      },
    });
  });

  test("publishes the mutable manifest last", async () => {
    const publicationDirectory = createTemporaryDirectory("sample-publication-");
    const versionDirectory = join(
      publicationDirectory,
      "sample",
      "beta",
      "1.0.0-beta.6",
    );
    mkdirSync(versionDirectory, { recursive: true });
    writeFileSync(join(versionDirectory, "Sample.app.tar.gz"), "mac");
    writeFileSync(join(versionDirectory, "Sample.app.tar.gz.sig"), "sig");
    writeFileSync(join(versionDirectory, "._Sample.app.tar.gz"), "metadata");
    writeFileSync(
      join(publicationDirectory, "sample", "beta", "latest.json"),
      "{}",
    );

    const requests = [];
    await publishUpdaterPublication({
      publicationDirectory,
      baseUrl: "https://downloads.example.invalid/",
      username: "publisher",
      password: "password",
      fetchImplementation: async (url, options) => {
        requests.push({ url, options });
        return { ok: true, status: 200 };
      },
    });

    expect(requests.map(({ url }) => url)).toEqual([
      "https://downloads.example.invalid/sample/beta/1.0.0-beta.6/",
      "https://downloads.example.invalid/sample/beta/1.0.0-beta.6/",
      "https://downloads.example.invalid/sample/beta/",
    ]);
    expect(requests.at(-1).options.headers["Cache-Control"]).toBe(
      "no-cache, no-store, must-revalidate",
    );
    expect(requests.at(-1).options.body.get("file").name).toBe("latest.json");
    expect(
      requests.some(({ options }) =>
        options.body.get("file").name.startsWith("._"),
      ),
    ).toBe(false);
  });
});

describe("direct release links", () => {
  test("discovers existing direct installers in display order", () => {
    const artifactsDirectory = createTemporaryDirectory("sample-downloads-");
    for (const name of [
      "._Sample_1.0.0-beta.6_aarch64.dmg",
      "Sample_1.0.0-beta.5_aarch64.zip",
      "Sample_1.0.0-beta.6_aarch64.zip",
      "Sample_1.0.0-beta.6_x64-setup.exe",
      "Sample_1.0.0-beta.6_aarch64.dmg",
    ]) {
      writeFileSync(join(artifactsDirectory, name), name);
    }

    expect(
      resolveDirectDownloadAssets(artifactsDirectory, "1.0.0-beta.6"),
    ).toEqual([
      {
        asset: "Sample_1.0.0-beta.6_x64-setup.exe",
        label: "Windows x64 installer",
        order: 10,
      },
      {
        asset: "Sample_1.0.0-beta.6_aarch64.dmg",
        label: "macOS Apple Silicon disk image",
        order: 20,
      },
      {
        asset: "Sample_1.0.0-beta.6_aarch64.zip",
        label: "macOS Apple Silicon archive",
        order: 30,
      },
    ]);
  });

  test("keeps managed download links out of updater notes", () => {
    const body = buildGitHubReleaseBody({
      version: "1.0.0-beta.6",
      notes: "### Fixed\n\n- Repair updater delivery",
      baseUrl: "https://downloads.example.invalid",
      downloads: [
        {
          asset: "Sample_1.0.0-beta.6_x64-setup.exe",
          label: "Windows x64 installer",
        },
      ],
    });

    expect(body).toContain(
      "https://downloads.example.invalid/sample/beta/1.0.0-beta.6/Sample_1.0.0-beta.6_x64-setup.exe",
    );
    expect(body).toContain("https://downloads.example.invalid/sample/beta/latest.json");
    expect(stripManagedDownloads(body)).toBe(
      "### Fixed\n\n- Repair updater delivery",
    );
  });
});
