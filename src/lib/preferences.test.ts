import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PREFERENCES,
  DEFAULT_SWIPE_LEFT,
  DEFAULT_SWIPE_RIGHT,
  newerPreferences,
  parsePreferences,
  preferencesEqual,
  preferencesToRecord,
  visibleFlushEmojis,
  visibleReactionEmojis,
  type Preferences,
} from './preferences';
import { FLUSH_EMOJIS } from './flush-emoji';
import { REACTION_EMOJIS } from './reaction-emoji';

const withPrefs = (patch: Partial<Preferences>): Preferences => ({
  ...DEFAULT_PREFERENCES,
  ...patch,
});

describe('parsePreferences', () => {
  it('reads a record this app wrote', () => {
    const original = withPrefs({
      hiddenFlushEmojis: ['💩', '🤮'],
      hiddenReactionEmojis: ['🫧'],
      randomizeFlushEmoji: false,
      randomizeReactionEmoji: true,
      swipeLeftEmoji: '🍦',
      swipeRightEmoji: '🚾',
      theme: 'dark',
      sound: true,
      updatedAt: '2026-08-05T12:00:00.000Z',
    });

    expect(parsePreferences(preferencesToRecord(original, original.updatedAt))).toEqual(
      original,
    );
  });

  it('migrates a swipe set to a retired reaction back to the default', () => {
    // 🎉 and 💯 were offered until they were retired from the picker, and these
    // two settings are a write path: whatever is stored here is what a swipe
    // posts as a new reaction. Somebody who set one before the retirement must
    // stop minting them, and must do so on read — there is no migration pass
    // over everybody's repo, and there does not need to be one.
    const stale = parsePreferences(
      preferencesToRecord(
        withPrefs({ swipeLeftEmoji: '🎉', swipeRightEmoji: '💯' }),
        '2026-08-05T12:00:00.000Z',
      ),
    );

    expect(stale.swipeLeftEmoji).toBe(DEFAULT_PREFERENCES.swipeLeftEmoji);
    expect(stale.swipeRightEmoji).toBe(DEFAULT_PREFERENCES.swipeRightEmoji);
  });

  it('drops a retired reaction from the hidden list', () => {
    // Hiding is a statement about the picker, and the picker no longer offers
    // these. Keeping them would leave a settings record carrying rows that
    // nothing renders and that no toggle could ever turn back on.
    const stale = parsePreferences(
      preferencesToRecord(
        withPrefs({ hiddenReactionEmojis: ['🎉', '💯', '🫧'] }),
        '2026-08-05T12:00:00.000Z',
      ),
    );

    expect(stale.hiddenReactionEmojis).toEqual(['🫧']);
  });

  it('falls back to the defaults for anything that is not a record', () => {
    for (const value of [null, undefined, 'settings', 42, []]) {
      expect(parsePreferences(value)).toEqual(DEFAULT_PREFERENCES);
    }
  });

  it('keeps the good fields when one is wrong', () => {
    // A record is not condemned for a bad field: dropping it would silently
    // discard the settings that were fine because one was not.
    const parsed = parsePreferences({
      randomizeFlushEmoji: 'yes please',
      theme: 'aubergine',
      swipeLeftEmoji: '🚀',
      sound: true,
      updatedAt: '2026-08-05T12:00:00.000Z',
    });

    expect(parsed.randomizeFlushEmoji).toBe(DEFAULT_PREFERENCES.randomizeFlushEmoji);
    expect(parsed.theme).toBe(DEFAULT_PREFERENCES.theme);
    expect(parsed.swipeLeftEmoji).toBe(DEFAULT_SWIPE_LEFT);
    expect(parsed.sound).toBe(true);
    expect(parsed.updatedAt).toBe('2026-08-05T12:00:00.000Z');
  });

  it('drops hidden entries that are not in the palette', () => {
    // Anyone can write this record with curl. An unknown string can hide
    // nothing, so keeping it would only let a writer push the array towards the
    // lexicon's cap with junk — and would make the "N of M on" count lie.
    const parsed = parsePreferences({
      hiddenFlushEmojis: ['💩', '🚀', '💩', 7, null, '🧻'],
    });

    // As a set: the list is unordered, and `preferencesEqual` treats it that way.
    expect(new Set(parsed.hiddenFlushEmojis)).toEqual(new Set(['🧻', '💩']));
    expect(parsed.hiddenFlushEmojis).toHaveLength(2);
  });

  it('treats an unreadable updatedAt as never set', () => {
    // This field decides which of two devices wins. A junk value that sorted
    // above a real ISO date — and plenty do, since the comparison is on
    // strings — would pin a device to whatever it held and reject every later
    // change from anywhere else.
    expect(parsePreferences({ updatedAt: 'last Tuesday' }).updatedAt).toBe('');
    expect(parsePreferences({ updatedAt: 'zzz' }).updatedAt).toBe('');
    expect(parsePreferences({ updatedAt: 42 }).updatedAt).toBe('');
  });

  it('leaves an emoji added to the palette after the record was written switched on', () => {
    // The reason the record stores what to hide rather than what to show. This
    // is a record from before 🫧 existed; it must not hide it.
    const parsed = parsePreferences({
      hiddenFlushEmojis: ['💩'],
      updatedAt: '2026-01-01T00:00:00.000Z',
    });

    expect(visibleFlushEmojis(parsed)).toContain('🫧');
    expect(visibleFlushEmojis(parsed)).not.toContain('💩');
  });
});

