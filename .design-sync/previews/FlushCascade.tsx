import { FlushCascade } from 'im-flushing';

/**
 * The water that goes over the screen when a flush lands: a sheet enters from
 * the top, sweeps down over the whole page, and leaves off the bottom,
 * dragging rivulets behind it and leaving a few drops on the glass.
 *
 * `runId` is the trigger — bumping it runs the cascade again. It is a
 * full-viewport animation with a beginning and an end, so a still frame
 * catches it wherever it happens to be; the card is a fair picture of the
 * effect, not a frame-accurate one.
 */
export const Running = () => <FlushCascade runId={1} />;

/**
 * Over a page, which is the only way the water reads as passing in FRONT of
 * something rather than being a wash on its own.
 */
export const OverAPage = () => (
  <>
    <div
      style={{
        maxWidth: 420,
        margin: '0 auto',
        padding: 'var(--space-4)',
        borderRadius: 'var(--r-lg)',
        background: 'var(--panel, #fff)',
        boxShadow: '0 6px 0 var(--shadow-tint)',
        color: 'var(--ink)',
        font: '600 15px var(--font-round)',
        textAlign: 'center',
      }}
    >
      A flush just landed.
    </div>
    <FlushCascade runId={2} />
  </>
);
