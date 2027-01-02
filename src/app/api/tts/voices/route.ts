import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const preferredRegion = "sin1";

const GEMINI_VOICES_BASE =
  "https://generativelanguage.googleapis.com/v1beta/voices";
const VOICE_ID_RE = /^[A-Za-z0-9_-]{3,128}$/;
const MAX_AUDIO_BASE64_BYTES = 14 * 1024 * 1024; // ~14 MB base64 string cap per audio file

interface UpstreamVoice {
  id?: string;
  display_name?: string;
  type?: string;
  gender?: string;
  language_code?: string;
  region_code?: string;
  accent?: string;
  pitch?: string;
  persona?: string;
  contexts?: string[];
  description?: string;
  prompted?: {
    input?: string;
    base_voice?: string;
  };
  sample_audio?: {
    mime_type?: string;
    data?: string;
  };
}

interface NormalizedVoiceItem {
  id: string;
  displayName: string;
  type: "prebuilt" | "prompted" | "replicated";
  gender: "female" | "male";
  languageCode: string;
  accent?: string;
  pitch?: string;
  description: string;
  baseVoice?: string;
  sampleAudioBase64?: string;
  sampleAudioMimeType?: string;
}

function getGeminiApiKey(req: NextRequest): string {
  return (
    req.headers.get("x-gemini-api-key")?.trim() ||
    process.env.GEMINI_API_KEY?.trim() ||
    ""
  );
}

function normalizeUpstreamVoice(raw: UpstreamVoice): NormalizedVoiceItem | null {
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!id) return null;
  const rawType = typeof raw.type === "string" ? raw.type.toLowerCase() : "";
  const type: NormalizedVoiceItem["type"] =
    rawType === "replicated"
      ? "replicated"
      : rawType === "prompted"
        ? "prompted"
        : "prebuilt";
  const gender: "female" | "male" =
    raw.gender?.toLowerCase() === "male" ? "male" : "female";
  const displayName =
    (typeof raw.display_name === "string" && raw.display_name.trim()) || id;
  const languageCode =
    (typeof raw.language_code === "string" && raw.language_code.trim()) ||
    "vi-VN";
  const description =
    (typeof raw.description === "string" && raw.description.trim()) ||
    (typeof raw.prompted?.input === "string" && raw.prompted.input.trim()) ||
    (typeof raw.persona === "string" && raw.persona.trim()) ||
    "";

  return {
    id,
    displayName,
    type,
    gender,
    languageCode,
    accent: typeof raw.accent === "string" ? raw.accent : undefined,
    pitch: typeof raw.pitch === "string" ? raw.pitch : undefined,
    description,
    baseVoice:
      typeof raw.prompted?.base_voice === "string"
        ? raw.prompted.base_voice
        : undefined,
    sampleAudioBase64:
      typeof raw.sample_audio?.data === "string"
        ? raw.sample_audio.data
        : undefined,
    sampleAudioMimeType:
      typeof raw.sample_audio?.mime_type === "string"
        ? raw.sample_audio.mime_type
        : undefined,
  };
}

function buildListUrl(params: {
  languageCode?: string;
  types?: string[];
  gender?: string;
  search?: string;
  pageSize: number;
  pageToken?: string;
}): string {
  const qs = new URLSearchParams();
  if (params.languageCode && params.languageCode !== "all") {
    qs.append("language_code", params.languageCode);
  }
  if (params.types) {
    for (const t of params.types) {
      if (t === "prebuilt" || t === "prompted" || t === "replicated") {
        qs.append("type", t);
      }
    }
  }
  if (params.gender === "female" || params.gender === "male") {
    qs.append("gender", params.gender);
  }
  if (params.search?.trim()) {
    qs.set("search", params.search.trim());
  }
  qs.set("page_size", String(params.pageSize));
  if (params.pageToken?.trim()) {
    qs.set("page_token", params.pageToken.trim());
  }
  return `${GEMINI_VOICES_BASE}?${qs.toString()}`;
}

