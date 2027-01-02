import { searchNovelContent } from "@/lib/db/database";
import type { NovelSearchMatch } from "@/types/novel";
import type { SearchWorkerRequest, SearchWorkerResponse } from "./searchWorker";

interface PendingSearch {
  resolve: (matches: NovelSearchMatch[]) => void;
  reject: (err: Error) => void;
  cleanup: () => void;
}

let sharedWorker: Worker | null = null;
let workerFailed = false;
let nextRequestId = 1;
const pending = new Map<number, PendingSearch>();

function getSearchWorker(): Worker | null {
  if (workerFailed) return null;
  if (typeof window === "undefined" || typeof Worker === "undefined") {
    return null;
  }
  if (sharedWorker) return sharedWorker;

  try {
    const worker = new Worker(new URL("./searchWorker.ts", import.meta.url), {
      type: "module",
    });

    worker.onmessage = (event: MessageEvent<SearchWorkerResponse>) => {
      const data = event.data;
      if (!data) return;
      const entry = pending.get(data.id);
      if (!entry) return;
      pending.delete(data.id);
      entry.cleanup();
      if (data.ok) {
        entry.resolve(data.matches ?? []);
      } else {
        entry.reject(new Error(data.error || "Không thể tìm kiếm nội dung."));
      }
    };

    worker.onerror = () => {
      workerFailed = true;
      sharedWorker = null;
      worker.terminate();
      for (const [id, entry] of pending) {
        pending.delete(id);
        entry.cleanup();
        entry.reject(new Error("Search worker unavailable"));
      }
    };

    sharedWorker = worker;
    return worker;
  } catch {
    workerFailed = true;
    return null;
  }
}

/**
 * Runs full-text in-novel search inside a singleton Web Worker (with Rust/WASM
 * acceleration) to keep the UI thread completely free at 144Hz.
 * Falls back cleanly to main-thread `searchNovelContent` when Workers are
 * unavailable (SSR, Vitest, or restricted browsers).
 */
export async function searchNovelContentInWorker(
  novelId: string,
  query: string,
  options?: { limit?: number; signal?: AbortSignal }
): Promise<NovelSearchMatch[]> {
  const limit = options?.limit ?? 40;
  const signal = options?.signal;
  if (signal?.aborted) return [];

  const worker = getSearchWorker();
  if (!worker) {
    return searchNovelContent(novelId, query, {
      limit,
      shouldCancel: () => Boolean(signal?.aborted),
    });
  }

  const id = nextRequestId++;

  try {
    return await new Promise<NovelSearchMatch[]>((resolve, reject) => {
      const onAbort = () => {
        if (!pending.has(id)) return;
        pending.delete(id);
        cleanup();
        try {
          worker.postMessage({ type: "cancel", id } satisfies SearchWorkerRequest);
        } catch {
          // ignore
        }
        resolve([]);
      };

      const cleanup = () => {
        signal?.removeEventListener("abort", onAbort);
      };

      signal?.addEventListener("abort", onAbort, { once: true });
      pending.set(id, { resolve, reject, cleanup });

      const payload: SearchWorkerRequest = {
        type: "search",
        id,
        novelId,
        query,
        limit,
      };
      worker.postMessage(payload);
    });
  } catch {
    if (signal?.aborted) return [];
    return searchNovelContent(novelId, query, {
      limit,
      shouldCancel: () => Boolean(signal?.aborted),
    });
  }
}
