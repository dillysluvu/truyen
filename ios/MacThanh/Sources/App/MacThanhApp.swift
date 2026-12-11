import SwiftData
import SwiftUI

@main
public struct MacThanhApp: App {
    @State private var environment = AppEnvironment()
    @Environment(\.scenePhase) private var scenePhase

    public init() {
        FontRegistrar.registerBundledFonts()
    }

    public var body: some Scene {
        WindowGroup {
            RootView()
                .environment(environment)
                .environment(environment.themeManager)
                .environment(environment.ttsController)
                .modelContainer(environment.modelContainer)
                .preferredColorScheme(environment.themeManager.colorScheme)
                .overlay {
                    BlueLightFilterOverlay(
                        intensityPercent: environment.themeManager.settings.blueLightFilter
                    )
                }
                .task {
                    await environment.bootstrap()
                }
                .onOpenURL { url in
                    Task {
                        await environment.handleIncomingURL(url)
                    }
                }
                .onChange(of: scenePhase) { _, newPhase in
                    Task {
                        switch newPhase {
                        case .active:
                            await environment.handleSceneDidBecomeActive()
                        case .background:
                            await environment.handleSceneDidEnterBackground()
                        case .inactive:
                            break
                        @unknown default:
                            break
                        }
                    }
                }
        }
    }
}
