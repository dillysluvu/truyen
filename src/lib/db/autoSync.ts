import { performCloudSync, type CloudSyncResult, type CloudSyncTarget } from "@/lib/db/cloudSync";

export const CLOUD_SYNC_STORAGE_KEY = "mac-thanh-cloud-sync-config";

export interface StoredSyncConfig {
  mode: CloudSyncTarget["mode"];
  lanEndpoint: string;
  lanToken: string;
  webdavUrl: string;
  webdavUsername: string;
  webdavPassword: string;
  gistToken: string;
  gistId: string;
  gistFilename: string;
  autoSyncEnabled: boolean;
  lastSyncedAt?: number;
}

export const DEFAULT_SYNC_CONFIG: StoredSyncConfig = {
  mode: "lan",
  lanEndpoint: "/api/sync",
  lanToken: "",
  webdavUrl: "",
  webdavUsername: "",
  webdavPassword: "",
  gistToken: "",
  gistId: "",
  gistFilename: "mac-thanh-sync.json",
  autoSyncEnabled: false,
};

export function loadStoredSyncConfig(): StoredSyncConfig {
  if (typeof window === "undefined") return DEFAULT_SYNC_CONFIG;
  try {
    const raw = window.localStorage.getItem(CLOUD_SYNC_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredSyncConfig>;
      return { ...DEFAULT_SYNC_CONFIG, ...parsed };
    }
  } catch {
    // Ignore malformed localStorage
  }
  return DEFAULT_SYNC_CONFIG;
}

export function saveStoredSyncConfig(config: StoredSyncConfig): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CLOUD_SYNC_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore quota errors
  }
}

function buildTargetFromConfig(config: StoredSyncConfig): CloudSyncTarget | null {
  if (config.mode === "lan") {
    return {
      mode: "lan",
      endpoint: config.lanEndpoint.trim() || "/api/sync",
      token: config.lanToken.trim() || undefined,
    };
  }
  if (config.mode === "webdav") {
    if (!config.webdavUrl.trim()) return null;
    return {
      mode: "webdav",
      url: config.webdavUrl.trim(),
      username: config.webdavUsername.trim() || undefined,
      password: config.webdavPassword || undefined,
    };
  }
  if (!config.gistToken.trim()) return null;
  return {
    mode: "github-gist",
    token: config.gistToken.trim(),
    gistId: config.gistId.trim() || undefined,
    filename: config.gistFilename.trim() || "mac-thanh-sync.json",
  };
}

let autoSyncTimer: ReturnType<typeof setTimeout> | null = null;
let autoSyncInFlight: Promise<CloudSyncResult | null> | null = null;

async function runAutoSyncNow(): Promise<CloudSyncResult | null> {
  if (typeof window === "undefined") return null;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return null;
  const config = loadStoredSyncConfig();
  if (!config.autoSyncEnabled) return null;
  const target = buildTargetFromConfig(config);
  if (!target) return null;

  if (autoSyncInFlight) return autoSyncInFlight;
  autoSyncInFlight = performCloudSync(target)
    .then((result) => {
      saveStoredSyncConfig({
        ...loadStoredSyncConfig(),
        lastSyncedAt: result.syncedAt,
        ...(result.gistId ? { gistId: result.gistId } : {}),
      });
      return result;
    })
    .catch(() => null)
    .finally(() => {
      autoSyncInFlight = null;
    });
  return autoSyncInFlight;
}

/**
 * Schedules a debounced background sync if the user enabled auto-sync in
 * CloudSyncModal. Safe to call frequently (e.g. on chapter change, pause, bookmark).
 */
export function scheduleAutoSync(delayMs = 2500): void {
  if (typeof window === "undefined") return;
  const config = loadStoredSyncConfig();
  if (!config.autoSyncEnabled) return;
  if (autoSyncTimer) {
    clearTimeout(autoSyncTimer);
  }
  autoSyncTimer = setTimeout(
    () => {
      autoSyncTimer = null;
      void runAutoSyncNow();
    },
    Math.max(250, delayMs)
  );
}

/**
 * Immediately triggers any pending auto-sync when the page hides or closes.
 */
export function flushAutoSyncOnHide(): void {
  if (typeof window === "undefined") return;
  if (autoSyncTimer) {
    clearTimeout(autoSyncTimer);
    autoSyncTimer = null;
  }
  void runAutoSyncNow();
}
