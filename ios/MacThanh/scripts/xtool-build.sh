#!/usr/bin/env bash
# Build Mặc Thanh as an unsigned iOS .ipa on Linux/Windows with xtool.
#
# One-time prerequisites (the script checks each and tells you exactly what is
# missing):
#   1. Swift 6.4+ toolchain  — `swiftly install 6.4.4` (or swift.org installer)
#   2. xtool                 — https://github.com/xtool-org/xtool/releases
#   3. Apple's Xcode.xip     — download from https://developer.apple.com/download/all/?q=Xcode
#                              (requires a free Apple ID; Apple's license does not
#                              allow installing the iOS SDK on non-Apple hardware,
#                              so this file is never bundled here)
#
# Usage:
#   bash scripts/xtool-build.sh                 # build unsigned .ipa
#   bash scripts/xtool-build.sh --install-sdk ~/Downloads/Xcode_27.1.xip
#   bash scripts/xtool-build.sh --sign          # also codesign (needs Apple ID)
#
# Output: xtool/MacThanh.ipa  (and xtool/MacThanh.app)

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MACTHANH_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${MACTHANH_DIR}"

# --- Swift toolchain -------------------------------------------------------
if ! command -v swift >/dev/null 2>&1; then
  for env_file in "$HOME/.local/share/swiftly/env.sh" "$HOME/.swiftly/env.sh"; do
    if [ -f "$env_file" ]; then
      # shellcheck disable=SC1090
      . "$env_file"
      break
    fi
  done
fi
if ! command -v swift >/dev/null 2>&1; then
  echo "ERROR: Swift toolchain not found." >&2
  echo "  Install with: curl -O https://download.swift.org/swiftly/linux/swiftly-\$(uname -m).tar.gz" >&2
  echo "                tar zxf swiftly-*.tar.gz && ./swiftly init --quiet-shell-followup" >&2
  echo "                swiftly install 6.4.4" >&2
  exit 1
fi
echo "Swift: $(swift --version 2>&1 | head -1)"

# --- xtool -----------------------------------------------------------------
if ! command -v xtool >/dev/null 2>&1; then
  for candidate in "$HOME/.local/bin/xtool" "/usr/local/bin/xtool"; do
    if [ -x "$candidate" ]; then
      export PATH="$(dirname "$candidate"):$PATH"
      break
    fi
  done
fi
if ! command -v xtool >/dev/null 2>&1; then
  echo "ERROR: xtool not found." >&2
  echo "  Install: curl -fL https://github.com/xtool-org/xtool/releases/latest/download/xtool-\$(uname -m).AppImage -o xtool" >&2
  echo "           chmod +x xtool && mv xtool ~/.local/bin/" >&2
  exit 1
fi
echo "xtool: $(xtool --version 2>&1 | head -1)"

# --- Fonts -----------------------------------------------------------------
if [ ! -f "Resources/Fonts/Literata-Regular.ttf" ]; then
  echo "Fetching bundled Vietnamese fonts..."
  bash scripts/fetch_fonts.sh
fi

# --- Optional: install Darwin SDK from a local Xcode.xip --------------------
find_xcode_xip() {
  # Look in the usual places so the user does not have to type the path.
  local candidates=()
  for dir in "$HOME/Downloads" "$HOME/Desktop" "$HOME/Documents" "$HOME" "/tmp" "$PWD"; do
    [ -d "$dir" ] || continue
    while IFS= read -r f; do
      candidates+=("$f")
    done < <(find "$dir" -maxdepth 2 -iname "Xcode*.xip" -type f 2>/dev/null)
  done
  if [ "${#candidates[@]}" -eq 0 ]; then
    return 1
  fi
  # Newest first
  printf '%s\n' "${candidates[@]}" | xargs -r ls -t 2>/dev/null | head -1
}

