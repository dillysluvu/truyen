import Foundation
import Observation
import SwiftUI

public extension ReaderThemePalette {
    /// Resolves the `ReaderThemePalette` corresponding to a `ReaderThemeId`.
    static func palette(for themeId: ReaderThemeId) -> ReaderThemePalette {
        ThemeTokens.palette(forRawId: themeId.rawValue)
    }
}

/// Centralized, observable theme and typography state for Mặc Thanh.
@Observable
@MainActor
public final class ThemeManager {
    public private(set) var settings: ReaderSettings
    public private(set) var activePalette: ReaderThemePalette

    @ObservationIgnored
    private var persistTask: Task<Void, Never>?

    public init(settings: ReaderSettings? = nil) {
        var initial = settings ?? .default
        if settings == nil {
            initial.theme = .warmLight
        }
        self.settings = initial
        self.activePalette = ReaderThemePalette.palette(for: initial.theme)
    }

    public var colorScheme: ColorScheme {
        activePalette.colorScheme
    }

    public var allPalettes: [ReaderThemePalette] {
        ThemeTokens.allPalettes
    }

    /// Loads persisted `ReaderSettings` from the library store and updates active palette.
    public func load(from store: LibraryStoring) async {
        do {
            let loaded = try await store.loadReaderSettings()
            applySettings(loaded)
        } catch {
            // Keep default settings if store has not been initialized yet.
        }
    }

    /// Replaces current settings immediately and updates the derived palette.
    public func applySettings(_ newSettings: ReaderSettings) {
        var sanitized = newSettings
        sanitized.tts.voiceId = VietnameseNeuralVoices.resolveSupportedVoiceId(newSettings.tts.voiceId)
        sanitized.fontSize = min(max(sanitized.fontSize, 14), 32)
        sanitized.lineHeight = min(max(sanitized.lineHeight, 1.4), 2.4)
        sanitized.paragraphSpacing = min(max(sanitized.paragraphSpacing, 0.6), 2.2)
        sanitized.pageMargin = min(max(sanitized.pageMargin, 12), 48)
        sanitized.blueLightFilter = min(max(sanitized.blueLightFilter, 0), 40)
        self.settings = sanitized
        self.activePalette = ReaderThemePalette.palette(for: sanitized.theme)
    }

    /// Mutates settings, refreshes `updatedAt`, and optionally debounces persistence to `LibraryStoring`.
    public func update(
        persistTo store: LibraryStoring? = nil,
        debounceMilliseconds: UInt64 = 180,
        _ mutate: (inout ReaderSettings) -> Void
    ) {
        var draft = settings
        mutate(&draft)
        draft.updatedAt = EpochMillis.now()
        applySettings(draft)

        guard let store else { return }
        schedulePersist(to: store, debounceMilliseconds: debounceMilliseconds)
    }

    /// Persists the current settings immediately without debounce.
    public func saveNow(to store: LibraryStoring) async {
        persistTask?.cancel()
        persistTask = nil
        do {
            try await store.saveReaderSettings(settings)
        } catch {
            // Persistence errors are surfaced on explicit settings actions if needed.
        }
    }

    private func schedulePersist(to store: LibraryStoring, debounceMilliseconds: UInt64) {
        persistTask?.cancel()
        let snapshot = settings
        persistTask = Task { [weak self] in
            if debounceMilliseconds > 0 {
                try? await Task.sleep(nanoseconds: debounceMilliseconds * 1_000_000)
            }
            guard !Task.isCancelled else { return }
            try? await store.saveReaderSettings(snapshot)
            await MainActor.run {
                if self?.settings.updatedAt == snapshot.updatedAt {
                    self?.persistTask = nil
                }
            }
        }
    }
}
