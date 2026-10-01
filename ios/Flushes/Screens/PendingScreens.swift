import SwiftUI

// TEMPORARY. Placeholders for screens still being written, so the rest of the
// app can be compiled in CI. Deleted in the commit that adds the real ones.

struct ProfileScreen: View {
    init(identifier: String) {}
    var body: some View { Text("Profile") }
}

struct StatsScreen: View {
    var body: some View { Text("Stats") }
}

struct AboutScreen: View {
    var body: some View { Text("About") }
}

struct DonateScreen: View {
    var body: some View { Text("Donate") }
}

struct FeedbackScreen: View {
    var body: some View { Text("Feedback") }
}

struct FeedbackThreadScreen: View {
    init(handle: String, rkey: String) {}
    var body: some View { Text("Feedback thread") }
}

struct AdminScreen: View {
    var body: some View { Text("Admin") }
}

struct SearchScreen: View {
    var body: some View { Text("Search") }
}

struct LoginSheet: View {
    var body: some View { Text("Sign in") }
}

struct FlushPermalinkScreen: View {
    init(handle: String, rkey: String) {}
    var body: some View { Text("Flush") }
}
