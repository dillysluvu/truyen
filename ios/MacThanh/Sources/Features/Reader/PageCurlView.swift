import SwiftUI
import UIKit

/// Imperative bridge so SwiftUI tap zones / volume buttons can drive the
/// `UIPageViewController` curl with the same animated transition as a swipe.
public final class PageCurlController {
    fileprivate var turnForward: (() -> Void)?
    fileprivate var turnBackward: (() -> Void)?
    fileprivate var jumpToPage: ((Int) -> Void)?

    public init() {}

    public func nextPage() { turnForward?() }
    public func previousPage() { turnBackward?() }
    public func goToPage(_ page: Int) { jumpToPage?(page) }
}

/// Native Apple Books-style page curl backed by `UIPageViewController`.
/// Pages are SwiftUI views hosted inside `UIHostingController`s so the curl
/// transition, shadows and rubber-banding are the real system implementation.
struct PageCurlView<Page: View>: UIViewControllerRepresentable {
    let pageCount: Int
    /// Changes whenever the rendered page content changes (chapter, font, size, theme),
    /// so the hosting controllers are rebuilt instead of showing stale pages.
    let contentKey: String
    /// Changes when only highlighting changes (TTS sentence): refresh cached
    /// hosting controllers in place without rebuilding the page-curl stack.
    let highlightKey: String
    @Binding var currentPage: Int
    let controller: PageCurlController
    let onReachStart: () -> Void
    let onReachEnd: () -> Void
    let pageBuilder: (Int) -> Page

    func makeCoordinator() -> Coordinator {
        Coordinator(self)
    }

    func makeUIViewController(context: Context) -> UIPageViewController {
        let controller = UIPageViewController(
            transitionStyle: .pageCurl,
            navigationOrientation: .horizontal,
            options: [UIPageViewController.OptionsKey.spineLocation: UIPageViewController.SpineLocation.min.rawValue]
        )
        controller.dataSource = context.coordinator
        controller.delegate = context.coordinator
        controller.isDoubleSided = false
        controller.view.backgroundColor = .clear
        context.coordinator.controller = controller
        context.coordinator.attach(controller: self.controller)
        context.coordinator.reload(pageCount: pageCount, contentKey: contentKey, highlightKey: highlightKey, currentPage: currentPage, animated: false)
        context.coordinator.refreshHighlight(highlightKey)
        return controller
    }

    func updateUIViewController(_ controller: UIPageViewController, context: Context) {
        context.coordinator.parent = self
        context.coordinator.attach(controller: self.controller)
        context.coordinator.reload(pageCount: pageCount, contentKey: contentKey, highlightKey: highlightKey, currentPage: currentPage, animated: false)
        context.coordinator.refreshHighlight(highlightKey)
    }

    final class Coordinator: NSObject, UIPageViewControllerDataSource, UIPageViewControllerDelegate {
        var parent: PageCurlView
        weak var controller: UIPageViewController?
        private var renderedCount = -1
        private var renderedPage = -1
        private var renderedKey = ""
        private var renderedHighlightKey = ""
        private var hostingCache: [Int: UIHostingController<Page>] = [:]
        private var prewarmWorkItem: DispatchWorkItem?
        private var isTransitioning = false

        init(_ parent: PageCurlView) {
            self.parent = parent
        }

        deinit {
            prewarmWorkItem?.cancel()
        }

        func attach(controller bridge: PageCurlController) {
            bridge.turnForward = { [weak self] in self?.step(by: 1) }
            bridge.turnBackward = { [weak self] in self?.step(by: -1) }
            bridge.jumpToPage = { [weak self] page in self?.jump(to: page) }
        }

        private func step(by delta: Int) {
            guard !isTransitioning else { return }
            let current = renderedPage
            let target = current + delta
            if target < 0 {
                parent.onReachStart()
                return
            }
            if target >= parent.pageCount {
                parent.onReachEnd()
                return
            }
            turn(to: target, direction: delta > 0 ? .forward : .reverse)
        }

        private func jump(to page: Int) {
            guard !isTransitioning, page >= 0, page < parent.pageCount else { return }
            guard page != renderedPage else { return }
            turn(to: page, direction: page > renderedPage ? .forward : .reverse)
        }

