#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"

echo "==> [1/4] Building Next.js standalone Desktop bundle..."
cd "${REPO_ROOT}"
DESKTOP_STANDALONE=1 npm run build

if [[ ! -f ".next/standalone/server.js" ]]; then
  echo "ERROR: .next/standalone/server.js not found after build." >&2
  exit 1
fi

rm -rf ".next/standalone/public" ".next/standalone/.next/static"
cp -a "public" ".next/standalone/public"
mkdir -p ".next/standalone/.next"
cp -a ".next/static" ".next/standalone/.next/static"

echo "==> [2/4] Syncing standalone assets to ~/.local/share/mac-thanh/standalone..."
rm -rf "${HOME}/.local/share/mac-thanh/standalone"
mkdir -p "${HOME}/.local/share/mac-thanh/standalone"
cp -a ".next/standalone/." "${HOME}/.local/share/mac-thanh/standalone/"

echo "==> [3/4] Compiling Tauri v2 release binary (mac-thanh)..."
cd "${SCRIPT_DIR}"
cargo build --release -j 4

echo "==> [4/4] Installing into ~/.local/bin and desktop menu..."
"${SCRIPT_DIR}/install.sh"
~/.local/bin/mac-thanh --check
