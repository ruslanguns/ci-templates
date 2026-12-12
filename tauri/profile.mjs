import { readFileSync } from "node:fs";

const json = file => JSON.parse(readFileSync(file, "utf8"));
const { schema, tauri } = json("ci.json");
if (schema !== 1 || !tauri || !["manual", "channels"].includes(tauri.version)) {
  throw new Error("Expected ci.json schema 1 with tauri.version manual or channels");
}
export const channels = tauri.version === "channels";
export const product = json("src-tauri/tauri.conf.json").productName;
export const slug = tauri.slug ?? json("package.json").name;
export const bundledNotes = tauri.notes;
export const optionalDownloads = tauri.downloads === "available";
export const defaultUrl = process.env.UPDATER_BASE_URL || tauri.url;

if (typeof slug !== "string" || typeof product !== "string" ||
    !/^[a-zA-Z0-9_-]+$/.test(slug) || !/^[a-zA-Z0-9_ -]+$/.test(product) ||
    !defaultUrl || new URL(defaultUrl).protocol !== "https:") {
  throw new Error("Expected a simple app name, release slug and HTTPS updater URL");
}
