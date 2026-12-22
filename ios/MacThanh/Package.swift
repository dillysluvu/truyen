// swift-tools-version: 6.0
//
// SwiftPM manifest for building Mặc Thanh on Linux with xtool.
// The XcodeGen project (project.yml) remains the source of truth for Xcode
// builds; this manifest mirrors the same targets so `xtool dev build` can
// produce an unsigned .ipa without a Mac.

import PackageDescription

let package = Package(
    name: "MacThanh",
    platforms: [
        .iOS(.v17),
    ],
    products: [
        // Main application target.
        .library(
            name: "MacThanh",
            targets: ["MacThanh"]
        ),
        // Widget + Live Activity extension.
        .library(
            name: "MacThanhWidgets",
            targets: ["MacThanhWidgets"]
        ),
        // Share Sheet import extension.
        .library(
            name: "MacThanhShareExtension",
            targets: ["MacThanhShareExtension"]
        ),
    ],
    dependencies: [
        .package(url: "https://github.com/weichsel/ZIPFoundation.git", from: "0.9.19"),
    ],
    targets: [
        .target(
            name: "MacThanh",
            dependencies: [
                .product(name: "ZIPFoundation", package: "ZIPFoundation"),
            ],
            path: "Sources"
        ),
        // Extensions compile the shared model files directly (symlinked into
        // xtool-src/) because XcodeGen puts them in the same module.
        .target(
            name: "MacThanhWidgets",
            path: "xtool-src/Widgets"
        ),
        .target(
            name: "MacThanhShareExtension",
            path: "xtool-src/ShareExtension"
        ),
    ],
    // The Xcode project builds with SWIFT_VERSION 5.10; SwiftPM defaults to
    // Swift 6 strict concurrency when tools-version is 6.0.
    swiftLanguageModes: [.v5]
)
