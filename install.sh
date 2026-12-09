#!/usr/bin/env bash
set -euo pipefail

UUID="sungrow-desk@myusernameisze.github.io"
ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PACK_ONLY=0

usage() {
    cat <<EOF
Usage: $(basename "$0") [--pack-only] [-h|--help]

Options:
  --pack-only   Build dist/${UUID}.shell-extension.zip without installing
  -h, --help    Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        --pack-only)
            PACK_ONLY=1
            shift
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        *)
            echo "Unknown option: $1" >&2
            usage >&2
            exit 1
            ;;
    esac
done

if ! command -v python3 >/dev/null 2>&1; then
    echo "Error: python3 is required." >&2
    exit 1
fi

pack_extension() {
    local dest_zip="$1"
    python3 -B - "$ROOT_DIR" "$dest_zip" <<'PY'
import os
import sys
import zipfile
from pathlib import Path

root = Path(sys.argv[1]).resolve()
dest = Path(sys.argv[2]).resolve()

required = [
    "metadata.json",
    "extension.js",
    "prefs.js",
    "stylesheet.css",
    "lib",
    "collector",
]
optional = [
    "config.env.example",
    "LICENSE",
]

for item in required:
    if not (root / item).exists():
        sys.exit(f"Error: missing required extension entry: {item}")

skip_dirs = {"__pycache__", ".git", ".pytest_cache"}
skip_suffixes = (".pyc", ".pyo", ".pyd")
skip_names = {".DS_Store"}

dest.parent.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(dest, "w", compression=zipfile.ZIP_DEFLATED) as zf:
    for name in required + optional:
        path = root / name
        if not path.exists():
            continue
        if path.is_file():
            zf.write(path, arcname=name)
        elif path.is_dir():
            for dirpath, dirnames, filenames in os.walk(path):
                dirnames[:] = sorted(d for d in dirnames if d not in skip_dirs)
                for filename in sorted(filenames):
                    if filename in skip_names or filename.endswith(skip_suffixes):
                        continue
                    full = Path(dirpath) / filename
                    zf.write(full, arcname=full.relative_to(root).as_posix())
PY
}

if [[ "$PACK_ONLY" -eq 1 ]]; then
    OUT_ZIP="$ROOT_DIR/dist/${UUID}.shell-extension.zip"
    pack_extension "$OUT_ZIP"
    echo "Packed $OUT_ZIP"
    exit 0
fi

if ! command -v gnome-extensions >/dev/null 2>&1; then
    echo "Error: gnome-extensions CLI is required to install." >&2
    exit 1
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
BUNDLE_ZIP="$TMP_DIR/${UUID}.shell-extension.zip"

pack_extension "$BUNDLE_ZIP"
gnome-extensions install --force "$BUNDLE_ZIP"

if gnome-extensions enable "$UUID" >/dev/null 2>&1; then
    echo "Installed and enabled $UUID."
else
    echo "Installed $UUID. Log out and back in once so GNOME Shell loads it, then run: gnome-extensions enable $UUID"
fi