        private func turn(to target: Int, direction: UIPageViewController.NavigationDirection) {
            guard let controller else { return }
            let host = makeHostingController(for: target)
            isTransitioning = true
            renderedPage = target
            if parent.currentPage != target {
                parent.currentPage = target
            }
            controller.setViewControllers(
                [host],
                direction: direction,
                animated: true,
                completion: { [weak self] _ in self?.isTransitioning = false }
            )
            schedulePrewarm(around: target, delay: 0.45)
        }

        func makeHostingController(for index: Int) -> UIHostingController<Page> {
            if let cached = hostingCache[index] {
                return cached
            }
            let host = UIHostingController(rootView: parent.pageBuilder(index))
            host.view.backgroundColor = .clear
            host.view.tag = index + 1
            // Page curl animates the page in 3D; rasterizing once avoids
            // re-compositing the full SwiftUI hierarchy on every curl frame.
            host.view.layer.shouldRasterize = true
            host.view.layer.rasterizationScale = UIScreen.main.scale
            hostingCache[index] = host
            return host
        }

        private func prewarmNeighbors(around page: Int) {
            for index in [page - 1, page + 1, page - 2, page + 2]
            where index >= 0 && index < parent.pageCount && hostingCache[index] == nil {
                let host = makeHostingController(for: index)
                if let bounds = controller?.view.bounds, bounds.width > 0, bounds.height > 0 {
                    host.view.frame = bounds
                    host.view.layoutIfNeeded()
                }
                _ = host.view
            }
            hostingCache = hostingCache.filter { abs($0.key - page) <= 2 }
        }

        private func schedulePrewarm(around page: Int, delay: TimeInterval) {
            prewarmWorkItem?.cancel()
            let key = renderedKey
            let count = renderedCount
            let work = DispatchWorkItem { [weak self] in
                guard let self,
                      self.renderedKey == key,
                      self.renderedCount == count,
                      self.renderedPage == page else { return }
                self.prewarmNeighbors(around: page)
            }
            prewarmWorkItem = work
            DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
        }

        func reload(pageCount: Int, contentKey: String, highlightKey: String, currentPage: Int, animated: Bool) {
            guard let controller else { return }
            let clamped = max(0, min(pageCount - 1, currentPage))
            let contentChanged = renderedCount != pageCount || renderedKey != contentKey
            if !contentChanged && renderedPage == clamped {
                return
            }
            let previousPage = renderedPage
            renderedCount = pageCount
            renderedPage = clamped
            if contentChanged {
                renderedKey = contentKey
                renderedHighlightKey = highlightKey
                hostingCache.removeAll()
            }
            let host = makeHostingController(for: clamped)
            let direction: UIPageViewController.NavigationDirection = clamped >= previousPage ? .forward : .reverse
            if contentChanged { isTransitioning = false }
            controller.setViewControllers([host], direction: direction, animated: animated)
            schedulePrewarm(around: clamped, delay: 0.12)
        }

        func refreshHighlight(_ highlightKey: String) {
            guard renderedHighlightKey != highlightKey else { return }
            renderedHighlightKey = highlightKey
            guard !hostingCache.isEmpty else { return }
            for (index, host) in hostingCache {
                host.rootView = parent.pageBuilder(index)
            }
        }

        func pageViewController(
            _ pageViewController: UIPageViewController,
            viewControllerBefore viewController: UIViewController
        ) -> UIViewController? {
            let index = viewController.view.tag - 1
            guard index > 0 else { return nil }
            return makeHostingController(for: index - 1)
        }

        func pageViewController(
            _ pageViewController: UIPageViewController,
            viewControllerAfter viewController: UIViewController
        ) -> UIViewController? {
            let index = viewController.view.tag - 1
            guard index + 1 < parent.pageCount else { return nil }
            return makeHostingController(for: index + 1)
        }

        func pageViewController(
            _ pageViewController: UIPageViewController,
            didFinishAnimating finished: Bool,
            previousViewControllers: [UIViewController],
            transitionCompleted completed: Bool
        ) {
            guard completed,
                  let visible = pageViewController.viewControllers?.first else { return }
            let index = visible.view.tag - 1
            isTransitioning = false
            renderedPage = index
            if parent.currentPage != index {
                parent.currentPage = index
            }
            prewarmWorkItem?.cancel()
            prewarmNeighbors(around: index)
        }
    }
}
