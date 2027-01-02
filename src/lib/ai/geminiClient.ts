import { createHash } from "node:crypto";
import { GoogleGenAI } from "@google/genai";
import type {
  AIRequestPayload,
  AIResponsePayload,
  CharacterLoreCategory,
  CharacterLoreEntry,
} from "@/types/novel";

type InteractionThinkingLevel = "low" | "medium" | "high";

interface ModelCandidate {
  model: string;
  defaultThinking: InteractionThinkingLevel;
  heavyThinking: InteractionThinkingLevel;
  timeoutMs: number;
  maxAttempts: number;
}

const MODEL_CANDIDATES: ModelCandidate[] = [
  {
    model: "gemini-4-neon",
    defaultThinking: "medium",
    heavyThinking: "high",
    timeoutMs: 22_000,
    maxAttempts: 1,
  },
  {
    model: "gemini-4-argon",
    defaultThinking: "medium",
    heavyThinking: "medium",
    timeoutMs: 18_000,
    maxAttempts: 1,
  },
  {
    model: "gemini-4-hydrogen",
    defaultThinking: "medium",
    heavyThinking: "medium",
    timeoutMs: 16_000,
    maxAttempts: 2,
  },
  {
    model: "gemini-3.5-flash-lite",
    defaultThinking: "low",
    heavyThinking: "low",
    timeoutMs: 12_000,
    maxAttempts: 2,
  },
];

// Keep the whole fallback chain inside the 60s route limit.
const REQUEST_BUDGET_MS = 56_000;
const RETRY_DELAY_MS = 350;
const MODEL_COOLDOWN_MS = 5 * 60 * 1000;

const modelCooldownUntil = new Map<string, number>();

export function clearGeminiModelCooldowns(): void {
  modelCooldownUntil.clear();
}

function hashApiKey(apiKey: string): string {
  return createHash("sha256").update(apiKey).digest("hex").slice(0, 12);
}

function getErrorStatus(err: unknown): number | undefined {
  if (!err || typeof err !== "object") return undefined;
  const candidate = err as {
    status?: unknown;
    statusCode?: unknown;
    code?: unknown;
  };
  if (typeof candidate.status === "number") return candidate.status;
  if (typeof candidate.statusCode === "number") return candidate.statusCode;
  if (typeof candidate.code === "number") return candidate.code;
  return undefined;
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  return "";
}

