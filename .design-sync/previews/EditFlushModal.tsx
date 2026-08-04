import { EditFlushModal } from 'im-flushing';

const noop = () => {};
const asyncNoop = async () => {};

const FLUSH = {
  uri: 'at://did:plc:7hq2yzvk4m3n/im.flushing.record/3kv2p9qxwz1',
  text: 'Third one today. No notes.',
  emoji: '🚽',
  created_at: '2026-08-03T08:55:00.000Z',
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

/** A long record, where the counter and the box's growth both matter. */
export const LongText = () => (
  <EditFlushModal
    isOpen
    flushData={{
      ...FLUSH,
      text:
        'Started as a quick visit and became a genuine event. Reading material was ' +
        'inadequate. The hand dryer was one of the loud ones. Would not recommend, ' +
        'but I did feel considerably better afterwards.',
      emoji: '😮‍💨',
    }}
    onSave={asyncNoop}
    onDelete={asyncNoop}
    onClose={noop}
  />
);

/**
 * `flushData: null` with the dialog open — nothing selected yet. The dialog
 * has to cope rather than assume a record.
 */
export const NothingSelected = () => (
  <EditFlushModal
    isOpen
    flushData={null}
    onSave={asyncNoop}
    onDelete={asyncNoop}
    onClose={noop}
  />
);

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
