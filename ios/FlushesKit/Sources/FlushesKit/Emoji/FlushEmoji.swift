/// The flush emoji palette, mirrored from `src/lib/flush-emoji.ts`.
///
/// One list serves three jobs, as it does on the website: the order the
/// picker shows, the write-time allowlist, and the read-time filter. Records
/// carry the glyph itself, never an index, so reordering this changes what the
/// picker looks like and nothing else.
public enum FlushEmoji {
    /// In the order the dial is wound in, grouped so that turning it a little
    /// lands somewhere related.
    public static let all: [String] = [
        // The room and what is in it.
        "🚽", "🧻", "💩", "💨", "🚾", "🧼", "🪠", "🚻", "🫧",
        // Signage, and reasons to keep the door shut.
        "📵", "🆘", "☣️", "🦠",
        // Fluids, and one that is not.
        "🩸", "💧", "💦", "💥",
        // How it is going.
        "😌", "😣", "🤢", "🤮", "🥴", "😮‍💨", "😳", "😵",
        "🥵", "🥶", "🫨", "🫩", "🫪", "🫡", "🤠", "😶‍🌫️",
        // What you took in with you.
        "🌾", "🍦", "☕️", "🫐", "🍑", "🍌", "📱", "📖", "💭",
        // Numbers, then round things.
        "1️⃣", "2️⃣", "🟡", "🟤", "🌝", "🌚", "🌞",
        // Flags.
        "🏳️‍⚧️", "⚧️", "🏳️‍🌈", "🏳️",
    ]

    /// What a missing or unrecognised stored emoji is drawn as.
    public static let `default` = "🚽"

    private static let allowed = Set(all)

    /// Compared as exact Unicode scalar sequences, the way a JS `Set.has`
    /// compares strings. Swift's `String ==` uses canonical equivalence, which
    /// is not what the allowlist means.
    public static func isAllowed(_ emoji: String) -> Bool {
        allowedScalars.contains(scalarKey(emoji))
    }

    private static let allowedScalars: Set<[UInt32]> = Set(all.map(scalarKey))

    static func scalarKey(_ string: String) -> [UInt32] { string.unicodeScalars.map(\.value) }

    /// Narrow an untrusted value to a palette emoji, falling back to the default.
    public static func narrow(_ value: String?) -> String {
        guard let value, isAllowed(value) else { return `default` }
        return value
    }

    /// Where the composer's picker should open. Never the default on purpose:
    /// whatever the picker opens on is what a flush gets unless somebody changes
    /// it, and always opening on 🚽 skewed the whole feed to toilets.
    public static func random(from pool: [String] = all) -> String {
        pool.randomElement() ?? `default`
    }

    /// Spoken names. A button whose only content is a glyph would otherwise be
    /// announced as whatever the system's emoji dictionary happens to call it.
    public static let labels: [String: String] = [
        "🚽": "Toilet",
        "🧻": "Toilet paper",
        "💩": "Poo",
        "💨": "Gust of wind",
        "🚾": "Water closet sign",
        "🧼": "Soap",
        "🪠": "Plunger",
        "🚻": "Restroom sign",
        "🩸": "Drop of blood",
        "💧": "Droplet",
        "💦": "Splashing droplets",
        "😌": "Relieved face",
        "😣": "Persevering face",
        "🤢": "Nauseated face",
        "🤮": "Face vomiting",
        "🥴": "Woozy face",
        "😮‍💨": "Face exhaling",
        "😳": "Flushed face",
        "😵": "Knocked out face",
        "🌾": "Sheaf of rice",
        "🍦": "Soft serve ice cream",
        "📱": "Mobile phone",
        "📖": "Open book",
        "💭": "Thought bubble",
        "1️⃣": "Number one",
        "2️⃣": "Number two",
        "🟡": "Yellow circle",
        "🟤": "Brown circle",
        "🏳️‍⚧️": "Transgender flag",
        "⚧️": "Transgender symbol",
        "🫧": "Bubbles",
        "📵": "No mobile phones",
        "🆘": "SOS button",
        "☣️": "Biohazard",
        "🦠": "Microbe",
        "💥": "Collision",
        "🥵": "Hot face",
        "🥶": "Cold face",
        "🫨": "Shaking face",
        "🫩": "Face with bags under eyes",
        "🫪": "Distorted face",
        "🫡": "Saluting face",
        "🤠": "Cowboy hat face",
        "😶‍🌫️": "Face in clouds",
        "☕️": "Hot beverage",
        "🫐": "Blueberries",
        "🍑": "Peach",
        "🍌": "Banana",
        "🌝": "Full moon face",
        "🌚": "New moon face",
        "🌞": "Sun with face",
        "🏳️‍🌈": "Rainbow flag",
        "🏳️": "White flag",
    ]

    public static func label(for emoji: String) -> String {
        labels[emoji] ?? ReactionEmoji.labels[emoji] ?? emoji
    }
}

/// The reaction palette, mirrored from `src/lib/reaction-emoji.ts`.
///
/// What may be *picked* is exactly the flush palette. What may be *drawn* is
/// that plus two glyphs retired from the picker, because narrowing a read
/// filter would hide every record already written with them.
public enum ReactionEmoji {
    /// Retired from every picker, still rendered on sight and still removable.
    public static let retired: [String] = ["🎉", "💯"]

    /// What a picker may offer.
    public static let offered: [String] = FlushEmoji.all

    /// What a stored reaction may be drawn as.
    public static let renderable: [String] = FlushEmoji.all + retired

    /// What the picker shows before anyone asks for more. Membership only; the
    /// collapsed reel is shown in palette order.
    public static let quick: [String] = ["🚽", "🧻", "💩", "💨", "😌", "🤢", "😳", "🫡"]

    public static let `default` = "🚽"

    private static let renderableScalars: Set<[UInt32]> = Set(renderable.map(FlushEmoji.scalarKey))

    /// The read filter, and the permissive one.
    public static func isRenderable(_ emoji: String) -> Bool {
        renderableScalars.contains(FlushEmoji.scalarKey(emoji))
    }

    /// The write filter, and the narrow one.
    public static func isOffered(_ emoji: String) -> Bool {
        FlushEmoji.isAllowed(emoji)
    }

    /// Narrow an untrusted value to a renderable reaction, else the default.
    public static func narrow(_ value: String?) -> String {
        guard let value, isRenderable(value) else { return `default` }
        return value
    }

    public static let labels: [String: String] = FlushEmoji.labels.merging(
        ["🎉": "Party popper", "💯": "Hundred points"],
        uniquingKeysWith: { first, _ in first }
    )
}
