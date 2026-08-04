import { DonationRow } from 'im-flushing';

/** A donation with everything filled in — the row at its fullest. */
export const WithComment = () => (
  <div style={{ maxWidth: 520 }}>
    <DonationRow
      donation={{
        id: '48213',
        amountUsd: 25,
        createdAt: '2026-07-28T14:02:00.000Z',
        comment: 'For everyone who ever needed a door that locks.',
        handle: 'wren.bsky.social',
      }}
    />
  </div>
);

/** Named, no message — the common case. */
export const NoComment = () => (
  <div style={{ maxWidth: 520 }}>
    <DonationRow
      donation={{
        id: '48214',
        amountUsd: 10,
        createdAt: '2026-07-28T09:41:00.000Z',
        comment: null,
        handle: 'marlow.bsky.social',
      }}
    />
  </div>
);

/** Anonymous — `handle: null` is a donation with no name attached. */
export const Anonymous = () => (
  <div style={{ maxWidth: 520 }}>
    <DonationRow
      donation={{
        id: '48215',
        amountUsd: 5,
        createdAt: '2026-07-27T22:15:00.000Z',
        comment: 'anonymous, but cheering',
        handle: null,
      }}
    />
  </div>
);

/** A large amount, where the figure has to stay legible against the row. */
export const Large = () => (
  <div style={{ maxWidth: 520 }}>
    <DonationRow
      donation={{
        id: '48216',
        amountUsd: 500,
        createdAt: '2026-07-26T11:00:00.000Z',
        comment: null,
        handle: 'quinn.bsky.social',
      }}
    />
  </div>
);

/** A run of them, as /donate lists them. */
export const AsAList = () => (
  <div style={{ display: 'grid', gap: 'var(--space-2)', maxWidth: 520 }}>
    <DonationRow
      donation={{
        id: '48213',
        amountUsd: 25,
        createdAt: '2026-07-28T14:02:00.000Z',
        comment: 'For everyone who ever needed a door that locks.',
        handle: 'wren.bsky.social',
      }}
    />
    <DonationRow
      donation={{
        id: '48214',
        amountUsd: 10,
        createdAt: '2026-07-28T09:41:00.000Z',
        comment: null,
        handle: 'marlow.bsky.social',
      }}
    />
    <DonationRow
      donation={{
        id: '48215',
        amountUsd: 5,
        createdAt: '2026-07-27T22:15:00.000Z',
        comment: 'anonymous, but cheering',
        handle: null,
      }}
    />
  </div>
);
