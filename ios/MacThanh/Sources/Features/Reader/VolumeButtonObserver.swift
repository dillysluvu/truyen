import AVFoundation
import Foundation
import MediaPlayer
import UIKit

/// Safely observes hardware volume button presses via `AVAudioSession.outputVolume` KVO
/// for opt-in hands-free page/paragraph navigation when TTS audio is not playing.
@MainActor
public final class VolumeButtonObserver {
    public var onVolumeUp: (() -> Void)?
    public var onVolumeDown: (() -> Void)?

    private var observation: NSKeyValueObservation?
    private var lastVolume: Float = 0.5
    private var isResettingVolume = false
    private var isActive = false
    private var lastEventTimestamp: TimeInterval = 0
    private weak var hiddenVolumeView: MPVolumeView?

    public init() {}

    deinit {
        observation?.invalidate()
    }

    public func start() {
        guard !isActive else { return }
        isActive = true

        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.ambient, options: [.mixWithOthers])
        try? session.setActive(true)

        let clampedInitial = min(max(session.outputVolume, 0.15), 0.85)
        lastVolume = clampedInitial

        attachHiddenVolumeViewIfNeeded()

        observation = session.observe(\.outputVolume, options: [.new]) { [weak self] _, change in
            guard let newValue = change.newValue else { return }
            Task { @MainActor [weak self] in
                self?.handleVolumeChange(newValue)
            }
        }
    }

    public func stop() {
        isActive = false
        observation?.invalidate()
        observation = nil
        hiddenVolumeView?.removeFromSuperview()
        hiddenVolumeView = nil
    }

    private func handleVolumeChange(_ newVolume: Float) {
        guard isActive else { return }
        if isResettingVolume {
            isResettingVolume = false
            lastVolume = newVolume
            return
        }

        let delta = newVolume - lastVolume
        if abs(delta) < 0.005 { return }

        let now = Date().timeIntervalSinceReferenceDate
        guard now - lastEventTimestamp >= 0.14 else {
            resetVolumeToBaseline()
            return
        }
        lastEventTimestamp = now

        if delta > 0 {
            onVolumeUp?()
        } else {
            onVolumeDown?()
        }

        resetVolumeToBaseline()
    }

    private func resetVolumeToBaseline() {
        guard let slider = hiddenVolumeView?.subviews.compactMap({ $0 as? UISlider }).first else {
            lastVolume = AVAudioSession.sharedInstance().outputVolume
            return
        }
        let target = min(max(lastVolume, 0.15), 0.85)
        isResettingVolume = true
        slider.setValue(target, animated: false)
        lastVolume = target
    }

    private func attachHiddenVolumeViewIfNeeded() {
        guard hiddenVolumeView == nil else { return }
        guard let windowScene = UIApplication.shared.connectedScenes
            .compactMap({ $0 as? UIWindowScene })
            .first(where: { $0.activationState == .foregroundActive }),
              let window = windowScene.windows.first(where: { $0.isKeyWindow }) ?? windowScene.windows.first else {
            return
        }
        let volumeView = MPVolumeView(frame: CGRect(x: -1000, y: -1000, width: 1, height: 1))
        volumeView.alpha = 0.001
        volumeView.isUserInteractionEnabled = false
        window.addSubview(volumeView)
        hiddenVolumeView = volumeView
    }
}
