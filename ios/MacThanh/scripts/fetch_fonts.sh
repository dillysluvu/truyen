#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MACTHANH_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
FONTS_DIR="${MACTHANH_DIR}/Resources/Fonts"

mkdir -p "${FONTS_DIR}"

REQUIRED_FONTS=(
  "Literata-Regular.ttf"
  "Literata-Italic.ttf"
  "Literata-Medium.ttf"
  "Literata-SemiBold.ttf"
  "Literata-Bold.ttf"
  "Lora-Regular.ttf"
  "Lora-Italic.ttf"
  "Lora-Medium.ttf"
  "Lora-SemiBold.ttf"
  "Lora-Bold.ttf"
  "Merriweather-Regular.ttf"
  "Merriweather-Italic.ttf"
  "Merriweather-Bold.ttf"
  "BeVietnamPro-Regular.ttf"
  "BeVietnamPro-Medium.ttf"
  "BeVietnamPro-SemiBold.ttf"
  "BeVietnamPro-Bold.ttf"
)

pinned_url_for_font() {
  case "$1" in
    BeVietnamPro-Regular.ttf)
      echo "https://raw.githubusercontent.com/google/fonts/main/ofl/bevietnampro/BeVietnamPro-Regular.ttf" ;;
    BeVietnamPro-Medium.ttf)
      echo "https://raw.githubusercontent.com/google/fonts/main/ofl/bevietnampro/BeVietnamPro-Medium.ttf" ;;
    BeVietnamPro-SemiBold.ttf)
      echo "https://raw.githubusercontent.com/google/fonts/main/ofl/bevietnampro/BeVietnamPro-SemiBold.ttf" ;;
    BeVietnamPro-Bold.ttf)
      echo "https://raw.githubusercontent.com/google/fonts/main/ofl/bevietnampro/BeVietnamPro-Bold.ttf" ;;
    Literata-Regular.ttf)
      echo "https://fonts.gstatic.com/s/literata/v40/or3PQ6P12-iJxAIgLa78DkrbXsDgk0oVDaDPYLanFLHpPf2TbBG_F_Y.ttf" ;;
    Literata-Italic.ttf)
      echo "https://fonts.gstatic.com/s/literata/v40/or3NQ6P12-iJxAIgLYT1PLs1Zd0nfUwAbeGVKoRYzNiCp1OUedn8_7XWSQ.ttf" ;;
    Literata-Medium.ttf)
      echo "https://fonts.gstatic.com/s/literata/v40/or3PQ6P12-iJxAIgLa78DkrbXsDgk0oVDaDPYLanFLHpPf2TbCO_F_Y.ttf" ;;
    Literata-SemiBold.ttf)
      echo "https://fonts.gstatic.com/s/literata/v40/or3PQ6P12-iJxAIgLa78DkrbXsDgk0oVDaDPYLanFLHpPf2TbM-4F_Y.ttf" ;;
    Literata-Bold.ttf)
      echo "https://fonts.gstatic.com/s/literata/v40/or3PQ6P12-iJxAIgLa78DkrbXsDgk0oVDaDPYLanFLHpPf2TbPa4F_Y.ttf" ;;
    Lora-Regular.ttf)
      echo "https://fonts.gstatic.com/s/lora/v37/0QI6MX1D_JOuGQbT0gvTJPa787weuyJG.ttf" ;;
    Lora-Italic.ttf)
      echo "https://fonts.gstatic.com/s/lora/v37/0QI8MX1D_JOuMw_hLdO6T2wV9KnW-MoFkqg.ttf" ;;
    Lora-Medium.ttf)
      echo "https://fonts.gstatic.com/s/lora/v37/0QI6MX1D_JOuGQbT0gvTJPa787wsuyJG.ttf" ;;
    Lora-SemiBold.ttf)
      echo "https://fonts.gstatic.com/s/lora/v37/0QI6MX1D_JOuGQbT0gvTJPa787zAvCJG.ttf" ;;
    Lora-Bold.ttf)
      echo "https://fonts.gstatic.com/s/lora/v37/0QI6MX1D_JOuGQbT0gvTJPa787z5vCJG.ttf" ;;
    Merriweather-Regular.ttf)
      echo "https://fonts.gstatic.com/s/merriweather/v33/u-4D0qyriQwlOrhSvowK_l5UcA6zuSYEqOzpPe3HOZJ5eX1WtLaQwmYiScCmDxhtNOKl8yDr3icqEw.ttf" ;;
    Merriweather-Italic.ttf)
      echo "https://fonts.gstatic.com/s/merriweather/v33/u-4B0qyriQwlOrhSvowK_l5-eTxCVx0ZbwLvKH2Gk9hLmp0v5yA-xXPqCzLvPee1XYk_XSf-FmTCUF3w.ttf" ;;
    Merriweather-Bold.ttf)
      echo "https://fonts.gstatic.com/s/merriweather/v33/u-4D0qyriQwlOrhSvowK_l5UcA6zuSYEqOzpPe3HOZJ5eX1WtLaQwmYiScCmDxhtNOKl8yDrOSAqEw.ttf" ;;
    *)
      echo "" ;;
  esac
}

