import { Waterline } from 'im-flushing';

/**
 * The surface the whole page floats on: fixed across the viewport, behind
 * everything, resting low at the top of a page and rising as you scroll, so
 * reaching the end of a feed means having sunk into it.
 *
 * It is fixed and page-wide, so a card shows it in its resting position with
 * something floating above — which is the only way to see what it is for.
 */
export const AtRest = () => (
  <>
    <Waterline />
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
      The page floats on the waterline.
    </div>
  </>
);

// No "surface alone" story: the waterline rests LOW and rises with scroll, so
// on a card with nothing in it the surface sits below the crop and the cell is
// blank. It only reads with something floating on it.