if [ "${1:-}" = "--install-sdk" ]; then
  XIP_PATH="${2:-}"
  if [ -z "$XIP_PATH" ]; then
    XIP_PATH="$(find_xcode_xip || true)"
    if [ -n "$XIP_PATH" ]; then
      echo "Tự tìm thấy Xcode.xip: $XIP_PATH"
    fi
  fi
  if [ -z "$XIP_PATH" ] || [ ! -f "$XIP_PATH" ]; then
    echo "ERROR: Không tìm thấy Xcode.xip." >&2
    if [ -n "${2:-}" ]; then
      echo "  Đường dẫn đã nhập: $2" >&2
      echo "  (file không tồn tại hoặc là thư mục)" >&2
    fi
    cat >&2 <<'MSG'

  Cách lấy Xcode.xip (bắt buộc — iOS SDK chỉ có trong Xcode):
    1. Mở https://developer.apple.com/download/all/?q=Xcode bằng trình duyệt
    2. Đăng nhập Apple ID (miễn phí), đồng ý license
    3. Tải file Xcode_*.xip (khoảng 3-10 GB) — thường vào ~/Downloads
    4. Chạy lại:  bash scripts/xtool-build.sh --install-sdk
       (không cần nhập đường dẫn, script tự tìm trong ~/Downloads)

  Đã quét: ~/Downloads, ~/Desktop, ~/Documents, ~, /tmp, thư mục hiện tại.
MSG
    exit 1
  fi
  echo "Installing Darwin SDK from $XIP_PATH ..."
  xtool sdk install "$XIP_PATH" --slim
  shift 2
fi

# --- Patch OpenAppleMacros for SwiftData macros -----------------------------
# xtool 1.26.0 pins OpenAppleMacros v1.4.1, which lacks the @Model / @Attribute
# macros used by SwiftData. v1.5.0 adds them. Swap the server binary in place
# (the plugin .so files are 0-byte stubs; all macro logic lives in the server).
patch_swiftdata_macros() {
  local sdk_dir="$HOME/.swiftpm/swift-sdks/darwin.artifactbundle"
  [ -d "$sdk_dir" ] || return 0
  if [ -f "$sdk_dir/OpenAppleMacrosServer.bak141" ]; then
    return 0
  fi
  echo "Patching OpenAppleMacros -> v1.5.0 (SwiftData macros)..."
  local arch
  arch="$(uname -m)"
  local tmp
  tmp="$(mktemp -d)"
  if curl -fsSL "https://github.com/xtool-org/OpenAppleMacros/releases/download/v1.5.0/OpenAppleMacrosServer-${arch}.tar.gz" -o "$tmp/oam.tar.gz"; then
    tar xzf "$tmp/oam.tar.gz" -C "$tmp"
    cp "$sdk_dir/OpenAppleMacrosServer" "$sdk_dir/OpenAppleMacrosServer.bak141" 2>/dev/null || true
    cp "$tmp/OpenAppleMacrosServer" "$sdk_dir/OpenAppleMacrosServer"
    chmod +x "$sdk_dir/OpenAppleMacrosServer"
    touch "$sdk_dir/OpenAppleMacrosPlugins/libSwiftDataMacros.so" "$sdk_dir/OpenAppleMacrosPlugins/libFoundationMacros.so"
    echo "  patched."
  else
    echo "  WARN: could not download OpenAppleMacros v1.5.0; SwiftData macros may fail." >&2
  fi
  python3 -c "import shutil,sys; shutil.rmtree(sys.argv[1], ignore_errors=True)" "$tmp"
}

# --- Check Darwin SDK ------------------------------------------------------
SDK_STATUS="$(xtool sdk status 2>&1 || true)"
case "$SDK_STATUS" in
  *"Darwin SDK is installed"*) ;;
  *)
  cat >&2 <<'MSG'
ERROR: Darwin Swift SDK is not installed yet.

xtool needs Apple's iOS SDK, which only ships inside Xcode.xip:
  1. Sign in at https://developer.apple.com/download/all/?q=Xcode (free Apple ID)
  2. Download Xcode.xip and accept the license
  3. Re-run:  bash scripts/xtool-build.sh --install-sdk /path/to/Xcode.xip

