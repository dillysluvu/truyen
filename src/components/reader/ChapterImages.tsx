"use client";

import React from "react";
import {
  parseChapterImageMarker,
  type ChapterOpening,
  type ParsedChapterImageMarker,
} from "@/lib/reading/chapterImages";
import type { Chapter } from "@/types/novel";

export type OpenImageHandler = (src: string, alt: string, isInk: boolean) => void;

export function splitChapterTitleForDisplay(rawTitle: string): {
  label: string;
  title: string;
} {
  const clean = rawTitle.replace(/\s+/g, " ").trim();
  const chapterMatch = clean.match(
    /^((?:(?:Quyển|Tập|Phần)\s*(?:thứ\s*)?\d+\s*[:.·–—-]\s*)?(?:Chương|Hồi|Tiết|Chapter)\s*(?:thứ\s*)?\d+)\s*[:.·–—-]\s*(.+)$/i
  );
  if (chapterMatch) {
    return { label: chapterMatch[1].trim(), title: chapterMatch[2].trim() };
  }
  const chapterOnly = clean.match(
    /^((?:(?:Quyển|Tập|Phần)\s*(?:thứ\s*)?\d+\s*[:.·–—-]\s*)?(?:Chương|Hồi|Tiết|Chapter)\s*(?:thứ\s*)?\d+)\s*$/i
  );
  if (chapterOnly) {
    return { label: chapterOnly[1].trim(), title: "" };
  }
  const volumeMatch = clean.match(
    /^((?:Quyển|Tập|Phần)\s*(?:thứ\s*)?\d+)\s*[:.·–—-]\s*(.+)$/i
  );
  if (volumeMatch) {
    return { label: volumeMatch[1].trim(), title: volumeMatch[2].trim() };
  }
  return { label: "", title: clean };
}

export function renderDropcapParagraph(text: string): React.ReactNode {
  const match = text.match(/^([“"«]?)(\p{L})([\s\S]*)$/u);
  if (!match) return text;
  return (
    <>
      {match[1] && (
        <span className="reader-dropcap-punct" aria-hidden="true">
          {match[1]}
        </span>
      )}
      <span className="reader-dropcap" aria-hidden="true">
        {match[2]}
      </span>
      {match[3]}
    </>
  );
}

export function ChapterOpeningImage({
  marker,
  images,
  onOpenImage,
  variant,
  eager = true,
  onImageLoad,
}: {
  marker: ParsedChapterImageMarker;
  images?: Record<string, string>;
  onOpenImage: OpenImageHandler;
  variant: "art" | "flourish";
  eager?: boolean;
  onImageLoad?: () => void;
}) {
  const src = images?.[marker.key];
  if (!src) return null;
  const alt = marker.alt ?? "";
  const img = (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      className="chapter-image__ink"
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      draggable={false}
      onLoad={onImageLoad}
      onClick={() => onOpenImage(src, alt, true)}
    />
  );
  if (variant === "flourish") {
    return <span className="reader-chapter-flourish">{img}</span>;
  }
  return <div className="reader-chapter-art">{img}</div>;
}

export function ChapterOpeningHeader({
  chapter,
  opening,
  images,
  onOpenImage,
  eager = true,
  onImageLoad,
}: {
  chapter: Chapter;
  opening: ChapterOpening;
  images?: Record<string, string>;
  onOpenImage: OpenImageHandler;
  eager?: boolean;
  onImageLoad?: () => void;
}) {
  const { label, title } = splitChapterTitleForDisplay(chapter.title);
  const { layout, art, flourish } = opening;
  const labelEl = label ? (
    <div className="reader-chapter-label">{label}</div>
  ) : null;
  const titleEl = title ? <h1 className="reader-chapter-title">{title}</h1> : null;
  const artEl = art ? (
    <ChapterOpeningImage
      key={`art-${art.key}`}
      marker={art}
      images={images}
      onOpenImage={onOpenImage}
      variant="art"
      eager={eager}
      onImageLoad={onImageLoad}
    />
  ) : null;
  const flourishEl = flourish ? (
    <ChapterOpeningImage
      key={`flourish-${flourish.key}`}
      marker={flourish}
      images={images}
      onOpenImage={onOpenImage}
      variant="flourish"
      eager={eager}
      onImageLoad={onImageLoad}
    />
  ) : null;

  return (
    <header className={`reader-chapter-head reader-chapter-head--${layout}`}>
      {layout === "middle" ? (
        <>
          {labelEl}
          {artEl}
          {titleEl}
          {flourishEl}
        </>
      ) : layout === "low" ? (
        <>
          {labelEl}
          {flourishEl}
          {titleEl}
          {artEl}
        </>
      ) : (
        <>
          {artEl}
          {labelEl}
          {titleEl}
          {flourishEl}
        </>
      )}
    </header>
  );
}

export function ChapterImageFigure({
  marker,
  images,
  onOpenImage,
  compact = false,
  eager = false,
  onImageLoad,
}: {
  marker: ParsedChapterImageMarker;
  images?: Record<string, string>;
  onOpenImage: OpenImageHandler;
  compact?: boolean;
  eager?: boolean;
  onImageLoad?: () => void;
}) {
  const src = images?.[marker.key];
  if (!src) return null;
  const alt = marker.alt ?? "";
  const isInk = marker.role !== "figure";
  return (
    <figure
      className={`chapter-image chapter-image--${marker.role}${compact ? " chapter-image--compact" : ""}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={alt}
        className={isInk ? "chapter-image__ink" : undefined}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        draggable={false}
        onLoad={onImageLoad}
        onClick={() => onOpenImage(src, alt, isInk)}
      />
      {alt && marker.role === "figure" && <figcaption>{alt}</figcaption>}
    </figure>
  );
}

export { parseChapterImageMarker };
