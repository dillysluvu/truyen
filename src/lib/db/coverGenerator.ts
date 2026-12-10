export interface CoverPalette {
  id: string;
  label: string;
  from: string;
  via: string;
  to: string;
  accent: string;
}

export const COVER_PALETTES: CoverPalette[] = [
  {
    id: "amber-obsidian",
    label: "Hổ phách trầm",
    from: "#1E1B18",
    via: "#3B281B",
    to: "#12100E",
    accent: "#D99B52",
  },
  {
    id: "jade-mist",
    label: "Ngọc bích tiên hiệp",
    from: "#102420",
    via: "#1B3F36",
    to: "#0A1714",
    accent: "#5EEAD4",
  },
  {
    id: "crimson-ink",
    label: "Chu sa kỳ ảo",
    from: "#241115",
    via: "#471C24",
    to: "#14090B",
    accent: "#F87171",
  },
  {
    id: "indigo-star",
    label: "Tinh hà huyền huyễn",
    from: "#13192F",
    via: "#253057",
    to: "#0B0F1E",
    accent: "#818CF8",
  },
  {
    id: "slate-sword",
    label: "Hàn thiết kiếm hiệp",
    from: "#1E293B",
    via: "#334155",
    to: "#0F172A",
    accent: "#F59E0B",
  },
  {
    id: "parchment-gold",
    label: "Cổ thư vàng son",
    from: "#3D2B1F",
    via: "#63442A",
    to: "#241811",
    accent: "#FCD34D",
  },
];

function escapeXml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function wrapTitleLines(title: string, maxCharsPerLine = 16): string[] {
  const words = title.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return ["Truyện mới"];
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (!current) {
      current = word;
    } else if ((current + " " + word).length <= maxCharsPerLine) {
      current += " " + word;
    } else {
      lines.push(current);
      current = word;
      if (lines.length >= 2) break;
    }
  }
  if (current && lines.length < 3) {
    lines.push(current);
  }
  return lines.map((line) =>
    line.length > maxCharsPerLine + 2 ? `${line.slice(0, maxCharsPerLine)}…` : line
  );
}

export function buildGeneratedCoverSvg(
  title: string,
  author: string,
  paletteId?: string
): { coverUrl: string; coverAccent: string } {
  const palette =
    COVER_PALETTES.find((p) => p.id === paletteId) ?? COVER_PALETTES[0];
  const lines = wrapTitleLines(title || "Truyện mới");
  const safeAuthor = escapeXml((author || "Chưa rõ").slice(0, 28));

  const baseY = lines.length === 1 ? 430 : lines.length === 2 ? 404 : 382;
  const titleMarkup = lines
    .map(
      (line, idx) =>
        `<text x="200" y="${baseY + idx * 36}" text-anchor="middle" fill="#F8FAFC" font-size="28" font-weight="700" font-family="serif">${escapeXml(line)}</text>`
    )
    .join("");

  const svg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 560" width="400" height="560">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${palette.from}"/>
      <stop offset="55%" stop-color="${palette.via}"/>
      <stop offset="100%" stop-color="${palette.to}"/>
    </linearGradient>
    <radialGradient id="glow" cx="50%" cy="35%" r="48%">
      <stop offset="0%" stop-color="${palette.accent}" stop-opacity="0.28"/>
      <stop offset="100%" stop-color="${palette.accent}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="400" height="560" fill="url(#bg)"/>
  <rect width="400" height="560" fill="url(#glow)"/>
  <circle cx="200" cy="195" r="88" fill="none" stroke="${palette.accent}" stroke-opacity="0.45" stroke-width="2"/>
  <circle cx="200" cy="195" r="64" fill="none" stroke="${palette.accent}" stroke-opacity="0.22" stroke-width="1.2"/>
  <path d="M168 205 Q200 165 232 205 M176 220 Q200 188 224 220" fill="none" stroke="${palette.accent}" stroke-width="2.5" stroke-linecap="round"/>
  <rect x="24" y="24" width="352" height="512" rx="14" fill="none" stroke="${palette.accent}" stroke-opacity="0.32" stroke-width="1.5"/>
  <text x="200" y="72" text-anchor="middle" fill="${palette.accent}" fill-opacity="0.88" font-size="12" font-family="serif" letter-spacing="4">TRUYỆN ÂM</text>
  ${titleMarkup}
  <text x="200" y="502" text-anchor="middle" fill="${palette.accent}" font-size="16" font-family="serif">${safeAuthor}</text>
</svg>`;

  return {
    coverUrl: `data:image/svg+xml;utf8,${encodeURIComponent(
      svg.replace(/\s+/g, " ").trim()
    )}`,
    coverAccent: palette.accent,
  };
}

/**
 * Resize an uploaded image file to a lightweight 400x560 JPEG DataURL
 * so IndexedDB stays fast and compact on iPhone & Desktop.
 */
export async function processUploadedCoverImage(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Không thể đọc file ảnh bìa."));
    reader.readAsDataURL(file);
  });

  if (typeof window === "undefined" || typeof document === "undefined") {
    return dataUrl;
  }

  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const targetW = 400;
        const targetH = 560;
        const canvas = document.createElement("canvas");
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        // Center-crop cover fit
        const scale = Math.max(targetW / img.width, targetH / img.height);
        const drawW = img.width * scale;
        const drawH = img.height * scale;
        const offsetX = (targetW - drawW) / 2;
        const offsetY = (targetH - drawH) / 2;
        ctx.fillStyle = "#16171A";
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
        resolve(canvas.toDataURL("image/jpeg", 0.84));
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}
