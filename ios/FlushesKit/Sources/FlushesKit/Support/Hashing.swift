/// The one hash the website uses for every "scatter this, but the same way
/// every time" decision: FNV-1a over UTF-16 code units, finished with the first
/// half of lowbias32 to mix the low bits that FNV leaves under-mixed.
///
/// It runs over UTF-16 units and not over Swift characters because it has to
/// agree with `charCodeAt` in `src/lib/emoji-tone.ts` and
/// `src/lib/sticker-placement.ts`: a flush wears the same tile colour and the
/// same sticker slot on the site and in the app.
enum Hashing {
    static func mixedFNV1a(_ key: String) -> UInt32 {
        var h: UInt32 = 0x811C_9DC5
        for unit in key.utf16 {
            h ^= UInt32(unit)
            h = h &* 0x0100_0193
        }
        h ^= h >> 16
        h = h &* 0x7FEB_352D
        h ^= h >> 15
        return h
    }
}

/// Which of the six emoji-well fills a row wears. See `src/lib/emoji-tone.ts`:
/// hashing the row's identity keeps its colour stable as live rows arrive
/// above it, where cycling by position re-coloured the whole column.
public enum EmojiTone {
    public static let count = 6

    public static func tone(for key: String) -> Int {
        Int(Hashing.mixedFNV1a(key) % UInt32(count))
    }
}
