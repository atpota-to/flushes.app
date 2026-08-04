import { TileParallax } from 'im-flushing';

/**
 * The bathroom wall's parallax driver. It renders nothing you can see on its
 * own — it writes `--wall-x` / `--wall-y` on <body> as the pointer moves, and
 * the fixed tile layer at `body::before` reads them. A still card therefore
 * shows the wall it drives, which is the honest picture: the tile behind
 * everything, sitting where the pointer left it.
 */
export const OnTheWall = () => (
  <>
    <TileParallax />
    <div
      style={{
        display: 'grid',
        placeItems: 'center',
        minHeight: 220,
        borderRadius: 'var(--r-lg)',
        color: 'var(--ink-2)',
        font: '600 14px var(--font-round)',
        textAlign: 'center',
        padding: 'var(--space-4)',
      }}
    >
      The tile behind this card moves a few pixels against the pointer.
      <br />
      TileParallax is what moves it; it draws nothing itself.
    </div>
  </>
);

/**
 * The same driver with a panel floating over it — the relationship it exists
 * to create, where cards read as sitting in FRONT of the wall rather than
 * printed on it.
 */
export const BehindAPanel = () => (
  <>
    <TileParallax />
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
      }}
    >
      A panel on the wall.
    </div>
  </>
);