Note: Apple's Xcode and Apple SDKs Agreement restricts using the iOS SDK on
non-Apple hardware; install it only if that is acceptable for your use.
MSG
  exit 2
  ;;
esac

patch_swiftdata_macros

# --- Build -----------------------------------------------------------------
CONFIG="release"
SIGN_FLAG=""
for arg in "$@"; do
  case "$arg" in
    --sign) SIGN_FLAG="--sign" ;;
    --debug) CONFIG="debug" ;;
  esac
done

# Signing needs an Apple ID login (xtool auth login). Check before a long build.
if [ -n "$SIGN_FLAG" ]; then
  if ! xtool auth status 2>&1 | grep -q "Logged in"; then
    cat >&2 <<'MSG'
ERROR: --sign cần đăng nhập Apple ID trước.

Chạy lệnh sau trong terminal của bạn (nhập Apple ID + mật khẩu, rồi mã 2FA):
    xtool auth login

Sau khi thấy "Logged in." thì chạy lại:
    bash scripts/xtool-build.sh --sign
MSG
    exit 3
  fi
fi

ensure_xtool_icons() {
  local src="Resources/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png"
  local out_dir="xtool-assets"
  local need_gen=0
  for f in \
    "${out_dir}/AppIcon60x60@2x.png" \
    "${out_dir}/AppIcon60x60@3x.png" \
    "${out_dir}/AppIcon76x76@2x~ipad.png" \
    "${out_dir}/AppIcon83.5x83.5@2x~ipad.png"; do
    if [ ! -s "$f" ] || [ "$src" -nt "$f" ]; then
      need_gen=1
      break
    fi
  done
  if [ "$need_gen" -eq 1 ]; then
    echo "Generating pre-sized iOS app icons in ${out_dir}/ ..."
    python3 - "$src" "$out_dir" <<'PY'
import sys
from pathlib import Path
from PIL import Image

src = Path(sys.argv[1])
out_dir = Path(sys.argv[2])
out_dir.mkdir(parents=True, exist_ok=True)
img = Image.open(src).convert("RGB")
for name, size in {
    "AppIcon60x60@2x.png": (120, 120),
    "AppIcon60x60@3x.png": (180, 180),
    "AppIcon76x76@2x~ipad.png": (152, 152),
    "AppIcon83.5x83.5@2x~ipad.png": (167, 167),
}.items():
    img.resize(size, Image.Resampling.LANCZOS).convert("RGB").save(
        out_dir / name, format="PNG", optimize=True
    )
PY
  fi
}

ensure_xtool_icons

echo "Building MacThanh (${CONFIG})..."
xtool dev build --configuration "${CONFIG}" --ipa ${SIGN_FLAG}

if [ -f "xtool/MacThanh.ipa" ]; then
  python3 - "xtool/MacThanh.ipa" <<'PY'
import plistlib, sys, zipfile

ipa = sys.argv[1]
required_icons = [
    "Payload/MacThanh.app/AppIcon60x60@2x.png",
    "Payload/MacThanh.app/AppIcon60x60@3x.png",
    "Payload/MacThanh.app/AppIcon76x76@2x~ipad.png",
    "Payload/MacThanh.app/AppIcon83.5x83.5@2x~ipad.png",
]
with zipfile.ZipFile(ipa) as z:
    names = set(z.namelist())
    for icon in required_icons:
        assert icon in names and z.getinfo(icon).file_size > 0, f"Missing icon in {ipa}: {icon}"
    pl = plistlib.loads(z.read("Payload/MacThanh.app/Info.plist"))
    assert pl.get("CFBundleIcons"), f"Missing CFBundleIcons in {ipa} Info.plist"
    print(f"Verified icons & CFBundleIcons in {ipa}")
PY
fi

echo
echo "Done. Output:"
ls -la xtool/*.ipa 2>/dev/null || ls -la xtool/ 2>/dev/null
