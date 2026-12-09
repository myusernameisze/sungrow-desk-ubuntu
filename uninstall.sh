#!/usr/bin/env bash
set -euo pipefail

UUID="sungrow-desk@myusernameisze.github.io"
PURGE=0

usage() {
    cat <<EOF
Usage: $(basename "$0") [--purge] [-h|--help]

Options:
  --purge     Also remove ~/.config/sungrow-desk and ~/.cache/sungrow-desk
  -h, --help  Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        --purge)
            PURGE=1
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

if command -v gnome-extensions >/dev/null 2>&1; then
    gnome-extensions disable "$UUID" >/dev/null 2>&1 || true
    gnome-extensions uninstall "$UUID" >/dev/null 2>&1 || true
fi

EXT_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/${UUID}"
if [[ -e "$EXT_DIR" ]]; then
    rm -rf "$EXT_DIR"
fi

if [[ "$PURGE" -eq 1 ]]; then
    rm -rf "${XDG_CONFIG_HOME:-$HOME/.config}/sungrow-desk" "${XDG_CACHE_HOME:-$HOME/.cache}/sungrow-desk"
    echo "Uninstalled $UUID and purged configuration and cache."
else
    echo "Uninstalled $UUID (preserved ~/.config/sungrow-desk and ~/.cache/sungrow-desk; pass --purge to remove)."
fi
