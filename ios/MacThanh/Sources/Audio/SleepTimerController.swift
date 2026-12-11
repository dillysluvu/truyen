import Foundation
import Observation

/// Manages sleep timer presets (`15/30/45/60` min, custom durations, and `end-of-chapter`)
/// with a smooth 10-second final volume fade-out (`volumeFactor` 1.0 -> 0.0).
@Observable
@MainActor
public final class SleepTimerController {
    public nonisolated static let presetMinutes: [Int] = [15, 30, 45, 60]
    public nonisolated static let fadeWindowSeconds: Int = 10

    public private(set) var state: SleepTimerState = .initial

    public var onVolumeFactorChanged: ((Double) -> Void)?
    public var onTimerExpired: (() -> Void)?

    private let tickerTaskBox = SleepTimerTaskBox()

    public init(
        onVolumeFactorChanged: ((Double) -> Void)? = nil,
        onTimerExpired: (() -> Void)? = nil
    ) {
        self.onVolumeFactorChanged = onVolumeFactorChanged
        self.onTimerExpired = onTimerExpired
    }

    deinit {
        tickerTaskBox.cancel()
    }

    // MARK: - Live Timer Controls

    public func startDuration(minutes: Int, nowMs: Int64 = EpochMillis.now()) {
        stopTicker()
        state = Self.startDurationTimer(minutes: minutes, nowMs: nowMs)
        onVolumeFactorChanged?(state.volumeFactor)
        startTicker()
    }

    public func startEndOfChapter() {
        stopTicker()
        state = Self.startEndOfChapterTimer()
        onVolumeFactorChanged?(1.0)
    }

    public func cancel() {
        stopTicker()
        state = .initial
        onVolumeFactorChanged?(1.0)
    }

    /// Evaluates whether playback should stop when the current chapter finishes.
    /// If active in `.endOfChapter` mode, resets the timer and returns `true`.
    public func consumeEndOfChapterIfNeeded() -> Bool {
        guard Self.shouldStopOnChapterEnd(state) else { return false }
        cancel()
        return true
    }

    /// Manually advances the duration timer to `nowMs` (also useful for deterministic checks).
    @discardableResult
    public func refresh(nowMs: Int64 = EpochMillis.now()) -> Bool {
        let outcome = Self.tick(state: state, nowMs: nowMs)
        let previousFactor = state.volumeFactor
        state = outcome.state

        if outcome.shouldStop {
            stopTicker()
            onTimerExpired?()
            onVolumeFactorChanged?(state.volumeFactor)
            return true
        }

        if abs(previousFactor - state.volumeFactor) > 0.0001 {
            onVolumeFactorChanged?(state.volumeFactor)
        }
        return false
    }

    // MARK: - Pure State Machine (Matching src/lib/tts/sleepTimer.ts)

    public nonisolated static func startDurationTimer(
        minutes: Int,
        nowMs: Int64 = EpochMillis.now()
    ) -> SleepTimerState {
        let safeMinutes = max(1, minutes)
        let totalSeconds = safeMinutes * 60
        return SleepTimerState(
            mode: .duration,
            totalSeconds: totalSeconds,
            remainingSeconds: totalSeconds,
            endTimestamp: nowMs + Int64(totalSeconds) * 1000,
            isFadingOut: false,
            volumeFactor: 1.0
        )
    }

    public nonisolated static func startEndOfChapterTimer() -> SleepTimerState {
        SleepTimerState(
            mode: .endOfChapter,
            totalSeconds: 0,
            remainingSeconds: 0,
            endTimestamp: nil,
            isFadingOut: false,
            volumeFactor: 1.0
        )
    }

    public nonisolated static func tick(
        state: SleepTimerState,
        nowMs: Int64 = EpochMillis.now()
    ) -> (state: SleepTimerState, shouldStop: Bool) {
        guard state.mode == .duration, let endTimestamp = state.endTimestamp else {
            return (state, false)
        }

        let remainingMs = endTimestamp - nowMs
        if remainingMs <= 0 {
            return (.initial, true)
        }

        let remainingSeconds = Int(ceil(Double(remainingMs) / 1000.0))
        let fadeWindowMs = Double(fadeWindowSeconds) * 1000.0
        let isFadingOut = Double(remainingMs) <= fadeWindowMs
        let volumeFactor: Double
        if isFadingOut {
            volumeFactor = min(1.0, max(0.0, Double(remainingMs) / fadeWindowMs))
        } else {
            volumeFactor = 1.0
        }

        var next = state
        next.remainingSeconds = remainingSeconds
        next.isFadingOut = isFadingOut
        next.volumeFactor = volumeFactor
        return (next, false)
    }

    public nonisolated static func shouldStopOnChapterEnd(_ state: SleepTimerState) -> Bool {
        state.mode == .endOfChapter
    }

    // MARK: - Private Ticker

    private func startTicker() {
        tickerTaskBox.cancel()
        let task = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                let intervalNs: UInt64 = self.state.isFadingOut ? 200_000_000 : 1_000_000_000
                try? await Task.sleep(nanoseconds: intervalNs)
                if Task.isCancelled { return }
                let stopped = self.refresh(nowMs: EpochMillis.now())
                if stopped { return }
            }
        }
        tickerTaskBox.set(task)
    }

    private func stopTicker() {
        tickerTaskBox.cancel()
    }
}

private final class SleepTimerTaskBox: @unchecked Sendable {
    private let lock = NSLock()
    private var task: Task<Void, Never>?

    func set(_ newTask: Task<Void, Never>?) {
        lock.lock()
        task?.cancel()
        task = newTask
        lock.unlock()
    }

    func cancel() {
        lock.lock()
        let current = task
        task = nil
        lock.unlock()
        current?.cancel()
    }
}
