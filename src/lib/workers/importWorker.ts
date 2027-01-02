/// <reference lib="webworker" />

import { parseImportedFile } from "@/lib/db/importer";
import { initMacthanhWasm, parseTxtFast } from "@/lib/wasm/macthanhWasm";
import type { BackupPayload, ParsedImportResult } from "@/types/novel";

export interface ImportWorkerRequest {
  id: number;
  name: string;
  type: string;
  buffer: ArrayBuffer;
}

export interface ImportWorkerResponse {
  id: number;
  ok: boolean;
  result?: ParsedImportResult | BackupPayload;
  error?: string;
}

const ctx = self as DedicatedWorkerGlobalScope;

ctx.onmessage = async (event: MessageEvent<ImportWorkerRequest>) => {
  const { id, name, type, buffer } = event.data;
  try {
    // Initialize Rust/WASM for all file types (.epub, .txt, .json)
    const wasmReady = await initMacthanhWasm();
    const lowerName = name.toLowerCase();
    if (lowerName.endsWith(".txt") && wasmReady) {
      const text = new TextDecoder("utf-8").decode(buffer);
      const fast = parseTxtFast(text, name);
      if (fast) {
        ctx.postMessage({ id, ok: true, result: fast } satisfies ImportWorkerResponse);
        return;
      }
    }

    const file = new File([buffer], name, { type: type || "application/octet-stream" });
    const result = await parseImportedFile(file);
    ctx.postMessage({ id, ok: true, result } satisfies ImportWorkerResponse);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Không thể xử lý tệp truyện.";
    ctx.postMessage({ id, ok: false, error: message } satisfies ImportWorkerResponse);
  }
};
