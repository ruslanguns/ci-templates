import { defaultUrl } from "./profile.mjs";
import { readFileSync, readdirSync } from "node:fs";
import { basename, extname, join, relative, sep } from "node:path";

function listFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith("._")) return [];
    const path = join(directory, entry.name);
    return entry.isDirectory() ? listFiles(path) : [path];
  });
}

function contentType(path) {
  if (path.endsWith(".json")) return "application/json";
  if (path.endsWith(".tar.gz")) return "application/gzip";
  switch (extname(path)) {
    case ".dmg":
      return "application/x-apple-diskimage";
    case ".exe":
      return "application/vnd.microsoft.portable-executable";
    case ".msi":
      return "application/x-msi";
    case ".sig":
      return "text/plain; charset=utf-8";
    case ".zip":
      return "application/zip";
    default:
      return "application/octet-stream";
  }
}

export async function publishUpdaterPublication({
  publicationDirectory,
  baseUrl,
  username,
  password,
  fetchImplementation = fetch,
}) {
  const normalizedBaseUrl = baseUrl.replace(/\/+$/, "");
  const files = listFiles(publicationDirectory).sort((left, right) => {
    const leftManifest = left.endsWith(`${sep}latest.json`);
    const rightManifest = right.endsWith(`${sep}latest.json`);
    return (
      Number(leftManifest) - Number(rightManifest) || left.localeCompare(right)
    );
  });

  for (const path of files) {
    const key = relative(publicationDirectory, path).split(sep).join("/");
    const manifest = key.endsWith("/latest.json");
    const filename = basename(path);
    const directory = key
      .split("/")
      .slice(0, -1)
      .map((segment) => encodeURIComponent(segment))
      .join("/");
    const form = new FormData();
    form.append(
      "file",
      new Blob([readFileSync(path)], { type: contentType(path) }),
      filename,
    );
    const response = await fetchImplementation(
      `${normalizedBaseUrl}/${directory}/`,
      {
        method: "PUT",
        headers: {
          Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`,
          "Cache-Control": manifest
            ? "no-cache, no-store, must-revalidate"
            : "public, max-age=31536000, immutable",
        },
        body: form,
      },
    );
    if (!response.ok) {
      throw new Error(`Failed to publish ${key}: HTTP ${response.status}`);
    }
    console.log(`Published ${key}`);
  }
}

if (import.meta.main) {
  const [publicationDirectory] = process.argv.slice(2);
  const username = process.env.UPDATER_PUBLISH_USERNAME;
  const password = process.env.UPDATER_PUBLISH_PASSWORD;

  if (!publicationDirectory || !username || !password) {
    throw new Error(
      "Usage: UPDATER_PUBLISH_USERNAME=<user> UPDATER_PUBLISH_PASSWORD=<password> publish.mjs <publication-dir>",
    );
  }

  await publishUpdaterPublication({
    publicationDirectory,
    baseUrl: defaultUrl,
    username,
    password,
  });
}
