import { describe, expect, it } from 'vitest';
import {
  extractHandle,
  parseDonation,
  parseDonations,
  projectDonation,
  tidyComment,
  MAX_DONATIONS,
} from './donations';

/**
 * One upstream donor row, in the shape the endpoint actually answers with.
 *
 * The three `personal*` fields stand in for the identifying fields the real
 * response carries. They are named so that a test failing on them is
 * unmistakable, and they are here for one reason: to prove that
 * `projectDonation` does not copy fields it was not asked for. The real field
 * names are deliberately not written down in this repo — see the note at the
 * top of lib/donations.
 */
function upstreamRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 189961432,
    created_at: '2026-08-03T16:03:03+0000',
    personal_name_field: 'A Real Person',
    personal_contact_field: 'someone@example.com',
    personal_nested_field: { first: 'A', last: 'Person' },
    transaction: {
      id: 189961432,
      amount: '50.00',
      is_anonymous: false,
      comment: 'good luck!',
    },
    ...overrides,
  };
}

describe('projectDonation', () => {
  it('keeps only the five allowlisted fields', () => {
    const projected = projectDonation(upstreamRow());
    expect(projected).toEqual({
      id: '189961432',
      amountUsd: 50,
      createdAt: '2026-08-03T16:03:03+0000',
      rawComment: 'good luck!',
      mayAttribute: true,
    });
  });

  /**
   * The test this file exists for. A regression here — someone reaching for a
   * spread because it is shorter — is the difference between an app that holds
   * no personal data and one that does.
   */
  it('carries across no field it was not asked for', () => {
    const projected = projectDonation(upstreamRow());
    const serialised = JSON.stringify(projected);

    expect(Object.keys(projected ?? {}).sort()).toEqual([
      'amountUsd',
      'createdAt',
      'id',
      'mayAttribute',
      'rawComment',
    ]);
    expect(serialised).not.toContain('personal');
    expect(serialised).not.toContain('A Real Person');
    expect(serialised).not.toContain('example.com');
  });

  it('reads an amount sent as a number as well as a decimal string', () => {
    expect(projectDonation(upstreamRow({ transaction: { amount: 25 } }))?.amountUsd).toBe(25);
    expect(projectDonation(upstreamRow({ transaction: { amount: '25.99' } }))?.amountUsd).toBe(25);
  });

  it('drops a donation that would print as $0', () => {
    expect(projectDonation(upstreamRow({ transaction: { amount: '0.50' } }))).toBeNull();
    expect(projectDonation(upstreamRow({ transaction: { amount: 0 } }))).toBeNull();
    expect(projectDonation(upstreamRow({ transaction: { amount: '-5.00' } }))).toBeNull();
    expect(projectDonation(upstreamRow({ transaction: { amount: 'nope' } }))).toBeNull();
  });

  it('refuses attribution when the donor asked to be anonymous', () => {
    const anon = projectDonation(
      upstreamRow({ transaction: { amount: '10.00', is_anonymous: true, comment: '@dame.is' } }),
    );
    expect(anon?.mayAttribute).toBe(false);
  });

  it('treats an absent anonymity flag as not anonymous', () => {
    expect(projectDonation(upstreamRow({ transaction: { amount: '10.00' } }))?.mayAttribute).toBe(
      true,
    );
    // Specifically not truthiness: null must not read as a ticked box.
    expect(
      projectDonation(upstreamRow({ transaction: { amount: '10.00', is_anonymous: null } }))
        ?.mayAttribute,
    ).toBe(true);
  });

  it('returns null rather than half a donation', () => {
    expect(projectDonation(null)).toBeNull();
    expect(projectDonation('a string')).toBeNull();
    expect(projectDonation(upstreamRow({ id: undefined }))).toBeNull();
    expect(projectDonation(upstreamRow({ created_at: 'not a date' }))).toBeNull();
    expect(projectDonation(upstreamRow({ transaction: undefined }))).toBeNull();
  });

  it('accepts a row with no comment', () => {
    expect(
      projectDonation(upstreamRow({ transaction: { amount: '5.00', comment: null } }))?.rawComment,
    ).toBeNull();
    expect(
      projectDonation(upstreamRow({ transaction: { amount: '5.00', comment: '   ' } }))?.rawComment,
    ).toBeNull();
  });
});

