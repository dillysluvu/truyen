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
    label: "Mực đêm cổ đồng",
    from: "#181A20",
    via: "#2D241C",
    to: "#0F1115",
    accent: "#CFA25F",
  },
  {
    id: "jade-mist",
    label: "Ngọc bích tiên hiệp",
    from: "#0E201D",
    via: "#193A32",
    to: "#091412",
    accent: "#5EEAD4",
  },
  {
    id: "crimson-ink",
    label: "Chu sa kỳ ảo",
    from: "#221014",
    via: "#441A22",
    to: "#12080A",
    accent: "#F87171",
  },
  {
    id: "indigo-star",
    label: "Tinh hà huyền huyễn",
    from: "#12182C",
    via: "#222C50",
    to: "#0A0E1B",
    accent: "#818CF8",
  },
  {
    id: "slate-sword",
    label: "Hàn thiết kiếm hiệp",
    from: "#192231",
    via: "#2B384C",
    to: "#0D131F",
    accent: "#D4A359",
  },
  {
    id: "parchment-gold",
    label: "Cổ thư vàng son",
    from: "#35251B",
    via: "#593D26",
    to: "#1E140E",
    accent: "#E8C374",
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

  const baseY = lines.length === 1 ? 426 : lines.length === 2 ? 402 : 380;
  const titleMarkup = lines
    .map(
      (line, idx) =>
        `<text x="200" y="${baseY + idx * 36}" text-anchor="middle" fill="#F4F1EA" font-size="28" font-weight="700" font-family="Georgia, serif" letter-spacing="0.6">${escapeXml(line)}</text>`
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
    <radialGradient id="glow" cx="50%" cy="36%" r="48%">
      <stop offset="0%" stop-color="${palette.accent}" stop-opacity="0.26"/>
      <stop offset="100%" stop-color="${palette.accent}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="spine" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#000000" stop-opacity="0.38"/>
      <stop offset="28%" stop-color="#FFFFFF" stop-opacity="0.12"/>
      <stop offset="52%" stop-color="#000000" stop-opacity="0.18"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <rect width="400" height="560" fill="url(#bg)"/>
  <rect width="400" height="560" fill="url(#glow)"/>
  <rect x="0" y="0" width="32" height="560" fill="url(#spine)"/>
  <rect x="20" y="20" width="360" height="520" rx="12" fill="none" stroke="${palette.accent}" stroke-opacity="0.38" stroke-width="1.3"/>
  <rect x="28" y="28" width="344" height="504" rx="8" fill="none" stroke="${palette.accent}" stroke-opacity="0.18" stroke-width="0.9"/>
  <line x1="108" y1="62" x2="138" y2="62" stroke="${palette.accent}" stroke-opacity="0.45" stroke-width="1"/>
  <text x="200" y="66" text-anchor="middle" fill="${palette.accent}" fill-opacity="0.9" font-size="11" font-family="Georgia, serif" letter-spacing="4.5">MẶC THANH</text>
  <line x1="262" y1="62" x2="292" y2="62" stroke="${palette.accent}" stroke-opacity="0.45" stroke-width="1"/>
  <circle cx="200" cy="204" r="88" fill="none" stroke="${palette.accent}" stroke-opacity="0.38" stroke-width="1.5"/>
  <circle cx="200" cy="204" r="72" fill="none" stroke="${palette.accent}" stroke-opacity="0.18" stroke-dasharray="4 6" stroke-width="1"/>
  <circle cx="200" cy="156" r="4" fill="${palette.accent}" fill-opacity="0.92"/>
  <path d="M174 178 A36 36 0 0 1 226 178" fill="none" stroke="${palette.accent}" stroke-opacity="0.52" stroke-width="2.2" stroke-linecap="round"/>
  <path d="M182 187 A25 25 0 0 1 218 187" fill="none" stroke="${palette.accent}" stroke-opacity="0.78" stroke-width="2.4" stroke-linecap="round"/>
  <path d="M190 196 A14 14 0 0 1 210 196" fill="none" stroke="${palette.accent}" stroke-width="2.6" stroke-linecap="round"/>
  <path d="M200 212 C188 204 170 203 156 207 L156 235 C170 231 188 232 200 240 C212 232 230 231 244 235 L244 207 C230 203 212 204 200 212 Z" fill="${palette.accent}" fill-opacity="0.15" stroke="${palette.accent}" stroke-width="2.2" stroke-linejoin="round"/>
  <path d="M200 212 L200 240" fill="none" stroke="${palette.accent}" stroke-width="1.8" stroke-linecap="round"/>
  <path d="M150 241 C167 238 185 240 200 246 C215 240 233 238 250 241" fill="none" stroke="${palette.accent}" stroke-opacity="0.68" stroke-width="1.8" stroke-linecap="round"/>
  <line x1="156" y1="344" x2="244" y2="344" stroke="${palette.accent}" stroke-opacity="0.35" stroke-width="1"/>
  ${titleMarkup}
  <line x1="176" y1="478" x2="224" y2="478" stroke="${palette.accent}" stroke-opacity="0.4" stroke-width="1"/>
  <text x="200" y="504" text-anchor="middle" fill="${palette.accent}" fill-opacity="0.92" font-size="15" font-family="Georgia, serif" letter-spacing="1">${safeAuthor}</text>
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
        ctx.fillStyle = "#121418";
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
