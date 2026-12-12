import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("manual versions bundle product notes and route prereleases to beta", () => {
  const cwd = mkdtempSync(join(tmpdir(), "tauri-release-"));
  const write = (name, value) => writeFileSync(join(cwd, name), value);
  const read = name => readFileSync(join(cwd, name), "utf8");
  const run = (tool, ...args) =>
    execFileSync(process.execPath, [join(import.meta.dir, tool), ...args], { cwd });
  const version = "1.1.0-alpha.1";
  try {
    mkdirSync(join(cwd, "src-tauri"));
    mkdirSync(join(cwd, "files"));
    write("ci.json", JSON.stringify({ schema: 1, tauri: {
      version: "manual", notes: "bundled.json", downloads: "available", url: "https://example.invalid",
    } }));
    write("package.json", '{"name":"sample","version":"1.0.0"}');
    write("src-tauri/tauri.conf.json", '{"productName":"Sample","version":"1.0.0"}');
    write("src-tauri/Cargo.toml", '[package]\nversion = "1.0.0"');
    write("src-tauri/Cargo.lock", '[[package]]\nname = "sample"\nversion = "1.0.0"');
    write("CHANGELOG.md", "## Unreleased\n");
    write("notes.md", "### Added\n\n- Item");
    write("files/Sample_" + version + "_x64-setup.exe", "fixture");
    run("prepare.mjs", version, "notes.md");
    expect(JSON.parse(read("bundled.json"))).toMatchObject({ version, notes: read("notes.md") });
    expect(read("src-tauri/Cargo.lock")).toContain(version);
    run("body.mjs", version, "files", "notes.md", "body.md");
    expect(read("body.md")).toContain("/sample/beta/latest.json");
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
});
