/// <reference lib="webworker" />

import { searchNovelContent } from "@/lib/db/database";
import { initMacthanhWasm } from "@/lib/wasm/macthanhWasm";
import type { NovelSearchMatch } from "@/types/novel";

export type SearchWorkerRequest =
  | {
      type: "search";
      id: number;
      novelId: string;
      query: string;
      limit: number;
    }
  | {
      type: "cancel";
      id: number;
    };

export interface SearchWorkerResponse {
  id: number;
  ok: boolean;
  cancelled?: boolean;
  matches?: NovelSearchMatch[];
  error?: string;
}

const ctx = self as DedicatedWorkerGlobalScope;
let latestSearchId = 0;

ctx.onmessage = async (event: MessageEvent<SearchWorkerRequest>) => {
  const msg = event.data;
  if (!msg) return;

  if (msg.type === "cancel") {
    if (msg.id >= latestSearchId) {
      latestSearchId = msg.id + 1;
    }
    return;
  }

  const { id, novelId, query, limit } = msg;
  latestSearchId = id;

  try {
    await initMacthanhWasm();
    if (latestSearchId !== id) {
      ctx.postMessage({
        id,
        ok: true,
        cancelled: true,
        matches: [],
      } satisfies SearchWorkerResponse);
      return;
    }

    const matches = await searchNovelContent(novelId, query, {
      limit,
      shouldCancel: () => latestSearchId !== id,
    });

    if (latestSearchId !== id) {
      ctx.postMessage({
        id,
        ok: true,
        cancelled: true,
        matches: [],
      } satisfies SearchWorkerResponse);
      return;
    }

    ctx.postMessage({
      id,
      ok: true,
      matches,
    } satisfies SearchWorkerResponse);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Lỗi tìm kiếm nội dung truyện.";
    ctx.postMessage({
      id,
      ok: false,
      error: message,
    } satisfies SearchWorkerResponse);
  }
};
