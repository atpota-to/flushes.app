import { describe, expect, it } from 'vitest';
import { shouldShowNote, type UpdateNote } from './entrance';

/**
 * The rule that decides whether somebody gets interrupted by a changelog.
 *
 * Worth testing on its own because every input to it comes from somewhere
 * unreliable — a record on a PDS, a localStorage that may be switched off —
 * and because the interesting case is a negative: the first-time visitor who
 * must be shown nothing.
 */

const note = (uri: string): UpdateNote => ({
  uri,
  version: '',
  title: 'What changed',
  items: [{ lead: 'Something', body: 'happened.' }],
  createdAt: '2026-01-01T00:00:00.000Z',
});

describe('shouldShowNote', () => {
  it('shows a returning visitor a note they have not seen', () => {
    expect(shouldShowNote(note('at://a'), true, null)).toBe(true);
    expect(shouldShowNote(note('at://b'), true, 'at://a')).toBe(true);
  });

  it('does not show one they have already dismissed', () => {
    expect(shouldShowNote(note('at://a'), true, 'at://a')).toBe(false);
  });

  it('never shows anything to a first-time visitor', () => {
    // The point of the whole function: nothing is new to somebody who has not
    // been here before, whatever is published and whatever is stored.
    expect(shouldShowNote(note('at://a'), false, null)).toBe(false);
    expect(shouldShowNote(note('at://a'), false, 'at://old')).toBe(false);
  });

  it('shows nothing when nothing is published', () => {
    expect(shouldShowNote(null, true, null)).toBe(false);
    expect(shouldShowNote(null, false, null)).toBe(false);
  });
});