function isInvalidApiKeyError(status: number | undefined, message: string): boolean {
  if (status === 401) return true;
  if (
    (status === 400 || status === 403) &&
    /api[_ -]?key|unauthenticated|invalid key/i.test(message)
  ) {
    return true;
  }
  return false;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildPrompt(payload: AIRequestPayload): string {
  const novelContext = payload.novelTitle ? `Bộ truyện: "${payload.novelTitle}". ` : "";
  const chapterContext = payload.chapterTitle ? `Chương: "${payload.chapterTitle}". ` : "";

  switch (payload.action) {
    case "generate-metadata":
      return [
        "Bạn là biên tập viên văn học mạng tiếng Việt giàu kinh nghiệm.",
        "Hãy đọc đoạn trích dưới đây và trả về DUY NHẤT một JSON hợp lệ (không bọc markdown ```json) theo cấu trúc:",
        '{"title": "Tên truyện gợi ý", "author": "Tác giả (nếu đoán được hoặc Chưa rõ)", "genres": ["Thể loại 1", "Thể loại 2"], "description": "Đoạn giới thiệu hấp dẫn 2-3 câu bằng tiếng Việt"}',
        novelContext,
        "Đoạn trích:",
        payload.content.slice(0, 6000),
      ].join("\n\n");

    case "summarize-chapter":
      return [
        "Bạn là trợ lý đọc truyện tiếng Việt.",
        `${novelContext}${chapterContext}`,
        "Hãy tóm tắt nội dung chương này thành 3 đến 5 gạch đầu dòng `- ` súc tích, giữ đúng tên nhân vật và tình tiết quan trọng, văn phong tự nhiên. Có thể dùng `**in đậm**` cho tên nhân vật hoặc sự kiện chính; không dùng thẻ HTML hay ký tự trang trí thừa:",
        payload.content.slice(0, 12000),
      ].join("\n\n");

    case "explain-term":
      return [
        "Bạn là chuyên gia giải thích thuật ngữ tiên hiệp, huyền huyễn, kiếm hiệp và kỳ ảo Trung-Việt.",
        `${novelContext}${chapterContext}`,
        `Hãy giải thích ngắn gọn, dễ hiểu (3-5 câu tiếng Việt hoặc 2-4 gạch đầu dòng \`- \` rõ ý) về thuật ngữ / cảnh giới / nhân vật / điển tích sau trong ngữ cảnh đoạn truyện bên dưới: "${payload.term ?? ""}". Chỉ dùng Markdown chuẩn sạch sẽ (không dùng thẻ HTML).`,
        "Ngữ cảnh trích đoạn:",
        payload.content.slice(0, 6000),
      ].join("\n\n");

    case "smooth-convert":
      return [
        "Bạn là biên tập viên văn học dịch tiếng Việt.",
        `${novelContext}${chapterContext}`,
        "Hãy biên tập lại đoạn văn convert thô bên dưới thành tiếng Việt văn học mượt mà, tự nhiên, giàu nhịp điệu, giữ nguyên 100% cốt truyện, tên nhân vật và thuật ngữ Hán-Việt. Không thêm bình luận ngoài lề, chỉ trả về văn bản đã biên tập:",
        payload.content.slice(0, 10000),
      ].join("\n\n");

    case "extract-lore": {
      const maxChapter = Math.max(1, Math.floor(payload.maxChapterIndex ?? 1));
      return [
        "Bạn là chuyên gia phân tích hồ sơ nhân vật, cảnh giới tu luyện và thế lực trong tiểu thuyết tiên hiệp, huyền huyễn, kiếm hiệp và kỳ ảo.",
        `${novelContext}${chapterContext}`,
        `CHỈ dựa vào các đoạn trích dưới đây (tính đến tối đa Chương ${maxChapter}; tuyệt đối không suy diễn hoặc tiết lộ nội dung chương sau).`,
        "Trả về DUY NHẤT một mảng JSON hợp lệ (không bọc markdown ```json), mỗi phần tử có cấu trúc:",
        `[{"name": "Tên thực thể", "aliases": ["Biệt danh"], "category": "character|realm|faction", "role": "Vai trò ngắn gọn", "realmOrTitle": "Cảnh giới/danh hiệu hiện tại", "summary": "Mô tả 1-2 câu chỉ dựa trên các chương đã đọc", "firstSeenChapterIndex": ${maxChapter}}]`,
        payload.content.slice(0, 24000),
      ].join("\n\n");
    }
  }
}

function normalizeLoreCategory(raw: unknown, role: string): CharacterLoreCategory {
  if (raw === "character" || raw === "realm" || raw === "faction") {
    return raw;
  }
  const folded = role
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase();
  if (/canh gioi|tu vi|cap bac|realm/.test(folded)) return "realm";
  if (/the luc|tong mon|gia toc|bang phai|mon phai|faction/.test(folded)) {
    return "faction";
  }
  return "character";
}

function parseJsonLore(
  rawText: string,
  maxChapterIndex: number
): Array<Omit<CharacterLoreEntry, "id" | "novelId" | "updatedAt">> | undefined {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();

  const arrayMatch = cleaned.match(/\[[\s\S]*\]/);
  const jsonText = arrayMatch ? arrayMatch[0] : cleaned;
  const safeMax = Math.max(1, Math.floor(maxChapterIndex));

  try {
    const parsed = JSON.parse(jsonText) as unknown;
    if (!Array.isArray(parsed)) return undefined;

    const results: Array<Omit<CharacterLoreEntry, "id" | "novelId" | "updatedAt">> = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const name = typeof rec.name === "string" ? rec.name.trim() : "";
      if (!name) continue;
      const role = typeof rec.role === "string" ? rec.role.trim() : "Nhân vật";
      const summary = typeof rec.summary === "string" ? rec.summary.trim() : "";
      const rawIdx = Number(rec.firstSeenChapterIndex);
      const firstSeenChapterIndex =
        Number.isFinite(rawIdx) && rawIdx >= 1 ? Math.min(safeMax, Math.floor(rawIdx)) : safeMax;

      results.push({
        name,
        aliases: Array.isArray(rec.aliases)
          ? rec.aliases
              .filter((a): a is string => typeof a === "string" && a.trim().length > 0)
              .map((a) => a.trim())
              .slice(0, 6)
          : [],
        category: normalizeLoreCategory(rec.category, role),
        role: role || "Nhân vật",
        realmOrTitle:
          typeof rec.realmOrTitle === "string" && rec.realmOrTitle.trim()
            ? rec.realmOrTitle.trim()
            : undefined,
        summary,
        firstSeenChapterIndex,
      });
    }
    return results;
  } catch {
    return undefined;
  }
}

