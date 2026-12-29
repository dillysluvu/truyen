import { NextRequest, NextResponse } from "next/server";
import { runGeminiAction } from "@/lib/ai/geminiClient";
import type { AIActionType, AIRequestPayload, AIResponsePayload } from "@/types/novel";

export const maxDuration = 60;
export const preferredRegion = "sin1";

const VALID_ACTIONS = new Set<AIActionType>([
  "generate-metadata",
  "summarize-chapter",
  "explain-term",
  "smooth-convert",
  "extract-lore",
]);

export async function POST(req: NextRequest): Promise<NextResponse<AIResponsePayload>> {
  try {
    const apiKey =
      req.headers.get("x-gemini-api-key")?.trim() ||
      process.env.GEMINI_API_KEY?.trim() ||
      "";

    if (!apiKey) {
      return NextResponse.json(
        {
          ok: false,
          action: "summarize-chapter",
          error:
            "Chưa có Gemini API Key. Hãy thêm GEMINI_API_KEY vào file .env.local hoặc nhập khóa API cá nhân trong mục AI Studio / Cài đặt.",
        },
        { status: 400 }
      );
    }

    const body = (await req.json()) as Partial<AIRequestPayload>;
    if (!body || !body.action || !VALID_ACTIONS.has(body.action)) {
      return NextResponse.json(
        {
          ok: false,
          action: "summarize-chapter",
          error: "Yêu cầu AI không hợp lệ (thiếu hoặc sai loại tác vụ).",
        },
        { status: 400 }
      );
    }

    if (!body.content || typeof body.content !== "string" || !body.content.trim()) {
      return NextResponse.json(
        {
          ok: false,
          action: body.action,
          error: "Nội dung đầu vào đang trống, không thể xử lý AI.",
        },
        { status: 400 }
      );
    }

    const result = await runGeminiAction(apiKey, {
      action: body.action,
      novelTitle: body.novelTitle,
      chapterTitle: body.chapterTitle,
      content: body.content,
      term: body.term,
      maxChapterIndex: body.maxChapterIndex,
    });

    return NextResponse.json(result, { status: result.ok ? 200 : 502 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Lỗi máy chủ không xác định.";
    return NextResponse.json(
      {
        ok: false,
        action: "summarize-chapter",
        error: `Không thể xử lý yêu cầu AI: ${message}`,
      },
      { status: 500 }
    );
  }
}
