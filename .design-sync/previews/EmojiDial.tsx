import { useState, type ReactNode } from 'react';
import { EmojiDial } from 'im-flushing';

// The head of FLUSH_EMOJIS with its real spoken names from
// src/lib/flush-emoji.ts — a dial whose only content is emoji has the glyph
// as its accessible name unless the labels say otherwise, so these are load
// bearing rather than decoration.
const EMOJIS = ['🚽', '🧻', '💩', '💨', '🚾', '🧼', '🪠', '🚻', '💧', '💦', '😌', '😣'] as const;

const LABELS: Record<string, string> = {
  '🚽': 'Toilet',
  '🧻': 'Toilet paper',
  '💩': 'Poo',
  '💨': 'Gust of wind',
  '🚾': 'Water closet sign',
  '🧼': 'Soap',
  '🪠': 'Plunger',
  '🚻': 'Restroom sign',
  '💧': 'Droplet',
  '💦': 'Splashing droplets',
  '😌': 'Relieved face',
  '😣': 'Persevering face',
};

/**
 * The dial draws a disc far larger than its own box and deliberately does NOT
 * clip it — EmojiDial.module.css says so outright: "Whatever wraps this owns
 * the clip instead, and does it at a rounded corner." Unclipped, the card
 * shows a huge pale disc with a thin arc of emoji along the top, which is the
 * component working correctly and looking nothing like itself.
 *
 * This is ComposeFlushModal's own .emojiDial wrapper, same tokens: the clip,
 * the recessed well it sits in, and the phone width the composer gives it.
 */
const Sheet = ({ children }: { children: ReactNode }) => (
  <div style={{ width: 380, maxWidth: '100%', margin: '0 auto' }}>
    <div
      style={{
        overflow: 'hidden',
        padding: 'var(--space-2) var(--space-2) var(--space-3)',
        borderRadius: 'var(--r-lg)',
        backgroundColor: 'var(--sky-softer)',
        boxShadow: 'inset 0 2px 0 var(--shadow-tint)',
      }}
    >
      {children}
    </div>
  </div>
);

/**
 * The composer's dial. Controlled — it never picks its own value — so the
 * state lives out here, which is also how ComposeFlushModal drives it.
 */
export const Composing = () => {
  const [value, setValue] = useState<string>('🚽');
  return (
    <Sheet>
      <EmojiDial
        emojis={EMOJIS}
        labels={LABELS}
        value={value}
        onChange={setValue}
        label="Pick an emoji for your flush"
      />
    </Sheet>
  );
};

/** Turned off the default — the lens sitting on a glyph further round the rim. */
export const TurnedToSoap = () => {
  const [value, setValue] = useState<string>('🧼');
  return (
    <Sheet>
      <EmojiDial
        emojis={EMOJIS}
        labels={LABELS}
        value={value}
        onChange={setValue}
        label="Pick an emoji for your flush"
      />
    </Sheet>
  );
};

/**
 * The reaction dial: same component, second job. `onCommit` is what makes it
 * aim-then-press rather than select-on-turn, and `activeEmoji` marks the
 * viewer's existing reaction as it passes under the lens.
 */
export const Reacting = () => {
  const [value, setValue] = useState<string>('💧');
  return (
    <Sheet>
      <EmojiDial
        emojis={EMOJIS}
        labels={LABELS}
        value={value}
        onChange={setValue}
        onCommit={() => {}}
        activeEmoji="🧻"
        label="React to this flush"
      />
    </Sheet>
  );
};

/** Inert — a signed-out viewer, or a row whose record does not exist yet. */
export const Disabled = () => (
  <Sheet>
    <EmojiDial
      emojis={EMOJIS}
      labels={LABELS}
      value="🚽"
      onChange={() => {}}
      label="Pick an emoji for your flush"
      disabled
    />
  </Sheet>
);
