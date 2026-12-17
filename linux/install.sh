#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
BIN_SRC="$SCRIPT_DIR/target/release/mac-thanh"
STANDALONE_SRC="$REPO_ROOT/.next/standalone"
ICON_PNG="$REPO_ROOT/public/icons/icon-192.png"
ICON_SVG="$REPO_ROOT/public/favicon.svg"

if [[ ! -x "$BIN_SRC" ]]; then
  echo "Đang biên dịch Tauri v2 release..."
  (cd "$SCRIPT_DIR" && cargo build --release -j 4)
fi

if [[ -f "$STANDALONE_SRC/server.js" ]]; then
  rm -rf "$HOME/.local/share/mac-thanh/standalone"
  mkdir -p "$HOME/.local/share/mac-thanh/standalone"
  cp -a "$STANDALONE_SRC/." "$HOME/.local/share/mac-thanh/standalone/"
fi

mkdir -p "$HOME/.local/bin" \
         "$HOME/.local/share/applications" \
         "$HOME/.local/share/icons/hicolor/192x192/apps" \
         "$HOME/.local/share/icons/hicolor/scalable/apps"

install -m 755 "$BIN_SRC" "$HOME/.local/bin/mac-thanh"
if [[ -f "$ICON_PNG" ]]; then
  install -m 644 "$ICON_PNG" "$HOME/.local/share/icons/hicolor/192x192/apps/io.macthanh.Reader.png"
fi
if [[ -f "$ICON_SVG" ]]; then
  install -m 644 "$ICON_SVG" "$HOME/.local/share/icons/hicolor/scalable/apps/io.macthanh.Reader.svg"
fi
install -m 644 "$SCRIPT_DIR/mac-thanh.desktop" "$HOME/.local/share/applications/io.macthanh.Reader.desktop"

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$HOME/.local/share/applications" >/dev/null 2>&1 || true
fi

echo "Đã cài Mặc Thanh Desktop vào ~/.local/bin/mac-thanh và menu ứng dụng Fedora."
