"use client";

import React, { useEffect, useRef } from "react";
import { audioEngine } from "@/lib/tts/audioEngine";
import { resolveReadingPosition } from "@/lib/tts/sentenceSplitter";
import { useTTSReaderState } from "@/lib/tts/TTSContext";

const AUTO_SCROLL_USER_PAUSE_MS = 5000;
const AUTO_SCROLL_DEADBAND_PX = 28;
const AUTO_SCROLL_LARGE_JUMP_PX = 240;
const AUTO_SCROLL_STOP_EPSILON_PX = 2;
const AUTO_SCROLL_EYE_LINE_RATIO = 0.38;

const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"]);

const INTERACTIVE_TOUCH_SELECTOR =
  'button, a, input, select, textarea, [role="button"], header, footer, [data-testid="mini-player"], [data-testid="selection-popover"]';

export const ReaderTTSAutoScroller = React.memo(function ReaderTTSAutoScroller({
  chapterId,
  paragraphRefs,
  ttsParagraphIndexRef,
}: {
  chapterId: string;
  paragraphRefs: React.RefObject<Map<number, HTMLParagraphElement>>;
  ttsParagraphIndexRef: React.RefObject<number>;
}) {
  const {
    isActive,
    isPlaying,
    isLoading,
    activeChapterId,
    activeSentence,
    currentParagraphIndex,
    autoScroll,
  } = useTTSReaderState();

  // Keep ReaderShell's ref synced to the active TTS paragraph without re-rendering ReaderShell
  useEffect(() => {
    ttsParagraphIndexRef.current = activeSentence?.paragraphIndex ?? currentParagraphIndex;
  }, [activeSentence, currentParagraphIndex, ttsParagraphIndexRef]);

  const shouldFollow =
    isActive &&
    (isPlaying || isLoading) &&
    activeChapterId === chapterId &&
    autoScroll &&
    activeSentence !== null;

  // Refs for zero-re-render continuous glide & user scroll yield
  const activeSentenceRef = useRef(activeSentence);
  const syncScrollFnRef = useRef<(() => void) | null>(null);
  const staleAudioSrcRef = useRef<string | null>(null);
  const lastSentenceKeyRef = useRef<string | null>(null);
  const userPausedUntilRef = useRef(0);
  const resumeTimerRef = useRef<number | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number>(0);
  const glideTargetYRef = useRef<number | null>(null);
  const lastAutoScrollYRef = useRef<number | null>(null);
  const autoScrollGraceUntilRef = useRef(0);
  const smoothJumpRef = useRef<{
    startY: number;
    targetY: number;
    until: number;
  } | null>(null);

  useEffect(() => {
    activeSentenceRef.current = activeSentence;
    if (!activeSentence) {
      lastSentenceKeyRef.current = null;
      staleAudioSrcRef.current = null;
      return;
    }
    const nextKey = `${activeSentence.globalIndex}:${activeSentence.paragraphIndex}:${activeSentence.text.length}`;
    if (lastSentenceKeyRef.current !== null && lastSentenceKeyRef.current !== nextKey) {
      const audio = audioEngine.getAudioElement();
      const src = audio?.currentSrc || audio?.src || "";
      if (audio && (audio.ended || (src && audio.currentTime > 0.35))) {
        staleAudioSrcRef.current = src || "__ended__";
      } else {
        staleAudioSrcRef.current = null;
      }
    }
    lastSentenceKeyRef.current = nextKey;
    syncScrollFnRef.current?.();
  }, [activeSentence]);

  useEffect(() => {
    if (shouldFollow) {
      userPausedUntilRef.current = 0;
    }
  }, [shouldFollow]);

  useEffect(() => {
    if (!shouldFollow) {
      syncScrollFnRef.current = null;
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      if (resumeTimerRef.current !== null) {
        window.clearTimeout(resumeTimerRef.current);
        resumeTimerRef.current = null;
      }
      glideTargetYRef.current = null;
      smoothJumpRef.current = null;
      return;
    }

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const stopGlide = () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      glideTargetYRef.current = null;
    };

    const getPlaybackFraction = (audio: HTMLAudioElement | null): number => {
      if (!audio) return 0;
      const src = audio.currentSrc || audio.src || "";
      if (staleAudioSrcRef.current) {
        if (
          !audio.ended &&
          ((src && src !== staleAudioSrcRef.current) || audio.currentTime <= 0.35)
        ) {
          staleAudioSrcRef.current = null;
        } else {
          return 0;
        }
      }
      if (
        audio.ended ||
        audio.paused ||
        audio.readyState < 1 ||
        !Number.isFinite(audio.duration) ||
        audio.duration <= 0.05 ||
        !Number.isFinite(audio.currentTime)
      ) {
        return 0;
      }
      return Math.min(1, Math.max(0, audio.currentTime / audio.duration));
    };

    const computeTargetY = (): number | null => {
      const sentence = activeSentenceRef.current;
      if (!sentence) return null;
      const audio = audioEngine.getAudioElement();
      const frac = getPlaybackFraction(audio);
      const { paragraphIndex, localFrac } = resolveReadingPosition(sentence, frac);

      const targetEl =
        paragraphRefs.current.get(paragraphIndex) ??
        paragraphRefs.current.get(sentence.paragraphIndex);
      if (!targetEl) return null;

      const rect = targetEl.getBoundingClientRect();
      const targetElTopDoc = rect.top + window.scrollY;
      const rawTargetY =
        targetElTopDoc +
        targetEl.offsetHeight * localFrac -
        window.innerHeight * AUTO_SCROLL_EYE_LINE_RATIO;

      const maxScrollY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      return Math.min(maxScrollY, Math.max(0, rawTargetY));
    };

    const stepGlide = (now: number) => {
      rafIdRef.current = null;

      if (now < userPausedUntilRef.current) {
        glideTargetYRef.current = null;
        return;
      }

      const targetY = glideTargetYRef.current;
      if (targetY === null) return;

      const currentY = window.scrollY;
      const diff = targetY - currentY;

      if (Math.abs(diff) <= AUTO_SCROLL_STOP_EPSILON_PX) {
        window.scrollTo(0, targetY);
        lastAutoScrollYRef.current = window.scrollY;
        autoScrollGraceUntilRef.current = performance.now() + 80;
        glideTargetYRef.current = null;
        return;
      }

      const dt =
        lastFrameTimeRef.current > 0
          ? Math.min(50, Math.max(8, now - lastFrameTimeRef.current))
          : 16;
      lastFrameTimeRef.current = now;

      const alpha = 1 - Math.exp(-dt / 180);
      const rawStep = diff * alpha;
      const clampedStep =
        Math.sign(diff) * Math.min(Math.abs(diff), Math.max(0.5, Math.abs(rawStep)));

      const beforeY = window.scrollY;
      window.scrollTo(0, beforeY + clampedStep);
      const afterY = window.scrollY;
      lastAutoScrollYRef.current = afterY;
      autoScrollGraceUntilRef.current = performance.now() + 80;

      if (Math.abs(afterY - beforeY) < 0.1) {
        glideTargetYRef.current = null;
        return;
      }

      rafIdRef.current = window.requestAnimationFrame(stepGlide);
    };

    const syncScrollPosition = () => {
      const now = performance.now();
      if (now < userPausedUntilRef.current) return;

      const targetY = computeTargetY();
      if (targetY === null) return;

      const jump = smoothJumpRef.current;
      if (jump) {
        if (
          now < jump.until &&
          Math.abs(window.scrollY - jump.targetY) > 32 &&
          Math.abs(targetY - jump.targetY) < AUTO_SCROLL_LARGE_JUMP_PX
        ) {
          return;
        }
        smoothJumpRef.current = null;
      }

      const currentY = window.scrollY;
      const distance = Math.abs(targetY - currentY);

      if (distance <= AUTO_SCROLL_DEADBAND_PX) {
        return;
      }

      if (prefersReducedMotion) {
        stopGlide();
        window.scrollTo({ top: targetY, behavior: "auto" });
        lastAutoScrollYRef.current = window.scrollY;
        autoScrollGraceUntilRef.current = performance.now() + 80;
        return;
      }

      if (distance > AUTO_SCROLL_LARGE_JUMP_PX) {
        stopGlide();
        smoothJumpRef.current = {
          startY: currentY,
          targetY,
          until: now + 1500,
        };
        lastAutoScrollYRef.current = currentY;
        autoScrollGraceUntilRef.current = now + 120;
        window.scrollTo({ top: targetY, behavior: "smooth" });
        return;
      }

      glideTargetYRef.current = targetY;
      if (rafIdRef.current === null) {
        lastFrameTimeRef.current = 0;
        rafIdRef.current = window.requestAnimationFrame(stepGlide);
      }
    };

    syncScrollFnRef.current = syncScrollPosition;

    const pauseForUserScroll = () => {
      userPausedUntilRef.current = performance.now() + AUTO_SCROLL_USER_PAUSE_MS;
      stopGlide();
      smoothJumpRef.current = null;

      if (resumeTimerRef.current !== null) {
        window.clearTimeout(resumeTimerRef.current);
      }
      resumeTimerRef.current = window.setTimeout(() => {
        resumeTimerRef.current = null;
        if (performance.now() >= userPausedUntilRef.current) {
          syncScrollPosition();
        }
      }, AUTO_SCROLL_USER_PAUSE_MS + 40);
    };

    const onWheel = () => {
      pauseForUserScroll();
    };

    const onTouchStart = (e: TouchEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest(INTERACTIVE_TOUCH_SELECTOR)) {
        return;
      }
      pauseForUserScroll();
    };

    const onTouchMove = (e: TouchEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest(INTERACTIVE_TOUCH_SELECTOR)) {
        return;
      }
      pauseForUserScroll();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (SCROLL_KEYS.has(e.key)) {
        pauseForUserScroll();
      }
    };

    const onWindowScroll = () => {
      const now = performance.now();
      const y = window.scrollY;

      if (now < userPausedUntilRef.current) {
        pauseForUserScroll();
        return;
      }

      const jump = smoothJumpRef.current;
      if (jump && now < jump.until) {
        const lo = Math.min(jump.startY, jump.targetY) - 48;
        const hi = Math.max(jump.startY, jump.targetY) + 48;
        if (y < lo || y > hi) {
          pauseForUserScroll();
          return;
        }
        lastAutoScrollYRef.current = y;
        autoScrollGraceUntilRef.current = now + 120;
        if (Math.abs(y - jump.targetY) <= 4) {
          smoothJumpRef.current = null;
        }
        return;
      }

      if (now <= autoScrollGraceUntilRef.current) {
        return;
      }

      if (lastAutoScrollYRef.current === null || Math.abs(y - lastAutoScrollYRef.current) > 24) {
        pauseForUserScroll();
      }
    };

    const onAudioProgress = () => {
      syncScrollPosition();
    };

    const audio = audioEngine.getAudioElement();
    if (audio) {
      audio.addEventListener("timeupdate", onAudioProgress);
      audio.addEventListener("play", onAudioProgress);
      audio.addEventListener("playing", onAudioProgress);
      audio.addEventListener("seeked", onAudioProgress);
      audio.addEventListener("loadedmetadata", onAudioProgress);
    }

    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    window.addEventListener("keydown", onKeyDown, { passive: true });
    window.addEventListener("scroll", onWindowScroll, { passive: true });

    syncScrollPosition();

    return () => {
      syncScrollFnRef.current = null;
      stopGlide();
      if (resumeTimerRef.current !== null) {
        window.clearTimeout(resumeTimerRef.current);
        resumeTimerRef.current = null;
      }
      if (audio) {
        audio.removeEventListener("timeupdate", onAudioProgress);
        audio.removeEventListener("play", onAudioProgress);
        audio.removeEventListener("playing", onAudioProgress);
        audio.removeEventListener("seeked", onAudioProgress);
        audio.removeEventListener("loadedmetadata", onAudioProgress);
      }
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onWindowScroll);
    };
  }, [shouldFollow, paragraphRefs]);

  return null;
});
