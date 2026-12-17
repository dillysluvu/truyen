import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import type { AIRequestPayload, AIResponsePayload } from "@/types/novel";

const MODEL_CANDIDATES: Array<{
  model: string;
  thinkingLevel: ThinkingLevel;
  timeoutMs: number;
  maxAttempts: number;
}> = [
  {
    model: "gemini-4-hydrogen",
    thinkingLevel: ThinkingLevel.MEDIUM,
    timeoutMs: 18_000,
    maxAttempts: 2,
  },
  {
    model: "gemini-3.8-flash",
    thinkingLevel: ThinkingLevel.LOW,
    timeoutMs: 38_000,
    maxAttempts: 2,
  },
];

// Keep the whole fallback chain inside the 60s route limit.
const REQUEST_BUDGET_MS = 56_000;
const RETRY_DELAY_MS = 400;

function getErrorStatus(err: unknown): number | undefined {
  if (!err || typeof err !== "object") return undefined;
  const candidate = err as { status?: unknown; statusCode?: unknown };
  if (typeof candidate.status === "number") return candidate.status;
  if (typeof candidate.statusCode === "number") return candidate.statusCode;
  return undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildPrompt(payload: AIRequestPayload): string {
  const novelContext = payload.novelTitle
    ? `Bộ truyện: "${payload.novelTitle}". `
    : "";
  const chapterContext = payload.chapterTitle
    ? `Chương: "${payload.chapterTitle}". `
    : "";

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
      description:
        typeof parsed.description === "string"
          ? parsed.description
          : "Chưa có mô tả.",
    };
  } catch {
    return undefined;
  }
}

export async function runGeminiAction(
  apiKey: string,
  payload: AIRequestPayload
): Promise<AIResponsePayload> {
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      // Fallback/retry is handled below within a single deadline budget.
      retryOptions: { attempts: 1 },
    },
  });
  const prompt = buildPrompt(payload);
  const deadline = Date.now() + REQUEST_BUDGET_MS;

  let rawText = "";
  let lastError: unknown = null;
  let hardStop = false;

  for (const candidate of MODEL_CANDIDATES) {
    if (hardStop) break;

    for (let attempt = 1; attempt <= candidate.maxAttempts; attempt++) {
      const remainingMs = deadline - Date.now();
      if (remainingMs < 1_500) break;

      const timeoutMs = Math.min(candidate.timeoutMs, remainingMs);
      const startedAt = Date.now();

      try {
        const response = await ai.models.generateContent({
          model: candidate.model,
          contents: prompt,
          config: {
            thinkingConfig: {
              thinkingLevel: candidate.thinkingLevel,
            },
            httpOptions: {
              timeout: timeoutMs,
            },
          },
        });
        rawText = response.text?.trim() ?? "";
        if (rawText) {
          lastError = null;
          break;
        }
        lastError = new Error(
          `Mô hình ${candidate.model} không trả về nội dung.`
        );
      } catch (err) {
        lastError = err;
        const status = getErrorStatus(err);
        if (status === 400 || status === 401 || status === 403) {
          hardStop = true;
          break;
        }

        const elapsedMs = Date.now() - startedAt;
        const isFastFailure = elapsedMs < 5_000;
        const isRetryableStatus =
          status === 408 ||
          status === 429 ||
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
      lastError instanceof Error
        ? lastError.message
        : "Không nhận được phản hồi từ Gemini.";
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
        error: "AI trả về dữ liệu metadata chưa đúng định dạng JSON.",
      };
    }
    return {
      ok: true,
      action: payload.action,
      result: metadata.description,
      metadata,
    };
  }

  return {
    ok: true,
    action: payload.action,
    result: rawText,
  };
}
