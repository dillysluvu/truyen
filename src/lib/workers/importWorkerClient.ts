import { parseImportedFile } from "@/lib/db/importer";
import type { BackupPayload, ParsedImportResult } from "@/types/novel";
import type {
  ImportWorkerRequest,
  ImportWorkerResponse,
} from "./importWorker";

const DEFAULT_WORKER_TIMEOUT_MS = 120_000;

/**
 * Parses `.epub`, `.txt`, or backup `.json` files off the main thread using a
 * dedicated Web Worker (with Rust/WASM acceleration for `.txt`).
 * Falls back cleanly to main-thread `parseImportedFile` when Workers are
 * unavailable (e.g. SSR, Vitest/jsdom, or restricted environments).
 */
export async function parseImportedFileInWorker(
  file: File,
  options?: { timeoutMs?: number }
): Promise<ParsedImportResult | BackupPayload> {
  if (typeof window === "undefined" || typeof Worker === "undefined") {
    return parseImportedFile(file);
  }

  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    return parseImportedFile(file);
  }

  const timeoutMs = options?.timeoutMs ?? DEFAULT_WORKER_TIMEOUT_MS;

  return new Promise<ParsedImportResult | BackupPayload>((resolve, reject) => {
    let worker: Worker | null = null;
    let settled = false;
    let timer: number | null = null;

    const cleanup = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      if (worker) {
        worker.terminate();
        worker = null;
      }
    };

    const fallbackToMainThread = () => {
      if (settled) return;
      settled = true;
      cleanup();
      parseImportedFile(file).then(resolve, reject);
    };

    try {
      worker = new Worker(new URL("./importWorker.ts", import.meta.url), {
        type: "module",
      });
    } catch {
      fallbackToMainThread();
      return;
    }

    const requestId = Date.now();

    timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("Hết thời gian phân tích tệp truyện."));
    }, timeoutMs);

    worker.onmessage = (event: MessageEvent<ImportWorkerResponse>) => {
      if (settled) return;
      const data = event.data;
      if (!data || data.id !== requestId) return;
      settled = true;
      cleanup();
      if (data.ok && data.result) {
        resolve(data.result);
      } else {
        reject(new Error(data.error || "Không thể phân tích tệp truyện."));
      }
    };

    worker.onerror = () => {
      fallbackToMainThread();
    };

    try {
      const payload: ImportWorkerRequest = {
        id: requestId,
        name: file.name,
        type: file.type,
        buffer,
      };
      worker.postMessage(payload, [buffer]);
    } catch {
      fallbackToMainThread();
    }
  });
}
