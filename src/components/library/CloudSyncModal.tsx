"use client";

import { useEffect, useState } from "react";
import { Cloud, Loader2, RefreshCw, X } from "lucide-react";
import {
  performCloudSync,
  type CloudSyncResult,
  type CloudSyncTarget,
} from "@/lib/db/cloudSync";

const STORAGE_KEY = "mac-thanh-cloud-sync-config";

interface StoredSyncConfig {
  mode: CloudSyncTarget["mode"];
  lanEndpoint: string;
  webdavUrl: string;
  webdavUsername: string;
  webdavPassword: string;
  gistToken: string;
  gistId: string;
  gistFilename: string;
  lastSyncedAt?: number;
}

const DEFAULT_CONFIG: StoredSyncConfig = {
  mode: "lan",
  lanEndpoint: "/api/sync",
  webdavUrl: "",
  webdavUsername: "",
  webdavPassword: "",
  gistToken: "",
  gistId: "",
  gistFilename: "mac-thanh-sync.json",
};

interface CloudSyncModalProps {
  open: boolean;
  onClose: () => void;
  onSynced?: (result: CloudSyncResult) => Promise<void> | void;
}

export default function CloudSyncModal({
  open,
  onClose,
  onSynced,
}: CloudSyncModalProps) {
  const [config, setConfig] = useState<StoredSyncConfig>(DEFAULT_CONFIG);
  const [syncing, setSyncing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<StoredSyncConfig>;
        setConfig({ ...DEFAULT_CONFIG, ...parsed });
      }
    } catch {
      // Ignore malformed localStorage
    }
  }, [open]);

  if (!open) return null;

  const saveConfig = (next: StoredSyncConfig) => {
    setConfig(next);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore quota errors
      }
    }
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    setErrorMsg(null);
    setStatusMsg(null);

    try {
      let target: CloudSyncTarget;
      if (config.mode === "lan") {
        target = {
          mode: "lan",
          endpoint: config.lanEndpoint.trim() || "/api/sync",
        };
      } else if (config.mode === "webdav") {
        if (!config.webdavUrl.trim()) {
          throw new Error("Vui lòng nhập URL WebDAV.");
        }
        target = {
          mode: "webdav",
          url: config.webdavUrl.trim(),
          username: config.webdavUsername.trim() || undefined,
          password: config.webdavPassword || undefined,
        };
      } else {
        if (!config.gistToken.trim()) {
          throw new Error("Vui lòng nhập GitHub Personal Access Token.");
        }
        target = {
          mode: "github-gist",
          token: config.gistToken.trim(),
          gistId: config.gistId.trim() || undefined,
          filename: config.gistFilename.trim() || "mac-thanh-sync.json",
        };
      }

      const result = await performCloudSync(target);
      const updatedConfig: StoredSyncConfig = {
        ...config,
        lastSyncedAt: result.syncedAt,
        ...(result.gistId ? { gistId: result.gistId } : {}),
      };
      saveConfig(updatedConfig);

      setStatusMsg(
        `Đồng bộ thành công (${result.merge.progressMerged} tiến độ, ${result.merge.bookmarksAdded} dấu trang).`
      );
      await onSynced?.(result);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Đồng bộ thất bại. Vui lòng thử lại."
      );
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="w-full max-w-lg rounded-3xl border p-5 shadow-2xl"
        style={{
          backgroundColor: "var(--reader-surface, #1F2127)",
          borderColor: "var(--reader-border, #2E313B)",
          color: "var(--reader-text, #C4C8D0)",
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Cloud
              className="h-5 w-5"
              style={{ color: "var(--reader-accent, #D99B52)" }}
            />
            <h2 className="text-base font-bold">Đồng bộ Đám mây / LAN</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 transition-opacity hover:opacity-75"
            aria-label="Đóng"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p
          className="mt-1.5 text-xs leading-relaxed"
          style={{ color: "var(--reader-muted, #848B98)" }}
        >
          Đồng bộ 2 chiều tiến độ đọc, dấu trang và cài đặt. Token chỉ lưu cục
          bộ trong trình duyệt.
        </p>

        <div
          className="mt-4 grid grid-cols-3 gap-1.5 rounded-2xl border p-1"
          style={{
            backgroundColor: "var(--reader-bg, #16171A)",
            borderColor: "var(--reader-border, #2E313B)",
          }}
        >
          {(
            [
              { id: "lan", label: "LAN (/api/sync)" },
              { id: "webdav", label: "WebDAV" },
              { id: "github-gist", label: "GitHub Gist" },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => saveConfig({ ...config, mode: m.id })}
              className="rounded-xl px-2.5 py-2 text-xs font-semibold transition-colors"
              style={{
                backgroundColor:
                  config.mode === m.id
                    ? "var(--reader-accent, #D99B52)"
                    : "transparent",
                color: config.mode === m.id ? "#FFFFFF" : "inherit",
              }}
            >
              {m.label}
            </button>
          ))}
        </div>

        <div className="mt-4 space-y-3">
          {config.mode === "lan" && (
            <div>
              <label className="mb-1 block text-xs font-medium">
                Endpoint LAN
              </label>
              <input
                type="text"
                value={config.lanEndpoint}
                onChange={(e) =>
                  saveConfig({ ...config, lanEndpoint: e.target.value })
                }
                placeholder="/api/sync"
                className="w-full rounded-xl border px-3 py-2 text-sm outline-none"
                style={{
                  backgroundColor: "var(--reader-bg, #16171A)",
                  borderColor: "var(--reader-border, #2E313B)",
                  color: "var(--reader-text, #C4C8D0)",
                }}
              />
            </div>
          )}

          {config.mode === "webdav" && (
            <>
              <div>
                <label className="mb-1 block text-xs font-medium">
                  URL tệp WebDAV
                </label>
                <input
                  type="url"
                  value={config.webdavUrl}
                  onChange={(e) =>
                    saveConfig({ ...config, webdavUrl: e.target.value })
                  }
                  placeholder="https://dav.example.com/mac-thanh-sync.json"
                  className="w-full rounded-xl border px-3 py-2 text-sm outline-none"
                  style={{
                    backgroundColor: "var(--reader-bg, #16171A)",
                    borderColor: "var(--reader-border, #2E313B)",
                    color: "var(--reader-text, #C4C8D0)",
                  }}
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs font-medium">
                    Tên đăng nhập
                  </label>
                  <input
                    type="text"
                    value={config.webdavUsername}
                    onChange={(e) =>
                      saveConfig({ ...config, webdavUsername: e.target.value })
                    }
                    className="w-full rounded-xl border px-3 py-2 text-sm outline-none"
                    style={{
                      backgroundColor: "var(--reader-bg, #16171A)",
                      borderColor: "var(--reader-border, #2E313B)",
                      color: "var(--reader-text, #C4C8D0)",
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">
                    Mật khẩu
                  </label>
                  <input
                    type="password"
                    value={config.webdavPassword}
                    onChange={(e) =>
                      saveConfig({ ...config, webdavPassword: e.target.value })
                    }
                    className="w-full rounded-xl border px-3 py-2 text-sm outline-none"
                    style={{
                      backgroundColor: "var(--reader-bg, #16171A)",
                      borderColor: "var(--reader-border, #2E313B)",
                      color: "var(--reader-text, #C4C8D0)",
                    }}
                  />
                </div>
              </div>
            </>
          )}

          {config.mode === "github-gist" && (
            <>
              <div>
                <label className="mb-1 block text-xs font-medium">
                  GitHub Token (quyền gist)
                </label>
                <input
                  type="password"
                  value={config.gistToken}
                  onChange={(e) =>
                    saveConfig({ ...config, gistToken: e.target.value })
                  }
                  placeholder="ghp_..."
                  className="w-full rounded-xl border px-3 py-2 text-sm outline-none"
                  style={{
                    backgroundColor: "var(--reader-bg, #16171A)",
                    borderColor: "var(--reader-border, #2E313B)",
                    color: "var(--reader-text, #C4C8D0)",
                  }}
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs font-medium">
                    Gist ID (tự tạo nếu trống)
                  </label>
                  <input
                    type="text"
                    value={config.gistId}
                    onChange={(e) =>
                      saveConfig({ ...config, gistId: e.target.value })
                    }
                    placeholder="Tùy chọn"
                    className="w-full rounded-xl border px-3 py-2 text-sm outline-none"
                    style={{
                      backgroundColor: "var(--reader-bg, #16171A)",
                      borderColor: "var(--reader-border, #2E313B)",
                      color: "var(--reader-text, #C4C8D0)",
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">
                    Tên tệp Gist
                  </label>
                  <input
                    type="text"
                    value={config.gistFilename}
                    onChange={(e) =>
                      saveConfig({ ...config, gistFilename: e.target.value })
                    }
                    className="w-full rounded-xl border px-3 py-2 text-sm outline-none"
                    style={{
                      backgroundColor: "var(--reader-bg, #16171A)",
                      borderColor: "var(--reader-border, #2E313B)",
                      color: "var(--reader-text, #C4C8D0)",
                    }}
                  />
                </div>
              </div>
            </>
          )}
        </div>

        {errorMsg && (
          <p className="mt-3 rounded-xl bg-red-500/15 px-3 py-2 text-xs text-red-400">
            {errorMsg}
          </p>
        )}

        {statusMsg && (
          <p className="mt-3 rounded-xl bg-emerald-500/15 px-3 py-2 text-xs text-emerald-400">
            {statusMsg}
          </p>
        )}

        {config.lastSyncedAt && (
          <p
            className="mt-2.5 text-[11px]"
            style={{ color: "var(--reader-muted, #848B98)" }}
          >
            Lần đồng bộ gần nhất:{" "}
            {new Date(config.lastSyncedAt).toLocaleString("vi-VN")}
          </p>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border px-4 py-2 text-xs font-semibold"
            style={{ borderColor: "var(--reader-border, #2E313B)" }}
          >
            Đóng
          </button>
          <button
            type="button"
            onClick={() => void handleSyncNow()}
            disabled={syncing}
            className="inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold text-white disabled:opacity-60"
            style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
          >
            {syncing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            <span>{syncing ? "Đang đồng bộ..." : "Đồng bộ ngay"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
