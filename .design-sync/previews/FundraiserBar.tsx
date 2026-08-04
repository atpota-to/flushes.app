import { FundraiserBar } from 'im-flushing';

/**
 * The standing ask, as the home masthead carries it: a white capsule on the
 * ground, with the copy coming from lib/fundraiser rather than from props.
 */
export const Panel = () => <FundraiserBar href="/donate" />;

/**
 * `surface="flat"` drops the fill, the shadow and the padding for a caller
 * that has already put it inside a --panel card — which /stats does, and
 * where the default would be a white card on a white card.
 */
export const Flat = () => (
  <div
    style={{
      padding: 'var(--space-4)',
      borderRadius: 'var(--r-lg)',
      background: 'var(--panel, #fff)',
      boxShadow: '0 6px 0 var(--shadow-tint)',
    }}
  >
    <FundraiserBar href="/donate" surface="flat" />
  </div>
);

/**
 * No `href` — a plain readout rather than an ask. /donate passes nothing,
 * because a page does not ask you to visit itself.
 */
export const ReadoutOnly = () => <FundraiserBar />;

/**
 * The overrides exist so a surface can choose between written lines rather
 * than invent one. Nothing in the app passes them today.
 */
export const OverriddenCopy = () => (
  <FundraiserBar href="/donate" lead="Every flush counts toward this." cta="Chip in" />
);
