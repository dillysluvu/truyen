import React from "react";

export interface BrandMarkProps {
  size?: number;
  className?: string;
}

/**
 * Mặc Thanh — Ý Cảnh Sơn Thủy Mặc 「道」 (MaShanZheng) + triện son 「墨」
 * Pure path-outlined SVG emblem served from /favicon.svg so Web & iOS match 1:1.
 */
export function BrandMark({ size = 36, className = "" }: BrandMarkProps) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/favicon.svg"
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={`shrink-0 rounded-[20%] select-none ${className}`.trim()}
      style={{ width: size, height: size }}
    />
  );
}

export interface BrandLogoProps {
  compact?: boolean;
  subtitle?: string;
  className?: string;
}

export function BrandLogo({
  compact = false,
  subtitle = "Thư các đọc & nghe",
  className = "",
}: BrandLogoProps) {
  return (
    <span
      className={`inline-flex items-center gap-2.5 select-none ${className}`.trim()}
    >
      <BrandMark size={compact ? 32 : 38} />
      <span className="flex flex-col leading-none">
        <span
          className={`font-reader-literata font-bold leading-[1.25] tracking-tight ${
            compact ? "text-[17px]" : "text-[20px]"
          }`}
          style={{ color: "var(--reader-text)" }}
        >
          Mặc Thanh
        </span>
        {!compact && subtitle ? (
          <span
            className="mt-1 text-[11px] font-medium leading-tight tracking-wide"
            style={{ color: "var(--reader-muted)" }}
          >
            {subtitle}
          </span>
        ) : null}
      </span>
    </span>
  );
}
