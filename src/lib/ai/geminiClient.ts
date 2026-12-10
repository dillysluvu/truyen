import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import type { AIRequestPayload, AIResponsePayload } from "@/types/novel";

const MODEL_CANDIDATES: Array<{ model: string; thinkingLevel: ThinkingLevel }> = [
  { model: "gemini-3.5-flash-lite", thinkingLevel: ThinkingLevel.MINIMAL },
  { model: "gemini-3.8-flash", thinkingLevel: ThinkingLevel.LOW },
];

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
  const ai = new GoogleGenAI({ apiKey });
  const prompt = buildPrompt(payload);

  let rawText = "";
  let lastError: unknown = null;

  for (const candidate of MODEL_CANDIDATES) {
    try {
      const response = await ai.models.generateContent({
        model: candidate.model,
        contents: prompt,
        config: {
          thinkingConfig: {
            thinkingLevel: candidate.thinkingLevel,
          },
        },
      });
      rawText = response.text?.trim() ?? "";
      if (rawText) {
        lastError = null;
        break;
      }
    } catch (err) {
      lastError = err;
    }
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
