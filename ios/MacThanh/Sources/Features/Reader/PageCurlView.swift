import SwiftUI
import UIKit

/// Imperative bridge so SwiftUI tap zones / volume buttons can drive the
/// `UIPageViewController` curl with the same animated transition as a swipe.
public final class PageCurlController {
    fileprivate var turnForward: (() -> Void)?
    fileprivate var turnBackward: (() -> Void)?

    public init() {}

    public func nextPage() { turnForward?() }
    public func previousPage() { turnBackward?() }
}

/// Native Apple Books-style page curl backed by `UIPageViewController`.
/// Pages are SwiftUI views hosted inside `UIHostingController`s so the curl
/// transition, shadows and rubber-banding are the real system implementation.
struct PageCurlView<Page: View>: UIViewControllerRepresentable {
    let pageCount: Int
    /// Changes whenever the rendered page content changes (chapter, font, size),
    /// so the hosting controllers are rebuilt instead of showing stale pages.
    let contentKey: String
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
        context.coordinator.reload(pageCount: pageCount, contentKey: contentKey, currentPage: currentPage, animated: false)
        return controller
    }

    func updateUIViewController(_ controller: UIPageViewController, context: Context) {
        context.coordinator.parent = self
        context.coordinator.attach(controller: self.controller)
        context.coordinator.reload(pageCount: pageCount, contentKey: contentKey, currentPage: currentPage, animated: false)
    }

    final class Coordinator: NSObject, UIPageViewControllerDataSource, UIPageViewControllerDelegate {
        var parent: PageCurlView
        weak var controller: UIPageViewController?
        private var renderedCount = -1
        private var renderedPage = -1
        private var renderedKey = ""

        init(_ parent: PageCurlView) {
            self.parent = parent
        }

        func attach(controller bridge: PageCurlController) {
            bridge.turnForward = { [weak self] in self?.step(by: 1) }
            bridge.turnBackward = { [weak self] in self?.step(by: -1) }
        }

        private func step(by delta: Int) {
            guard let controller else { return }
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
            let host = makeHostingController(for: target)
            renderedPage = target
            parent.currentPage = target
            controller.setViewControllers(
                [host],
                direction: delta > 0 ? .forward : .reverse,
                animated: true
            )
        }

        func makeHostingController(for index: Int) -> UIHostingController<Page> {
            let host = UIHostingController(rootView: parent.pageBuilder(index))
            host.view.backgroundColor = .clear
            host.view.tag = index + 1
            return host
        }

        func reload(pageCount: Int, contentKey: String, currentPage: Int, animated: Bool) {
            guard let controller else { return }
            let clamped = max(0, min(pageCount - 1, currentPage))
            if renderedCount == pageCount && renderedPage == clamped && renderedKey == contentKey {
                return
            }
            renderedCount = pageCount
            renderedPage = clamped
            renderedKey = contentKey
            let host = makeHostingController(for: clamped)
            controller.setViewControllers([host], direction: .forward, animated: animated)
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
            renderedPage = index
            if parent.currentPage != index {
                parent.currentPage = index
            }
        }
    }
}
