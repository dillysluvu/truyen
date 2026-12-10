import { describe, expect, it } from "vitest";
import {
  createInitialSleepTimer,
  shouldStopOnChapterEnd,
  startDurationTimer,
  startEndOfChapterTimer,
  tickSleepTimer,
} from "@/lib/tts/sleepTimer";

describe("sleepTimer", () => {
  const BASE_TIME = 1_700_000_000_000;

  it("creates a clean initial off state", () => {
    const initial = createInitialSleepTimer();

    expect(initial).toEqual({
      mode: "off",
      totalSeconds: 0,
      remainingSeconds: 0,
      endTimestamp: null,
      isFadingOut: false,
      volumeFactor: 1,
    });
    expect(shouldStopOnChapterEnd(initial)).toBe(false);

    const ticked = tickSleepTimer(initial, BASE_TIME + 5_000);
    expect(ticked.shouldStop).toBe(false);
    expect(ticked.state.mode).toBe("off");
  });

  it.each([15, 30, 45, 60, 7, 90])(
    "starts a duration timer accurately for %i minutes",
    (minutes) => {
      const state = startDurationTimer(minutes, BASE_TIME);
      const expectedSeconds = minutes * 60;

      expect(state.mode).toBe("duration");
      expect(state.totalSeconds).toBe(expectedSeconds);
      expect(state.remainingSeconds).toBe(expectedSeconds);
      expect(state.endTimestamp).toBe(BASE_TIME + expectedSeconds * 1_000);
      expect(state.isFadingOut).toBe(false);
      expect(state.volumeFactor).toBe(1);
      expect(shouldStopOnChapterEnd(state)).toBe(false);
    },
  );

  it("counts down accurately without premature fade-out before the final 10 seconds", () => {
    const started = startDurationTimer(15, BASE_TIME);

    // 5 minutes elapsed -> 10 minutes (600s) left
    const mid = tickSleepTimer(started, BASE_TIME + 5 * 60 * 1_000);
    expect(mid.shouldStop).toBe(false);
    expect(mid.state.mode).toBe("duration");
    expect(mid.state.remainingSeconds).toBe(600);
    expect(mid.state.isFadingOut).toBe(false);
    expect(mid.state.volumeFactor).toBe(1);

    // 15 seconds remaining -> still not fading out
    const at15s = tickSleepTimer(
      started,
      started.endTimestamp! - 15_000,
    );
    expect(at15s.shouldStop).toBe(false);
    expect(at15s.state.remainingSeconds).toBe(15);
    expect(at15s.state.isFadingOut).toBe(false);
    expect(at15s.state.volumeFactor).toBe(1);
  });

  it("smoothly fades volumeFactor during the final 10 seconds", () => {
    const started = startDurationTimer(15, BASE_TIME);
    const endTs = started.endTimestamp!;

    const checkpointsSec = [9, 7, 5, 3, 1];
    const volumes: number[] = [];

    for (const secLeft of checkpointsSec) {
      const { state, shouldStop } = tickSleepTimer(
        started,
        endTs - secLeft * 1_000,
      );
      expect(shouldStop).toBe(false);
      expect(state.mode).toBe("duration");
      expect(state.remainingSeconds).toBe(secLeft);
      expect(state.isFadingOut).toBe(true);
      expect(state.volumeFactor).toBeGreaterThan(0);
      expect(state.volumeFactor).toBeLessThan(1);
      volumes.push(state.volumeFactor);
    }

    // Strictly decreasing volume curve as countdown approaches 0
    for (let i = 1; i < volumes.length; i++) {
      expect(volumes[i]).toBeLessThan(volumes[i - 1]);
    }
  });

  it("stops cleanly at 0 and when ticked past endTimestamp", () => {
    const started = startDurationTimer(15, BASE_TIME);
    const endTs = started.endTimestamp!;

    const atZero = tickSleepTimer(started, endTs);
    expect(atZero.shouldStop).toBe(true);
    expect(atZero.state.remainingSeconds).toBe(0);
    expect(atZero.state.mode).toBe("off");
    expect(atZero.state.endTimestamp).toBeNull();

    // Ticking past endTimestamp also triggers clean stop
    const pastEnd = tickSleepTimer(started, endTs + 4_500);
    expect(pastEnd.shouldStop).toBe(true);
    expect(pastEnd.state.remainingSeconds).toBe(0);
    expect(pastEnd.state.mode).toBe("off");

    // Subsequent tick after reset must NOT keep signaling shouldStop
    const afterReset = tickSleepTimer(atZero.state, endTs + 10_000);
    expect(afterReset.shouldStop).toBe(false);
  });

  it("handles end-of-chapter mode properly", () => {
    const eoc = startEndOfChapterTimer();

    expect(eoc.mode).toBe("end-of-chapter");
    expect(eoc.endTimestamp).toBeNull();
    expect(eoc.isFadingOut).toBe(false);
    expect(eoc.volumeFactor).toBe(1);
    expect(shouldStopOnChapterEnd(eoc)).toBe(true);

    // Time ticks should not stop an end-of-chapter timer
    const ticked = tickSleepTimer(eoc, BASE_TIME + 3_600_000);
    expect(ticked.shouldStop).toBe(false);
    expect(ticked.state.mode).toBe("end-of-chapter");
    expect(shouldStopOnChapterEnd(ticked.state)).toBe(true);
  });
});
