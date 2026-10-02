# Flushes for iOS

A native SwiftUI port of flushes.app. It talks to the same services the
website does: the flushes.app API for the feed, counts and stats, people's own
servers (PDSes) for every write, Jetstream for the live feed, and the public
Bluesky AppView for profiles and handle search.

## Layout

```
ios/
  Flushes.xcodeproj    the app project (Xcode 26 or later)
  Config/Info.plist    the keys the build settings cannot express
  Flushes/             the app target, a synchronized folder: any .swift file
                       added under it is compiled without editing the project
    AppIcon.icon       the app icon, made by Scripts/generate-app-icon.mjs
    App/               the app entry point, tab shell, and shared models
    Components/        views used on more than one screen
    Design/            colours, type, buttons and decoration (from globals.css)
    Intents/           App Intents for Shortcuts and Siri
    Screens/           one folder per screen
    Support/           Keychain, the web authentication sheet, haptics, sound
  FlushesKit/          a Swift package with everything that is not a view
  Scripts/             the app icon generator
```

FlushesKit holds the records, the rules about them (content filter, rate
limit, achievements, charts, thread order, preferences merge and so on), the
API and identity clients, the atproto OAuth client, and the store that keeps
reaction and reply state for every screen. It has no UIKit or
SwiftUI in it, so its tests run with `swift test` on macOS and on Linux. Each
file names the website module it was ported from.

## Building

1. Open `ios/Flushes.xcodeproj` in Xcode 26 or later.
2. Pick your team under Signing & Capabilities for the Flushes target. The
   bundle identifier is `app.flushes.ios`; change it if that one is taken in
   your account. Nothing else depends on it.
3. Run on an iOS 17 or later simulator or device.

No extra capabilities or entitlements are needed. App Intents need none, and
the Keychain item lives in the app's default access group.

### Liquid Glass

