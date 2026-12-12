"""Verify final WebExtension ZIPs without extracting or executing their contents."""
import argparse
from io import BytesIO
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import stat
from zipfile import ZipFile

MIB = 1024 * 1024


def unique(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate JSON key")
    return result


def check_package(data, version, settings_key, limit):
    with ZipFile(BytesIO(data)) as archive:
        entries = archive.infolist()
        if len(entries) > 4096 or sum(e.file_size for e in entries) > limit:
            raise ValueError("Expanded package exceeds limits")
        seen, files = set(), set()
        for entry in entries:
            name = entry.filename.rstrip("/")
            if (not name or "\\" in name or ":" in name or ".." in PurePosixPath(name).parts
                    or name.startswith("/") or str(PurePosixPath(name)) != name
                    or name.casefold() in seen or stat.S_ISLNK(entry.external_attr >> 16)):
                raise ValueError("Unsafe or duplicate ZIP entry")
            seen.add(name.casefold())
            if not entry.is_dir() and entry.file_size:
                files.add(name)
        if "manifest.json" not in files or archive.getinfo("manifest.json").file_size > MIB:
            raise ValueError("Missing or oversized root manifest")
        manifest = json.loads(archive.read("manifest.json"), object_pairs_hook=unique)
        if manifest.get("version") != version or manifest.get("manifest_version") not in (2, 3):
            raise ValueError("Unexpected extension version or manifest format")
        if settings_key and settings_key not in manifest.get("browser_specific_settings", {}):
            raise ValueError("Missing browser-specific settings")
        background = manifest.get("background", {})
        refs = list(background.get("scripts", [])) + list(manifest.get("icons", {}).values())
        for field in ("service_worker", "page"):
            if field in background:
                refs.append(background[field])
        for field in ("action", "browser_action", "page_action"):
            if "default_popup" in manifest.get(field, {}):
                refs.append(manifest[field]["default_popup"])
        if "default_locale" in manifest:
            refs.append("_locales/" + manifest["default_locale"] + "/messages.json")
        if any(ref.lstrip("/") not in files for ref in refs):
            raise ValueError("Missing manifest resource")
        if archive.testzip() is not None:
            raise ValueError("Invalid ZIP checksum")


def verify(packages, version, max_mib):
    if not isinstance(packages, dict) or not 1 <= len(packages) <= 16 or not 1 <= max_mib <= 512:
        raise ValueError("Invalid package count or size limit")
    remaining = max_mib * MIB
    sums = {}
    for target, spec in packages.items():
        path = Path(spec["file"])
        if (not target or not re.fullmatch(r"[a-zA-Z0-9._+-]+\.zip", path.name)
                or path.name.casefold() in sums or path.is_symlink() or not path.is_file()
                or not path.resolve().is_relative_to(Path.cwd().resolve())):
            raise ValueError("Expected distinct ZIP names inside the workspace")
        remaining -= path.stat().st_size
        if remaining < 0:
            raise ValueError("Combined ZIP size exceeds limit")
        data = path.read_bytes()
        check_package(data, version, spec.get("settings"), max_mib * MIB)
        sums[path.name.casefold()] = f"{hashlib.sha256(data).hexdigest()}  {path.name}"
    return "\n".join(sorted(sums.values(), key=lambda line: line[66:]))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--packages", required=True, help="JSON map of targets to file and optional settings key")
    parser.add_argument("--version", required=True)
    parser.add_argument("--max-mib", type=int, required=True)
    args = parser.parse_args()
    print(verify(json.loads(args.packages, object_pairs_hook=unique), args.version, args.max_mib))