describe('visible palettes', () => {
  it('are the whole palette when nothing is hidden', () => {
    expect(visibleFlushEmojis(DEFAULT_PREFERENCES)).toEqual(FLUSH_EMOJIS);
    expect(visibleReactionEmojis(DEFAULT_PREFERENCES)).toEqual(REACTION_EMOJIS);
  });

  it('keep palette order', () => {
    const prefs = withPrefs({ hiddenFlushEmojis: ['🧻', '🩸'] });
    const visible = visibleFlushEmojis(prefs);

    expect(visible).toEqual(FLUSH_EMOJIS.filter((e) => e !== '🧻' && e !== '🩸'));
  });

  it('never come back empty', () => {
    // Not reachable through the settings page, which refuses to switch off the
    // last one — but reachable by writing the record with any other client, and
    // the failure it would otherwise cause is a composer with nothing in it and
    // no way to post.
    const everything = withPrefs({
      hiddenFlushEmojis: [...FLUSH_EMOJIS],
      hiddenReactionEmojis: [...REACTION_EMOJIS],
    });

    expect(visibleFlushEmojis(everything)).toEqual(FLUSH_EMOJIS);
    expect(visibleReactionEmojis(everything)).toEqual(REACTION_EMOJIS);
  });
});

describe('newerPreferences', () => {
  const older = withPrefs({ theme: 'light', updatedAt: '2026-08-01T00:00:00.000Z' });
  const newer = withPrefs({ theme: 'dark', updatedAt: '2026-08-05T00:00:00.000Z' });

  it('takes the later of the two whichever way round they are given', () => {
    expect(newerPreferences(older, newer)).toBe(newer);
    expect(newerPreferences(newer, older)).toBe(newer);
  });

  it('beats a set nobody has ever touched', () => {
    // The defaults carry updatedAt: '', which is what makes a real record win
    // on a device visiting for the first time.
    expect(newerPreferences(DEFAULT_PREFERENCES, older)).toBe(older);
  });

  it('gives a tie to the local copy', () => {
    const local = withPrefs({ updatedAt: '2026-08-05T00:00:00.000Z' });
    const remote = withPrefs({ updatedAt: '2026-08-05T00:00:00.000Z', theme: 'dark' });

    expect(newerPreferences(local, remote)).toBe(local);
  });
});

describe('preferencesEqual', () => {
  it('ignores updatedAt', () => {
    // It changes on every save, so counting it would make every comparison
    // report a difference and the sync would write a record each time it looked.
    expect(
      preferencesEqual(
        withPrefs({ updatedAt: '2026-08-01T00:00:00.000Z' }),
        withPrefs({ updatedAt: '2026-08-05T00:00:00.000Z' }),
      ),
    ).toBe(true);
  });

  it('ignores the order of the hidden lists', () => {
    expect(
      preferencesEqual(
        withPrefs({ hiddenFlushEmojis: ['💩', '🧻'] }),
        withPrefs({ hiddenFlushEmojis: ['🧻', '💩'] }),
      ),
    ).toBe(true);
  });

  it('notices a real change', () => {
    expect(preferencesEqual(DEFAULT_PREFERENCES, withPrefs({ sound: true }))).toBe(false);
    expect(
      preferencesEqual(DEFAULT_PREFERENCES, withPrefs({ hiddenFlushEmojis: ['💩'] })),
    ).toBe(false);
    expect(
      preferencesEqual(DEFAULT_PREFERENCES, withPrefs({ swipeRightEmoji: '🍦' })),
    ).toBe(false);
  });
});

describe('preferencesToRecord', () => {
  it('writes every field, including the ones still at their default', () => {
    // Omitting defaults would make "switched off" and "never chose" the same
    // bytes, so turning a setting back off would write a record indistinguishable
    // from never having answered.
    const record = preferencesToRecord(DEFAULT_PREFERENCES, '2026-08-05T00:00:00.000Z');

    expect(Object.keys(record).sort()).toEqual([
      'hiddenFlushEmojis',
      'hiddenReactionEmojis',
      'randomizeFlushEmoji',
      'randomizeReactionEmoji',
      'sound',
      'swipeLeftEmoji',
      'swipeRightEmoji',
      'theme',
      'updatedAt',
    ]);
    expect(record.updatedAt).toBe('2026-08-05T00:00:00.000Z');
  });

  it('stamps the timestamp it is given rather than the one it is holding', () => {
    // The caller adopts the returned time, which is the one now in the repo —
    // see writePreferences. A record claiming a different age from the one that
    // exists would be resolved against a number nobody wrote.
    const record = preferencesToRecord(
      withPrefs({ updatedAt: '2020-01-01T00:00:00.000Z' }),
      '2026-08-05T00:00:00.000Z',
    );

    expect(record.updatedAt).toBe('2026-08-05T00:00:00.000Z');
  });
});

describe('the defaults', () => {
  it('are the behaviour the app already had', () => {
    // Adding settings must change nothing for somebody who never opens the
    // page. The composer already started somewhere different each open; the
    // reaction dial already opened on 🚽; the swipes were these two constants.
    expect(DEFAULT_PREFERENCES.randomizeFlushEmoji).toBe(true);
    expect(DEFAULT_PREFERENCES.randomizeReactionEmoji).toBe(false);
    expect(DEFAULT_SWIPE_LEFT).toBe('🧻');
    expect(DEFAULT_SWIPE_RIGHT).toBe('🪠');
    expect(DEFAULT_PREFERENCES.sound).toBe(false);
    expect(DEFAULT_PREFERENCES.theme).toBe('light');
    expect(DEFAULT_PREFERENCES.hiddenFlushEmojis).toEqual([]);
    expect(DEFAULT_PREFERENCES.hiddenReactionEmojis).toEqual([]);
  });

  it('lose every conflict, so a stored record always wins on a new device', () => {
    expect(DEFAULT_PREFERENCES.updatedAt).toBe('');
  });
});
