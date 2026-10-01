import SwiftUI
import UIKit
import WebKit

/// The SXSW clip on the About page's Press card, embedded as the website
/// embeds it: YouTube's player in an iframe with the same URL, attributes and
/// referrer policy. The frame is loaded from a page whose base URL is
/// flushes.app, so the player is told the same origin it is told on the site.
struct AboutPressVideo: UIViewRepresentable {
    private static let origin = URL(string: "https://flushes.app/about")!

    private static let html = """
    <!doctype html>
    <html>
    <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <style>html, body { margin: 0; height: 100%; background: transparent; } iframe { display: block; width: 100%; height: 100%; border: 0; }</style>
    </head>
    <body>
    <iframe src="https://www.youtube.com/embed/jjRCoDDqkfk?si=-_lgmX4CC5eMz8wt&amp;controls=0" title="YouTube video player" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>
    </body>
    </html>
    """

    func makeCoordinator() -> Coordinator {
        Coordinator()
    }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = .all
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.backgroundColor = .clear
        webView.scrollView.isScrollEnabled = false
        webView.uiDelegate = context.coordinator
        webView.loadHTMLString(Self.html, baseURL: Self.origin)
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {}

    /// Whatever the player opens in a new window (its title, the YouTube
    /// logo) goes to the browser, as a new tab would on the website.
    @MainActor
    final class Coordinator: NSObject, WKUIDelegate {
        func webView(
            _ webView: WKWebView,
            createWebViewWith configuration: WKWebViewConfiguration,
            for navigationAction: WKNavigationAction,
            windowFeatures: WKWindowFeatures
        ) -> WKWebView? {
            if let url = navigationAction.request.url {
                UIApplication.shared.open(url)
            }
            return nil
        }
    }
}
