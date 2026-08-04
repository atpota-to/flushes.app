import { EditFlushModal } from 'im-flushing';

const noop = () => {};
const asyncNoop = async () => {};

const FLUSH = {
  uri: 'at://did:plc:7hq2yzvk4m3n/im.flushing.record/3kv2p9qxwz1',
  text: 'Third one today. No notes.',
  emoji: '🚽',
  created_at: '2024-05-15T08:55:00.000Z',
};

/** Editing an existing flush — the text and emoji arrive filled in. */
export const Editing = () => (
  <EditFlushModal
    isOpen
    flushData={FLUSH}
    onSave={asyncNoop}
    onDelete={asyncNoop}
    onClose={noop}
  />
);

/**
 * A status that nearly fills the 59-character budget, so the counter is close
 * to its limit and the field is carrying as much as it ever will. Deliberately
 * UNDER the limit: an over-length value renders a count like 197/59, which is
 * a validation state rather than a long one, and a card is a thing the design
 * agent imitates.
 */
export const NearTheLimit = () => (
  <EditFlushModal
    isOpen
    flushData={{
      ...FLUSH,
      // Kept a few characters clear of 59: the chosen emoji counts toward the
      // same budget, so a status sized against the text alone tips over.
      text: 'in a service station outside Carlisle, thriving',
      emoji: '😮‍💨',
    }}
    onSave={asyncNoop}
    onDelete={asyncNoop}
    onClose={noop}
  />
);

// No `flushData: null` story: with nothing selected the dialog renders nothing,
// so the cell would be indistinguishable from Closed.

/** Closed renders nothing. */
export const Closed = () => (
  <EditFlushModal
    isOpen={false}
    flushData={FLUSH}
    onSave={asyncNoop}
    onDelete={asyncNoop}
    onClose={noop}
  />
);