async function fetchUpstreamVoiceList(
  url: string,
  apiKey: string
): Promise<{ voices: UpstreamVoice[]; nextPageToken?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: { "x-goog-api-key": apiKey },
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `Gemini Voices API lỗi HTTP ${res.status}${text ? `: ${text.slice(0, 200)}` : ""}`
      );
    }
    const json = (await res.json()) as {
      voices?: UpstreamVoice[];
      next_page_token?: string;
    };
    return {
      voices: Array.isArray(json.voices) ? json.voices : [],
      nextPageToken:
        typeof json.next_page_token === "string"
          ? json.next_page_token
          : undefined,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const apiKey = getGeminiApiKey(req);
  if (!apiKey) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Thiếu Gemini API Key. Vui lòng nhập khóa tại trang Studio trước khi tải kho giọng Gemini 3.8.",
      },
      { status: 400 }
    );
  }

  const { searchParams } = new URL(req.url);
  const languageCode = searchParams.get("language_code")?.trim() || "vi-VN";
  const typeParam = searchParams.get("type")?.trim() || "all";
  const gender = searchParams.get("gender")?.trim() || "";
  const search = searchParams.get("search")?.trim() || "";
  const pageToken = searchParams.get("page_token")?.trim() || "";
  const includeCustom = searchParams.get("includeCustom") === "1";
  const rawPageSize = parseInt(searchParams.get("page_size") ?? "100", 10);
  const pageSize = Number.isFinite(rawPageSize)
    ? Math.min(200, Math.max(1, rawPageSize))
    : 100;

  try {
    if (includeCustom && typeParam === "all" && !pageToken) {
      const [customRes, prebuiltRes] = await Promise.all([
        fetchUpstreamVoiceList(
          buildListUrl({
            types: ["prompted", "replicated"],
            gender: gender || undefined,
            search: search || undefined,
            pageSize: 100,
          }),
          apiKey
        ).catch(() => ({ voices: [] as UpstreamVoice[], nextPageToken: undefined })),
        fetchUpstreamVoiceList(
          buildListUrl({
            languageCode,
            types: ["prebuilt"],
            gender: gender || undefined,
            search: search || undefined,
            pageSize,
          }),
          apiKey
        ),
      ]);

      const seen = new Set<string>();
      const voices: NormalizedVoiceItem[] = [];
      for (const raw of [...customRes.voices, ...prebuiltRes.voices]) {
        const normalized = normalizeUpstreamVoice(raw);
        if (!normalized || seen.has(normalized.id)) continue;
        seen.add(normalized.id);
        voices.push(normalized);
      }
      return NextResponse.json({
        ok: true,
        voices,
        nextPageToken: prebuiltRes.nextPageToken,
      });
    }

    const types =
      typeParam === "prebuilt" ||
      typeParam === "prompted" ||
      typeParam === "replicated"
        ? [typeParam]
        : undefined;
    const data = await fetchUpstreamVoiceList(
      buildListUrl({
        languageCode: typeParam === "prompted" || typeParam === "replicated" ? "all" : languageCode,
        types,
        gender: gender || undefined,
        search: search || undefined,
        pageSize,
        pageToken: pageToken || undefined,
      }),
      apiKey
    );

    const voices = data.voices
      .map(normalizeUpstreamVoice)
      .filter((v): v is NormalizedVoiceItem => Boolean(v));
    return NextResponse.json({
      ok: true,
      voices,
      nextPageToken: data.nextPageToken,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Không thể tải danh sách giọng từ Gemini API.",
      },
      { status: 502 }
    );
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const apiKey = getGeminiApiKey(req);
  if (!apiKey) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Thiếu Gemini API Key. Vui lòng nhập khóa tại trang Studio trước khi tạo giọng.",
      },
      { status: 400 }
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Payload JSON không hợp lệ." },
      { status: 400 }
    );
  }

  const mode = typeof body.mode === "string" ? body.mode.trim() : "";
  const displayName =
    typeof body.displayName === "string" ? body.displayName.trim() : "";
  const gender = body.gender === "male" ? "male" : "female";
  const languageCode =
    typeof body.languageCode === "string" && body.languageCode.trim()
      ? body.languageCode.trim()
      : "vi-VN";
  const model =
    body.model === "gemini-3.8-flash-lite-tts"
      ? "gemini-3.8-flash-lite-tts"
      : "gemini-3.8-flash-tts";

  if (!displayName) {
    return NextResponse.json(
      { ok: false, error: "Vui lòng nhập tên hiển thị cho giọng đọc." },
      { status: 400 }
    );
  }

  let upstreamBody: Record<string, unknown>;

  if (mode === "design") {
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (prompt.length < 10) {
      return NextResponse.json(
        { ok: false, error: "Mô tả giọng đọc cần ít nhất 10 ký tự." },
        { status: 400 }
      );
    }
    upstreamBody = {
      store: true,
      voice: {
        model,
        type: "prompted",
        display_name: displayName.slice(0, 80),
        gender,
        language_code: languageCode,
        prompted: {
          input: prompt.slice(0, 1200),
        },
      },
    };
  } else if (mode === "remix") {
    const baseVoice =
      typeof body.baseVoice === "string" ? body.baseVoice.trim() : "";
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (!baseVoice) {
      return NextResponse.json(
        { ok: false, error: "Vui lòng chọn giọng nền để Remix." },
        { status: 400 }
      );
    }
    if (prompt.length < 5) {
      return NextResponse.json(
        { ok: false, error: "Mô tả điều chỉnh Remix cần ít nhất 5 ký tự." },
        { status: 400 }
      );
    }
    upstreamBody = {
      store: true,
      voice: {
        model,
        type: "prompted",
        display_name: displayName.slice(0, 80),
        gender,
        language_code: languageCode,
        prompted: {
          base_voice: baseVoice,
          input: prompt.slice(0, 1200),
        },
      },
    };
  } else if (mode === "replicate") {
    const sourceAudio = body.sourceAudio as
      | { data?: unknown; mimeType?: unknown }
      | undefined;
    const consentAudio = body.consentAudio as
      | { data?: unknown; mimeType?: unknown }
      | undefined;
    const sourceData =
      typeof sourceAudio?.data === "string" ? sourceAudio.data.trim() : "";
    const consentData =
      typeof consentAudio?.data === "string" ? consentAudio.data.trim() : "";
    const sourceMime =
      typeof sourceAudio?.mimeType === "string" && sourceAudio.mimeType.trim()
        ? sourceAudio.mimeType.trim()
        : "audio/wav";
    const consentMime =
      typeof consentAudio?.mimeType === "string" && consentAudio.mimeType.trim()
        ? consentAudio.mimeType.trim()
        : "audio/wav";

    if (!sourceData || !consentData) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Nhân bản giọng cần cả 2 file âm thanh: giọng mẫu (source) và xác nhận đồng ý (consent).",
        },
        { status: 400 }
      );
    }
    if (
      sourceData.length > MAX_AUDIO_BASE64_BYTES ||
      consentData.length > MAX_AUDIO_BASE64_BYTES
    ) {
      return NextResponse.json(
        {
          ok: false,
          error: "File âm thanh quá lớn (tối đa khoảng 10MB mỗi file).",
        },
        { status: 400 }
      );
    }

    upstreamBody = {
      store: true,
      voice: {
        model,
        type: "replicated",
        display_name: displayName.slice(0, 80),
        replicated: {
          source_audio: {
            mime_type: sourceMime,
            data: sourceData,
          },
          consent_audio: {
            mime_type: consentMime,
            data: consentData,
          },
        },
      },
    };
  } else {
    return NextResponse.json(
      { ok: false, error: "Chế độ không hợp lệ (design | remix | replicate)." },
      { status: 400 }
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 50000);
  try {
    const res = await fetch(GEMINI_VOICES_BASE, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(upstreamBody),
      signal: controller.signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      return NextResponse.json(
        {
          ok: false,
          error: `Gemini Voices API lỗi HTTP ${res.status}${errText ? `: ${errText.slice(0, 240)}` : ""}`,
        },
        { status: res.status === 400 || res.status === 429 ? res.status : 502 }
      );
    }
    const created = (await res.json()) as UpstreamVoice;
    const normalized = normalizeUpstreamVoice(created);
    if (!normalized) {
      return NextResponse.json(
        { ok: false, error: "Gemini không trả về mã giọng (voice id) hợp lệ." },
        { status: 502 }
      );
    }
    return NextResponse.json({
      ok: true,
      voice: normalized,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Không thể kết nối tới Gemini Voices API.",
      },
      { status: 502 }
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  const apiKey = getGeminiApiKey(req);
  if (!apiKey) {
    return NextResponse.json(
      {
        ok: false,
        error: "Thiếu Gemini API Key để xóa giọng.",
      },
      { status: 400 }
    );
  }

  const { searchParams } = new URL(req.url);
  const id = searchParams.get("id")?.trim() ?? "";
  if (!VOICE_ID_RE.test(id)) {
    return NextResponse.json(
      { ok: false, error: "Mã giọng không hợp lệ." },
      { status: 400 }
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(`${GEMINI_VOICES_BASE}/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { "x-goog-api-key": apiKey },
      signal: controller.signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      return NextResponse.json(
        {
          ok: false,
          error: `Không thể xóa giọng (HTTP ${res.status})${errText ? `: ${errText.slice(0, 180)}` : ""}`,
        },
        { status: res.status === 404 ? 404 : 502 }
      );
    }
    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error ? err.message : "Lỗi kết nối khi xóa giọng.",
      },
      { status: 502 }
    );
  } finally {
    clearTimeout(timer);
  }
}
