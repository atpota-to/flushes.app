import SwiftUI

// TEMPORARY. Placeholders for screens still being written, so the rest of the
// app can be compiled in CI. Deleted in the commit that adds the real ones.

struct ProfileScreen: View {
    init(identifier: String) {}
    var body: some View { Text("Profile") }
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



