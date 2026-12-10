import React from "react";

export interface BrandMarkProps {
  size?: number;
  className?: string;
}

/**
 * Mặc Thanh — "Ấn Triện Sách & Sóng Âm"
 * Bespoke editorial seal emblem combining an ink stamp frame, an open hardcover
 * book silhouette, three balanced acoustic soundwave arcs, and an ink-dot crest.
 */
export function BrandMark({ size = 36, className = "" }: BrandMarkProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 48 48"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`.trim()}
    >
      {/* Ink seal container */}
      <rect
        x="1"
        y="1"
        width="46"
        height="46"
        rx="10"
        fill="var(--reader-surface-elevated, #1A1D24)"
        stroke="var(--reader-accent, #CFA25F)"
        strokeOpacity="0.46"
        strokeWidth="1.25"
      />
      {/* Double inner hairline seal frame */}
      <rect
        x="4.5"
        y="4.5"
        width="39"
        height="39"
        rx="7.2"
        stroke="var(--reader-accent, #CFA25F)"
        strokeOpacity="0.22"
        strokeWidth="0.9"
      />

      {/* Refined ink-dot crest */}
      <circle
        cx="24"
        cy="10.2"
        r="1.65"
        fill="var(--reader-accent, #CFA25F)"
      />

      {/* Three balanced acoustic soundwave arcs rising from the book spine */}
      <path
        d="M 14.45 17.95 A 13.5 13.5 0 0 1 33.55 17.95"
        stroke="var(--reader-accent, #CFA25F)"
        strokeOpacity="0.58"
        strokeWidth="1.95"
        strokeLinecap="round"
      />
      <path
        d="M 17.3 20.8 A 9.5 9.5 0 0 1 30.7 20.8"
        stroke="var(--reader-accent, #CFA25F)"
        strokeOpacity="0.82"
        strokeWidth="2.05"
        strokeLinecap="round"
      />
      <path
        d="M 20.1 23.6 A 5.5 5.5 0 0 1 27.9 23.6"
        stroke="var(--reader-accent, #CFA25F)"
        strokeWidth="2.15"
        strokeLinecap="round"
      />

      {/* Open hardcover book silhouette */}
      <path
        d="M 24 29.2 C 20.5 26.8 15.2 26.4 11.2 27.4 L 11.2 35.4 C 15.2 34.4 20.5 34.8 24 36.8 C 27.5 34.8 32.8 34.4 36.8 35.4 L 36.8 27.4 C 32.8 26.4 27.5 26.8 24 29.2 Z"
        fill="var(--reader-accent, #CFA25F)"
        fillOpacity="0.16"
        stroke="var(--reader-accent, #CFA25F)"
        strokeWidth="1.85"
        strokeLinejoin="round"
      />
      {/* Center spine crease */}
      <path
        d="M 24 29.2 L 24 36.8"
        stroke="var(--reader-accent, #CFA25F)"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      {/* Hardcover base cradle */}
      <path
        d="M 9.6 38.2 C 14.4 37.3 19.6 37.8 24 39.6 C 28.4 37.8 33.6 37.3 38.4 38.2"
        stroke="var(--reader-accent, #CFA25F)"
        strokeOpacity="0.72"
        strokeWidth="1.55"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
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