function parseJsonMetadata(rawText: string): AIResponsePayload["metadata"] | undefined {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();

  try {
    const parsed = JSON.parse(cleaned) as {
      title?: unknown;
      author?: unknown;
      genres?: unknown;
      description?: unknown;
    };
    return {
      title: typeof parsed.title === "string" ? parsed.title : "Truyện mới",
      author: typeof parsed.author === "string" ? parsed.author : "Chưa rõ",
      genres: Array.isArray(parsed.genres)
        ? parsed.genres.filter((g): g is string => typeof g === "string").slice(0, 4)
        : ["Tiên Hiệp"],
      description: typeof parsed.description === "string" ? parsed.description : "Chưa có mô tả.",
    };
  } catch {
    return undefined;
  }
}

export async function runGeminiAction(
  apiKey: string,
  payload: AIRequestPayload
): Promise<AIResponsePayload> {
  const ai = new GoogleGenAI({ apiKey });
  const prompt = buildPrompt(payload);
  const deadline = Date.now() + REQUEST_BUDGET_MS;
  const keyHash = hashApiKey(apiKey);
  const isHeavyTask = payload.action === "smooth-convert" || payload.action === "extract-lore";

  let rawText = "";
  let modelUsed = "";
  let lastError: unknown = null;
  let hardStop = false;

  for (const candidate of MODEL_CANDIDATES) {
    if (hardStop) break;

    const cooldownKey = `${candidate.model}|${keyHash}`;
    const cooldownUntil = modelCooldownUntil.get(cooldownKey) ?? 0;
    if (cooldownUntil > Date.now()) {
      continue;
    }

    const thinkingLevel = isHeavyTask ? candidate.heavyThinking : candidate.defaultThinking;

    for (let attempt = 1; attempt <= candidate.maxAttempts; attempt++) {
      const remainingMs = deadline - Date.now();
      if (remainingMs < 1_500) break;

      const timeoutMs = Math.min(candidate.timeoutMs, remainingMs);
      const startedAt = Date.now();

      try {
        const interaction = await ai.interactions.create(
          {
            model: candidate.model,
            input: prompt,
            store: false,
            generation_config: {
              thinking_level: thinkingLevel,
            },
          },
          {
            timeout_ms: timeoutMs,
            retries: { strategy: "none" },
          }
        );
        rawText = interaction.output_text?.trim() ?? "";
        if (rawText) {
          modelUsed = candidate.model;
          lastError = null;
          break;
        }
        lastError = new Error(`Mô hình ${candidate.model} không trả về nội dung.`);
      } catch (err) {
        lastError = err;
        const status = getErrorStatus(err);
        const msg = getErrorMessage(err);

        if (isInvalidApiKeyError(status, msg)) {
          hardStop = true;
          break;
        }

        // Cool down models that hit quota / tier / availability restrictions
        if (
          status === 429 ||
          status === 404 ||
          status === 403 ||
          /RESOURCE_EXHAUSTED|quota|not found|not supported|permission/i.test(msg)
        ) {
          modelCooldownUntil.set(cooldownKey, Date.now() + MODEL_COOLDOWN_MS);
          break;
        }

        const elapsedMs = Date.now() - startedAt;
        const isFastFailure = elapsedMs < 5_000;
        const isRetryableStatus =
          status === 408 ||
          status === 500 ||
          status === 502 ||
          status === 503 ||
          status === 504 ||
          status === 529;

        if (
          attempt < candidate.maxAttempts &&
          (isFastFailure || isRetryableStatus) &&
          deadline - Date.now() > 3_000
        ) {
          await sleep(RETRY_DELAY_MS);
          continue;
        }
        break;
      }
    }

    if (rawText) break;
  }

  if (!rawText) {
    const message =
      lastError instanceof Error ? lastError.message : "Không nhận được phản hồi từ Gemini.";
    return {
      ok: false,
      action: payload.action,
      error: `Lỗi gọi Gemini AI: ${message}`,
    };
  }

  if (payload.action === "generate-metadata") {
    const metadata = parseJsonMetadata(rawText);
    if (!metadata) {
      return {
        ok: false,
        action: payload.action,
        result: rawText,
        modelUsed,
        error: "AI trả về dữ liệu metadata chưa đúng định dạng JSON.",
      };
    }
    return {
      ok: true,
      action: payload.action,
      result: metadata.description,
      metadata,
      modelUsed,
    };
  }

  if (payload.action === "extract-lore") {
    const maxChapterIndex = Math.max(1, Math.floor(payload.maxChapterIndex ?? 1));
    const lore = parseJsonLore(rawText, maxChapterIndex);
    if (!lore) {
      return {
        ok: false,
        action: payload.action,
        result: rawText,
        modelUsed,
        error: "AI trả về dữ liệu Sổ tay nhân vật chưa đúng định dạng JSON.",
      };
    }
    return {
      ok: true,
      action: payload.action,
      result: rawText,
      lore,
      modelUsed,
    };
  }

  return {
    ok: true,
    action: payload.action,
    result: rawText,
    modelUsed,
  };
}