Built with Xcode 26 (the iOS 26 SDK), the tab bar, navigation bars and
toolbar buttons are the system's Liquid Glass versions on iOS 26 devices.
The app follows Apple's
[adoption guide](https://developer.apple.com/documentation/technologyoverviews/adopting-liquid-glass)
for its navigation:

- Search is the system search tab (`Tab(role: .search)`), so iOS 26 sets it
  apart at the trailing end of the tab bar and puts its field there.
- The tab bar shrinks while you scroll down a list and returns when you
  scroll up (`tabBarMinimizeBehavior(.onScrollDown)`).
- On iPad the tabs can turn into a sidebar (`.sidebarAdaptable`).
- No screen paints its own background behind the bars, and toolbar buttons
  are hidden by removing the item rather than emptying it.
- Sheets take the system's shape. A flush's sheet, which opens at half
  height, also takes the system's glass background and turns opaque when
  pulled up. Sheets that only open at full height (the composer, editing a
  flush, sign-in) keep the app's panel colour, since the system's opaque
  background there would not match the app's dark theme.
- Close buttons in sheet headers are the glass button style
  (`.buttonStyle(.glass)`) in a circle.
- The app icon is an Icon Composer file, so iOS 26 lights it as glass and
  makes its dark, clear and tinted versions (see below).

Because of the icon file and the glass button style, the project needs
Xcode 26. On older devices, iOS 17 gets the earlier tab bar and iOS 18
shows Search as an ordinary tab with its field at the top; sheets and close
buttons on both look as they did before iOS 26.

### App icon

`Flushes/AppIcon.icon` is an Icon Composer file: the brand blue as the
background fill, and the roll from `public/flushes-logo-tp.png` as one glass
layer above it. For dark appearance the file asks for the system's dark
background as the fill. Xcode builds the dark and tinted versions, and the
flat icons for iOS 17 and 18, from the same file. To regenerate it from the
website's art:

```sh
# from the repository root
npm i --no-save sharp && node ios/Scripts/generate-app-icon.mjs
```

Apple does not document the file's `icon.json` format, so the script writes
the keys Icon Composer itself writes. To change how the glass looks, open the
file in Icon Composer (Xcode > Open Developer Tool) rather than editing the
JSON.

### Before sign-in can work

Sign-in is atproto OAuth with the app as a native public client. Its client
ID is `https://flushes.app/oauth-client-metadata-ios.json`, a route added to
the website in this same change (`src/app/oauth-client-metadata-ios.json/`).
Authorization servers fetch that document during sign-in, so **the website
has to be deployed with the new route before the app can sign anybody in.**
Until then the person's server cannot read the app's client metadata and
will refuse to start the sign-in.

The redirect URI is `app.flushes:/oauth/callback` (the reverse of the
`flushes.app` domain, as atproto requires for native clients). The app does
not register that scheme in Info.plist: `ASWebAuthenticationSession` catches
the callback itself.

What the app keeps: the session (tokens and the DPoP key) in the Keychain,
readable after first unlock and never synced off the device; settings and the
recent-accounts list in UserDefaults.

## Tests

```sh
swift test --package-path ios/FlushesKit
```

Most tests compare the Swift port against fixtures produced by running the
website's own TypeScript modules, so "behaves like the website" is checked
rather than assumed:

```sh
# from the repository root, after npm ci
npx rolldown ios/FlushesKit/Scripts/oracle.ts --format cjs --platform node -o /tmp/oracle.cjs
TZ=UTC node /tmp/oracle.cjs > ios/FlushesKit/Tests/FlushesKitTests/Fixtures/oracle.json

npx rolldown src/lib/content-filter.ts --format cjs --platform node -o /tmp/content-filter.cjs
node ios/FlushesKit/Scripts/generate-content-filter-fixtures.cjs /tmp/content-filter.cjs

# when package.json moves obscenity to a new version
node ios/FlushesKit/Scripts/generate-obscenity-data.cjs
```

Regenerate the fixtures whenever the corresponding website module changes,
and fix whichever side is wrong.

`LiveNetworkTests` talk to the real services (the flushes.app API, the AppView,
PLC, Bluesky's authorization server) and are skipped unless
`FLUSHES_LIVE_TESTS=1` is set.

The `iOS` GitHub Actions workflow runs the package tests on Linux and macOS,
builds the app, then installs it on a simulator, opens each screen through
its `flushes://` link and uploads a screenshot of each
(`ios/Scripts/simulator-screenshots.sh`), on every push that touches `ios/`.

## Shortcuts and Siri

The app registers these actions with the Shortcuts app and these phrases with
Siri. No setup is needed beyond installing and signing in.

| Action | Siri phrases (examples) |
| --- | --- |
| Post a Flush (status and emoji optional) | "Flush in Flushes", "Post a 💩 flush in Flushes" |
| Open the Composer | "Compose a flush in Flushes" |
| Get My Flush Stats | "My Flushes stats", "What's my Flushes streak" |
| Get Flushes Stats | "How many flushes on Flushes" |
| Get Latest Flushes | "Who is flushing on Flushes" |
| Open Flushes (feed, stats, profile, search, settings, feedback, donate, about) | "Open stats in Flushes" |

Post a Flush makes the same checks as the composer: the 59-character limit,
the content filter, and two flushes per half hour. Because a flush is public,
it asks for Face ID, Touch ID or the passcode when run on a locked phone. For
the website's NFC-tag idea, make a personal automation in the Shortcuts app
for the tag and give it the Post a Flush action.

Home-screen quick actions mirror the web manifest's shortcuts: New flush and
Stats.

## Links into the app

`flushes://` URLs open the matching screen: `flushes://compose`,
`flushes://stats`, `flushes://search`, `flushes://me`, `flushes://profile/<handle>`,
`flushes://flush/<handle>/<rkey>`, `flushes://feedback`,
`flushes://settings`, `flushes://donate`, `flushes://about`. The router also
understands `https://flushes.app/...` paths, though the app does not claim
those links (that would need an associated-domains entitlement and an
`apple-app-site-association` file on the site).

## Where the app differs from the website

- Swiping a feed row uses the system's swipe actions rather than the site's
  custom drag. Left and right still leave the two emoji chosen in Settings,
  and swiping to the one you already left takes it back.
- The reaction count is kept as "everyone but you" plus "what you believe
  your reaction is", in one store shared by every screen, instead of the
  website's per-component delta. The numbers shown are meant to be the same.
- Settings copy says "this device" and "app" where the website says "browser"
  and "website", because the sentence is about where settings are kept.
- The waterline behind the screens stays at its resting level instead of
  rising as you scroll, and does not ripple under a finger.
- The website's small per-glyph emoji alignment tweak (`emoji-lift`) is not
  ported; iOS renders emoji with its own metrics.
- The theme is light or dark, defaulting to light, as on the website. It does
  not follow the system appearance.
- There is a More tab (About, Shortcuts & Siri, Feedback, Donate, Settings,
  Admin for the site's own account) in place of the website's menu and
  footer, and a Shortcuts & Siri screen in place of the `/shortcut` page.
- Search uses the system search field rather than the website's own pill
  field.
- On iOS 26 a flush's sheet has the system's glass background at half
  height rather than the website's panel colour.
- Hover-only details (chart tooltips, cell titles) are not ported; the
  VoiceOver descriptions carry the same information. Desktop two-column
  layouts are a single column.
- Pull to refresh is added on the feed, stats, profile, feedback board and a
  flush's own page, as the app's equivalent of reloading.
- A flush's own page has edit and delete for its author, which the website's
  page does not.
- Clearing a feedback vote that fails to save leaves the count alone. On the
  website the count moves anyway.
- Editing the feedback space from Admin keeps its original creation date;
  the website's admin panel gives it a new one.
- When the public index is down, the app keeps what it already shows rather
  than replacing it with the outage's empty answer, and a flush's own page
  says that some reactions or replies may be missing, as the website does.

## Not verified here

The app compiles in CI with Xcode 26, the package's tests pass there and
on Linux, and the workflow opens each screen in the simulator and keeps
screenshots as an artifact. Nobody has yet used it by hand on a device, so
these still need a person to check:

- Signing in end to end, which also needs the website route deployed.
- The press video on About, which embeds YouTube's player in a web view.
- Siri phrases and the Shortcuts actions on a real device.
- Layout on small phones and on iPad.
- The app icon's dark, clear and tinted looks. CI shows the light icon on
  the simulator's home screen, but the simulator kept light icons for every
  app when switched to dark appearance.

