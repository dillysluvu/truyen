"use client";

import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { ensureSeeded, getProgress } from "@/lib/db/database";

export default function ReadNovelRedirectPage() {
  const params = useParams<{ novelId: string }>();
  const router = useRouter();
  const novelId = params?.novelId;

  useEffect(() => {
    if (!novelId) return;
    let active = true;

    (async () => {
      try {
        await ensureSeeded();
        const progress = await getProgress(novelId);
        if (!active) return;
        const targetChapter = progress?.chapterIndex && progress.chapterIndex >= 1
          ? progress.chapterIndex
          : 1;
        router.replace(`/read/${novelId}/${targetChapter}`);
      } catch {
        if (active) {
          router.replace(`/read/${novelId}/1`);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [novelId, router]);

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
      <p className="text-sm opacity-75">Đang mở chương đọc gần nhất...</p>
    </div>
  );
}