const STREAMABLE_ACTIONS = new Set(["summarize-chapter", "explain-term", "smooth-convert"]);

function encodeSseEvent(data: Record<string, unknown>): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(data)}\n\n`);
}

function extractTextDeltaFromStreamEvent(event: unknown): string {
  if (!event || typeof event !== "object") return "";
  const rec = event as {
    event_type?: unknown;
    delta?: { type?: unknown; text?: unknown };
  };
  if (
    rec.event_type === "step.delta" &&
    rec.delta?.type === "text" &&
    typeof rec.delta.text === "string"
  ) {
    return rec.delta.text;
  }
  return "";
}

/**
 * Opens a Server-Sent Events (SSE) stream for text-producing Gemini AI actions.
 * Waits for the FIRST non-empty text delta before committing to a model so
 * quota/429/503 failures transparently fall back to the next candidate model.
 */
export async function openGeminiActionStream(
  apiKey: string,
  payload: AIRequestPayload
): Promise<{ modelUsed: string; stream: ReadableStream<Uint8Array> }> {
  if (!STREAMABLE_ACTIONS.has(payload.action)) {
    throw new Error(`Tác vụ AI "${payload.action}" không hỗ trợ streaming.`);
  }

  const ai = new GoogleGenAI({ apiKey });
  const prompt = buildPrompt(payload);
  const deadline = Date.now() + REQUEST_BUDGET_MS;
  const keyHash = hashApiKey(apiKey);
  const isHeavyTask = payload.action === "smooth-convert";

  let lastError: unknown = null;
  let hardStop = false;

  for (const candidate of MODEL_CANDIDATES) {
    if (hardStop) break;

    const cooldownKey = `${candidate.model}|${keyHash}`;
    const cooldownUntil = modelCooldownUntil.get(cooldownKey) ?? 0;
    if (cooldownUntil > Date.now()) {
      continue;
    }

    const thinkingLevel = isHeavyTask ? candidate.heavyThinking : candidate.defaultThinking;

    for (let attempt = 1; attempt <= candidate.maxAttempts; attempt++) {
      const remainingMs = deadline - Date.now();
      if (remainingMs < 1_500) break;

      const timeoutMs = Math.min(candidate.timeoutMs, remainingMs);
      const startedAt = Date.now();

      try {
        const iterable = (await ai.interactions.create(
          {
            model: candidate.model,
            input: prompt,
            store: false,
            stream: true,
            generation_config: {
              thinking_level: thinkingLevel,
            },
          },
          {
            timeout_ms: timeoutMs,
            retries: { strategy: "none" },
          }
        )) as AsyncIterable<unknown>;

        const iterator = iterable[Symbol.asyncIterator]();
        let firstDelta = "";
        let finishedEarly = false;

        while (!firstDelta) {
          const step = await iterator.next();
          if (step.done) {
            finishedEarly = true;
            break;
          }
          const piece = extractTextDeltaFromStreamEvent(step.value);
          if (piece) {
            firstDelta = piece;
          }
        }

        if (!firstDelta || finishedEarly) {
          lastError = new Error(`Mô hình ${candidate.model} không trả về nội dung stream.`);
          break;
        }

        const modelUsed = candidate.model;
        let cancelled = false;

        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            try {
              controller.enqueue(encodeSseEvent({ type: "meta", modelUsed }));
              controller.enqueue(encodeSseEvent({ type: "delta", text: firstDelta }));

              while (!cancelled) {
                const next = await iterator.next();
                if (next.done) break;
                const piece = extractTextDeltaFromStreamEvent(next.value);
                if (piece && !cancelled) {
                  controller.enqueue(encodeSseEvent({ type: "delta", text: piece }));
                }
              }

              if (!cancelled) {
                controller.enqueue(encodeSseEvent({ type: "done" }));
                controller.close();
              }
            } catch (err) {
              if (!cancelled) {
                const msg = err instanceof Error ? err.message : "Lỗi kết nối luồng Gemini AI.";
                controller.enqueue(encodeSseEvent({ type: "error", error: msg }));
                controller.close();
              }
            } finally {
              if (typeof iterator.return === "function") {
                void iterator.return().catch(() => {});
              }
            }
          },
          cancel() {
            cancelled = true;
            if (typeof iterator.return === "function") {
              void iterator.return().catch(() => {});
            }
          },
        });

        return { modelUsed, stream };
      } catch (err) {
        lastError = err;
        const status = getErrorStatus(err);
        const msg = getErrorMessage(err);

        if (isInvalidApiKeyError(status, msg)) {
          hardStop = true;
          break;
        }

        if (
          status === 429 ||
          status === 404 ||
          status === 403 ||
          /RESOURCE_EXHAUSTED|quota|not found|not supported|permission/i.test(msg)
        ) {
          modelCooldownUntil.set(cooldownKey, Date.now() + MODEL_COOLDOWN_MS);
          break;
        }

        const elapsedMs = Date.now() - startedAt;
        const isFastFailure = elapsedMs < 5_000;
        const isRetryableStatus =
          status === 408 ||
          status === 500 ||
          status === 502 ||
          status === 503 ||
          status === 504 ||
          status === 529;

        if (
          attempt < candidate.maxAttempts &&
          (isFastFailure || isRetryableStatus) &&
          deadline - Date.now() > 3_000
        ) {
          await sleep(RETRY_DELAY_MS);
          continue;
        }
        break;
      }
    }
  }

  const message =
    lastError instanceof Error ? lastError.message : "Không nhận được phản hồi stream từ Gemini.";
  throw new Error(`Lỗi gọi Gemini AI: ${message}`);
}
