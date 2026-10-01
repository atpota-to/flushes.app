// swift-tools-version: 5.9

import PackageDescription

// FlushesKit is everything in the iOS app that is not a view: the records,
// the rules about them, and the clients that read and write them. It has no
// UIKit or SwiftUI in it, which is what lets `swift test` run it on Linux as
// well as in Xcode.
//
// The one platform difference is CryptoKit. Apple platforms have it; Linux
// does not, and swift-crypto is Apple's API-compatible implementation of the
// same thing. The dependency is declared only when this manifest is evaluated
// on Linux, so the app's Xcode build never resolves or fetches it.

#if os(Linux)
let cryptoPackages: [Package.Dependency] = [
    .package(url: "https://github.com/apple/swift-crypto.git", from: "3.0.0"),
]
let cryptoProducts: [Target.Dependency] = [
    .product(name: "Crypto", package: "swift-crypto"),
]
#else
let cryptoPackages: [Package.Dependency] = []
let cryptoProducts: [Target.Dependency] = []
#endif

let package = Package(
    name: "FlushesKit",
    platforms: [
        .iOS(.v17),
        .macOS(.v14),
    ],
    products: [
        .library(name: "FlushesKit", targets: ["FlushesKit"]),
    ],
    dependencies: cryptoPackages,
    targets: [
        .target(
            name: "FlushesKit",
            dependencies: cryptoProducts
        ),
        .testTarget(
            name: "FlushesKitTests",
            dependencies: ["FlushesKit"],
            resources: [.copy("Fixtures")]
        ),
    ]
)