verify_ttf() {
  local file_path="$1"
  if [[ ! -s "${file_path}" ]]; then
    echo "ERROR: Font file is missing or empty: ${file_path}" >&2
    return 1
  fi

  local header_hex
  header_hex="$(python3 -c '
import sys
with open(sys.argv[1], "rb") as f:
    print(f.read(4).hex())
' "${file_path}")"

  case "${header_hex}" in
    00010000|4f54544f|74727565)
      return 0
      ;;
    *)
      echo "ERROR: Invalid TTF/OTF header (${header_hex}) for ${file_path}" >&2
      rm -f "${file_path}"
      return 1
      ;;
  esac
}

download_file() {
  local url="$1"
  local dest="$2"
  local tmp="${dest}.tmp"
  rm -f "${tmp}"
  curl -fsSL --retry 3 --retry-delay 2 -o "${tmp}" "${url}"
  mv "${tmp}" "${dest}"
  verify_ttf "${dest}"
}

resolve_css2_url_for_font() {
  local target_font="$1"
  local css_url="https://fonts.googleapis.com/css2?family=Literata:ital,wght@0,400;0,500;0,600;0,700;1,400&family=Lora:ital,wght@0,400;0,500;0,600;0,700;1,400&family=Merriweather:ital,wght@0,400;0,700;1,400&display=swap"
  curl -fsSL --retry 3 --retry-delay 2 "${css_url}" | python3 -c '
import sys, re

target = sys.argv[1]
css = sys.stdin.read()
weight_names = {
    ("400", "normal"): "Regular",
    ("400", "italic"): "Italic",
    ("500", "normal"): "Medium",
    ("600", "normal"): "SemiBold",
    ("700", "normal"): "Bold",
}

for block in re.findall(r"@font-face\s*\{([^}]+)\}", css):
    fam_m = re.search(r"font-family:\s*\x27([^\x27]+)\x27", block)
    style_m = re.search(r"font-style:\s*(\w+)", block)
    weight_m = re.search(r"font-weight:\s*(\d+)", block)
    url_m = re.search(r"src:\s*url\(([^)]+)\)", block)
    if not (fam_m and style_m and weight_m and url_m):
        continue
    suffix = weight_names.get((weight_m.group(1), style_m.group(1)))
    if not suffix:
        continue
    if f"{fam_m.group(1)}-{suffix}.ttf" == target:
        print(url_m.group(1))
        sys.exit(0)
' "${target_font}"
}

echo "Fetching Vietnamese static TTF fonts into ${FONTS_DIR}..."

for font_name in "${REQUIRED_FONTS[@]}"; do
  target_path="${FONTS_DIR}/${font_name}"
  if [[ -s "${target_path}" ]] && verify_ttf "${target_path}" >/dev/null 2>&1; then
    echo "  [cached] ${font_name}"
    continue
  fi

  pinned_url="$(pinned_url_for_font "${font_name}")"
  if [[ -n "${pinned_url}" ]] && download_file "${pinned_url}" "${target_path}" 2>/dev/null; then
    echo "  [ok] ${font_name}"
    continue
  fi

  fallback_url="$(resolve_css2_url_for_font "${font_name}" || true)"
  if [[ -n "${fallback_url}" ]] && download_file "${fallback_url}" "${target_path}"; then
    echo "  [ok:css2] ${font_name}"
    continue
  fi

  echo "ERROR: Failed to download ${font_name}" >&2
  exit 1
done

# Fail fast if any UIAppFonts entry is missing or invalid
for font_name in "${REQUIRED_FONTS[@]}"; do
  verify_ttf "${FONTS_DIR}/${font_name}"
done

echo "All ${#REQUIRED_FONTS[@]} UIAppFonts verified in ${FONTS_DIR}."