describe('extractHandle', () => {
  it('finds a handle and hands back the comment without it', () => {
    expect(extractHandle('go on then @dame.is')).toEqual({
      handle: 'dame.is',
      rest: 'go on then ',
    });
  });

  it('finds a handle at the very start', () => {
    expect(extractHandle('@dame.is says hi')).toEqual({ handle: 'dame.is', rest: ' says hi' });
  });

  it('leaves the surrounding punctuation for tidyComment to close up', () => {
    // The space that preceded the token is put back, because it belongs to the
    // text rather than to the handle. `tidyComment` is what closes the gap.
    expect(extractHandle('thanks, @dame.is!').rest).toBe('thanks, !');
  });

  it('lowercases, because handles are case-insensitive', () => {
    expect(extractHandle('@Dame.Is').handle).toBe('dame.is');
  });

  it('takes the first handle only', () => {
    expect(extractHandle('@one.example @two.example').handle).toBe('one.example');
  });

  it('handles a multi-label handle', () => {
    expect(extractHandle('hi @someone.bsky.social').handle).toBe('someone.bsky.social');
  });

  /**
   * The false positives that matter. Without the leading boundary group, the
   * host half of an email address in a comment reads as a handle claim — which
   * would put a fragment of somebody's contact details on screen, the exact
   * thing this module exists to avoid.
   */
  it('does not read the domain of an email address as a handle', () => {
    expect(extractHandle('reach me at someone@example.com').handle).toBeNull();
  });

  it('needs the @, so a bare domain in a sentence is not a claim', () => {
    expect(extractHandle('read thetrevorproject.org').handle).toBeNull();
  });

  it('needs a dot and an alphabetic tail', () => {
    expect(extractHandle('@nodots').handle).toBeNull();
    expect(extractHandle('@25.00').handle).toBeNull();
    expect(extractHandle('for @5.50 more').handle).toBeNull();
  });

  it('leaves a comment with no handle exactly as it was', () => {
    expect(extractHandle('just a nice message')).toEqual({
      handle: null,
      rest: 'just a nice message',
    });
  });
});

describe('tidyComment', () => {
  it('collapses whitespace', () => {
    expect(tidyComment('  lots   of\n\nspace  ')).toBe('lots of space');
  });

  it('returns null for what is left when a comment was only a handle', () => {
    // extractHandle has already removed the token; the residue is punctuation.
    expect(tidyComment(' ')).toBeNull();
    expect(tidyComment('()')).toBeNull();
    expect(tidyComment('  -  ')).toBeNull();
  });

  /** The shapes lifting a handle out of a real sentence actually leaves. */
  it('closes the hole the handle left behind', () => {
    expect(tidyComment('thanks, !')).toBe('thanks!');
    expect(tidyComment(' says hi')).toBe('says hi');
    expect(tidyComment('go on then ')).toBe('go on then');
    expect(tidyComment('for the work you do , keep going')).toBe(
      'for the work you do, keep going',
    );
  });

  it('does not rewrite a donor’s actual words', () => {
    expect(tidyComment('Hi! How are you? Good, I hope.')).toBe('Hi! How are you? Good, I hope.');
  });

  it('keeps a comment that is only an emoji', () => {
    expect(tidyComment('💜')).toBe('💜');
  });

  it('ellipsizes past the cap without cutting mid-space', () => {
    const long = `${'a'.repeat(99)} tail`;
    const tidied = tidyComment(long);
    expect(tidied).toBe(`${'a'.repeat(99)}…`);
  });

  it('leaves a comment at the cap alone', () => {
    const exact = 'b'.repeat(100);
    expect(tidyComment(exact)).toBe(exact);
  });
});

describe('parseDonation', () => {
  const row = {
    id: '1',
    amountUsd: 25,
    createdAt: '2026-08-03T16:03:03Z',
    comment: 'nice',
    handle: 'dame.is',
  };

  it('accepts what the route sends', () => {
    expect(parseDonation(row)).toEqual(row);
  });

  it('rejects a shape an older deployment might have cached', () => {
    expect(parseDonation({ ...row, id: '' })).toBeNull();
    expect(parseDonation({ ...row, amountUsd: 0 })).toBeNull();
    expect(parseDonation({ ...row, amountUsd: 'twenty' })).toBeNull();
    expect(parseDonation({ ...row, createdAt: 'soon' })).toBeNull();
    expect(parseDonation(undefined)).toBeNull();
  });

  it('treats a missing comment or handle as absent rather than failing', () => {
    expect(parseDonation({ id: '1', amountUsd: 5, createdAt: row.createdAt })).toEqual({
      id: '1',
      amountUsd: 5,
      createdAt: row.createdAt,
      comment: null,
      handle: null,
    });
  });
});

describe('parseDonations', () => {
  const one = { id: '1', amountUsd: 5, createdAt: '2026-08-03T16:03:03Z' };

  it('drops the rows that do not parse and keeps the rest', () => {
    const parsed = parseDonations([one, { id: '' }, { ...one, id: '2' }]);
    expect(parsed.map((donation) => donation.id)).toEqual(['1', '2']);
  });

  it('is empty for anything that is not a list', () => {
    expect(parseDonations(undefined)).toEqual([]);
    expect(parseDonations({ donations: [] })).toEqual([]);
  });

  it('will not hand back more rows than the feed is willing to hold', () => {
    const many = Array.from({ length: MAX_DONATIONS + 5 }, (_, i) => ({ ...one, id: String(i) }));
    expect(parseDonations(many)).toHaveLength(MAX_DONATIONS);
  });
});
