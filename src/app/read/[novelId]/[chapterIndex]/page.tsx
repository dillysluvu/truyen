"use client";

import { useEffect, useState, ViewTransition } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Loader2 } from "lucide-react";
import {
  ensureSeeded,
  getBookmarks,
  getChapter,
  getChapterSummariesByNovel,
  getNovelById,
  getProgress,
  getSettings,
} from "@/lib/db/database";
import { ReaderShell } from "@/components/reader/ReaderShell";
import type {
  Bookmark,
  Chapter,
  ChapterSummary,
  Novel,
  ReaderSettings,
  ReadingProgress,
} from "@/types/novel";

interface LoadedReaderData {
  novel: Novel;
  chapter: Chapter;
  previousChapter?: Chapter;
  chapters: ChapterSummary[];
  progress?: ReadingProgress;
  bookmarks: Bookmark[];
  settings: ReaderSettings;
}

export default function ReadChapterPage() {
  const params = useParams<{ novelId: string; chapterIndex: string }>();
  const novelId = params?.novelId ?? "";
  const parsedIndex = Number(params?.chapterIndex ?? "1");
  const chapterIndex = Number.isFinite(parsedIndex) && parsedIndex >= 1 ? Math.floor(parsedIndex) : 1;

  const [data, setData] = useState<LoadedReaderData | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loadedKey, setLoadedKey] = useState<string>("");

  const currentKey = `${novelId}::${chapterIndex}`;
  const loading = Boolean(novelId) && loadedKey !== currentKey;

  useEffect(() => {
    if (!novelId) return;
    let active = true;

    (async () => {
      try {
        await ensureSeeded();
        const [novel, chapters, chapter, previousChapter, progress, bookmarks, settings] =
          await Promise.all([
            getNovelById(novelId),
            getChapterSummariesByNovel(novelId),
            getChapter(novelId, chapterIndex),
            chapterIndex > 1 ? getChapter(novelId, chapterIndex - 1) : Promise.resolve(undefined),
            getProgress(novelId),
            getBookmarks(novelId),
            getSettings(),
          ]);

        if (!active) return;

        if (!novel || !chapter) {
          setNotFound(true);
          setData(null);
        } else {
          setNotFound(false);
          setData({
            novel,
            chapter,
            previousChapter,
            chapters,
            progress,
            bookmarks,
            settings,
          });
        }
      } catch {
        if (active) {
          setNotFound(true);
          setData(null);
        }
      } finally {
        if (active) setLoadedKey(currentKey);
      }
    })();

    return () => {
      active = false;
    };
  }, [novelId, chapterIndex, currentKey]);

  if (loading) {
    return (
      <div
        className="min-h-dvh-safe flex flex-col items-center justify-center gap-3 px-4"
        style={{
          backgroundColor: "var(--reader-bg)",
          color: "var(--reader-text)",
        }}
      >
        <Loader2
          className="h-7 w-7 animate-spin"
          style={{ color: "var(--reader-accent)" }}
        />
        <p className="text-sm opacity-75">Đang tải nội dung chương...</p>
      </div>
    );
  }

  if (notFound || !data) {
    return (
      <div
        className="min-h-dvh-safe flex flex-col items-center justify-center gap-4 px-6 text-center"
        style={{
          backgroundColor: "var(--reader-bg)",
          color: "var(--reader-text)",
        }}
      >
        <h1 className="text-xl font-bold">Không tìm thấy chương truyện</h1>
        <p className="max-w-sm text-sm opacity-75">
          Truyện hoặc chương bạn đang tìm không tồn tại trong thư viện thiết bị.
        </p>
        <Link
          href="/"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-white"
          style={{ backgroundColor: "var(--reader-accent)" }}
        >
          <ArrowLeft className="h-4 w-4" />
          Về thư viện
        </Link>
      </div>
    );
  }

  return (
    <ViewTransition
      enter={{
        "nav-forward": "nav-forward",
        "nav-back": "nav-back",
        default: "none",
      }}
      exit={{
        "nav-forward": "nav-forward",
        "nav-back": "nav-back",
        default: "none",
      }}
      default="none"
    >
      <ReaderShell
        key={`${data.novel.id}-${data.chapter.index}`}
        novel={data.novel}
        chapter={data.chapter}
        previousChapter={data.previousChapter}
        chapters={data.chapters}
        initialProgress={data.progress}
        initialBookmarks={data.bookmarks}
        initialSettings={data.settings}
      />
    </ViewTransition>
  );
}
