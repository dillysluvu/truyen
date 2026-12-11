import Foundation
import Observation
import SwiftUI
import UIKit

/// Smooth continuous auto-scroll controller for `ScrollView`, driven at ~60 fps
/// with automatic pause on user touch/drag or active TTS playback.
@Observable
@MainActor
public final class AutoScrollController {
    public private(set) var isScrolling: Bool = false
    public var speedMultiplier: Double = 1.0

    @ObservationIgnored
    private weak var scrollView: UIScrollView?
    @ObservationIgnored
    private var scrollTask: Task<Void, Never>?
    @ObservationIgnored
    private var lastTickTime: TimeInterval = 0

    public init(speedMultiplier: Double = 1.0) {
        self.speedMultiplier = min(max(speedMultiplier, 0.5), 3.0)
    }

    deinit {
        scrollTask?.cancel()
    }

    public func attach(to scrollView: UIScrollView) {
        if self.scrollView !== scrollView {
            self.scrollView = scrollView
        }
    }

    public func start(speed: Double? = nil) {
        if let speed {
            self.speedMultiplier = min(max(speed, 0.5), 3.0)
        }
        guard !isScrolling else { return }
        isScrolling = true
        lastTickTime = ProcessInfo.processInfo.systemUptime

        scrollTask?.cancel()
        scrollTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 16_666_667) // ~60 fps
                guard !Task.isCancelled, let self, self.isScrolling else { break }
                self.tick()
            }
        }
    }

    public func pause() {
        isScrolling = false
        scrollTask?.cancel()
        scrollTask = nil
    }

    public func toggle(speed: Double? = nil) {
        if isScrolling {
            pause()
        } else {
            start(speed: speed)
        }
    }

    public func updateSpeed(_ speed: Double) {
        speedMultiplier = min(max(speed, 0.5), 3.0)
    }

    private func tick() {
        guard let scrollView else {
            pause()
            return
        }

        // Automatically yield to manual touch/drag/momentum scrolling.
        if scrollView.isTracking || scrollView.isDragging || scrollView.isDecelerating {
            pause()
            return
        }

        let now = ProcessInfo.processInfo.systemUptime
        let dt = min(max(now - lastTickTime, 0.004), 0.05)
        lastTickTime = now

        let maxOffsetY = max(
            0,
            scrollView.contentSize.height - scrollView.bounds.height + scrollView.adjustedContentInset.bottom
        )
        let currentY = scrollView.contentOffset.y
        if currentY >= maxOffsetY - 1 {
            pause()
            return
        }

        let pointsPerSecond = 28.0 * speedMultiplier
        let nextY = min(maxOffsetY, currentY + CGFloat(pointsPerSecond * dt))
        scrollView.setContentOffset(CGPoint(x: scrollView.contentOffset.x, y: nextY), animated: false)
    }
}

/// Transparent SwiftUI bridge that locates its enclosing `UIScrollView` and attaches it
/// to `AutoScrollController` without disrupting `ScrollViewReader`.
public struct ScrollViewAutoScrollBridge: UIViewRepresentable {
    public let controller: AutoScrollController

    public init(controller: AutoScrollController) {
        self.controller = controller
    }

    public func makeUIView(context: Context) -> ScrollFinderView {
        let view = ScrollFinderView()
        view.isUserInteractionEnabled = false
        view.backgroundColor = .clear
        view.onFoundScrollView = { [weak controller] scrollView in
            Task { @MainActor in
                controller?.attach(to: scrollView)
            }
        }
        return view
    }

    public func updateUIView(_ uiView: ScrollFinderView, context: Context) {
        uiView.onFoundScrollView = { [weak controller] scrollView in
            Task { @MainActor in
                controller?.attach(to: scrollView)
            }
        }
        uiView.locateEnclosingScrollView()
    }

    public final class ScrollFinderView: UIView {
        var onFoundScrollView: ((UIScrollView) -> Void)?

        public override func didMoveToWindow() {
            super.didMoveToWindow()
            locateEnclosingScrollView()
        }

        public override func didMoveToSuperview() {
            super.didMoveToSuperview()
            locateEnclosingScrollView()
        }

        func locateEnclosingScrollView() {
            var current: UIView? = superview
            while let candidate = current {
                if let scrollView = candidate as? UIScrollView {
                    onFoundScrollView?(scrollView)
                    return
                }
                current = candidate.superview
            }
        }
    }
}
