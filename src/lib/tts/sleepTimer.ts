import type { SleepTimerState } from "@/types/novel";

const FADE_WINDOW_SECONDS = 10;

export function createInitialSleepTimer(): SleepTimerState {
  return {
    mode: "off",
    totalSeconds: 0,
    remainingSeconds: 0,
    endTimestamp: null,
    isFadingOut: false,
    volumeFactor: 1,
  };
}

export function startDurationTimer(
  minutes: number,
  nowMs: number = Date.now()
): SleepTimerState {
  const safeMinutes = Number.isFinite(minutes) ? Math.max(1, Math.round(minutes)) : 15;
  const totalSeconds = safeMinutes * 60;

  return {
    mode: "duration",
    totalSeconds,
    remainingSeconds: totalSeconds,
    endTimestamp: nowMs + totalSeconds * 1000,
    isFadingOut: false,
    volumeFactor: 1,
  };
}

export function startEndOfChapterTimer(): SleepTimerState {
  return {
    mode: "end-of-chapter",
    totalSeconds: 0,
    remainingSeconds: 0,
    endTimestamp: null,
    isFadingOut: false,
    volumeFactor: 1,
  };
}

export function tickSleepTimer(
  state: SleepTimerState,
  nowMs: number = Date.now()
): { state: SleepTimerState; shouldStop: boolean } {
  if (state.mode !== "duration" || state.endTimestamp === null) {
    return { state, shouldStop: false };
  }

  const remainingMs = state.endTimestamp - nowMs;
  if (remainingMs <= 0) {
    return {
      state: createInitialSleepTimer(),
      shouldStop: true,
    };
  }

  const remainingSeconds = Math.ceil(remainingMs / 1000);
  const isFadingOut = remainingSeconds <= FADE_WINDOW_SECONDS;
  const volumeFactor = isFadingOut
    ? Math.max(0, Math.min(1, remainingSeconds / FADE_WINDOW_SECONDS))
    : 1;

  return {
    state: {
      ...state,
      remainingSeconds,
      isFadingOut,
      volumeFactor,
    },
    shouldStop: false,
  };
}

export function shouldStopOnChapterEnd(state: SleepTimerState): boolean {
  return state.mode === "end-of-chapter";
}
