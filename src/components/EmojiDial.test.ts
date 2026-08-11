import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import EmojiDial from './EmojiDial';
import { FLUSH_EMOJIS, FLUSH_EMOJI_LABELS } from '@/lib/flush-emoji';

/**
 * The accessibility contract of the dial, pinned as markup.
 *
 * The dial only ever renders behind a sign-in, so there is no page a browser
 * check could reach it on. What matters here is structural anyway: at phone
 * widths this control was the *only* way to choose an emoji, and its options
 * were divs with no id, no click handler and `pointer-events: none` — so a
 * VoiceOver or TalkBack double-tap did nothing and the emoji could not be
 * picked at all without sight.
 *
 * Rendered to static markup rather than mounted: no DOM, no new dependency,
 * and `createElement` rather than JSX because vitest here has no JSX transform
 * configured and this test is not worth adding build config for. It cannot
 * press a button, so the wiring of `pick` is not covered; everything a screen
 * reader actually reads is.
 */

type Props = Parameters<typeof EmojiDial>[0];

function render(props: Partial<Props> = {}) {
  return renderToStaticMarkup(
    createElement(EmojiDial, {
      emojis: FLUSH_EMOJIS,
      labels: FLUSH_EMOJI_LABELS,
      value: FLUSH_EMOJIS[0],
      onChange: () => {},
      label: 'Pick an emoji for your flush',
      ...props,
    }),
  );
}

describe('EmojiDial accessibility', () => {
  it('offers one real button per emoji', () => {
    const html = render();
    expect(html.match(/<button/g) ?? []).toHaveLength(FLUSH_EMOJIS.length);
  });

  it('gives every option the spoken name rather than the bare glyph', () => {
    const html = render();
    for (const emoji of FLUSH_EMOJIS) {
      expect(html).toContain(`aria-label="${FLUSH_EMOJI_LABELS[emoji]}"`);
    }
  });

  it('marks exactly one option selected, and it is the value', () => {
    const html = render({ value: FLUSH_EMOJIS[3] });
    expect(html.match(/aria-selected="true"/g) ?? []).toHaveLength(1);
    // The selected one is also the single tab stop of the group.
    expect(html.match(/tabindex="0"/g) ?? []).toHaveLength(1);

    const selectedAt = html.indexOf('aria-selected="true"');
    const labelAt = html.indexOf(`aria-label="${FLUSH_EMOJI_LABELS[FLUSH_EMOJIS[3]]}"`);
    expect(Math.abs(selectedAt - labelAt)).toBeLessThan(200);
  });

  it('hides the spinning disc from assistive tech, and takes it out of the tab order', () => {
    const html = render();
    expect(html).toContain('aria-hidden="true"');
    // The track carried role="listbox" and a tab stop; both moved to the
    // buttons. A focusable aria-hidden element is its own violation.
    expect(html).not.toMatch(/role="listbox"[^>]*tabindex="0"/);
  });

  it('exposes the options as a single named listbox', () => {
    const html = render();
    expect(html.match(/role="listbox"/g) ?? []).toHaveLength(1);
    expect(html).toContain('aria-label="Pick an emoji for your flush"');
  });

  it('does not offer one choice twice in the tree', () => {
    // Every role="option" should now be a button. The pips carried the role as
    // well before the fix, so there were two sets of the same thirty options.
    const html = render();
    expect(html.match(/role="option"/g) ?? []).toHaveLength(FLUSH_EMOJIS.length);
  });

  it('disables every option when the dial is disabled', () => {
    const html = render({ disabled: true });
    expect(html.match(/disabled=""/g) ?? []).toHaveLength(FLUSH_EMOJIS.length);
    expect(html).toContain('aria-disabled="true"');
  });

  it('still marks one option when the value is not in the palette', () => {
    // A record wearing a retired emoji. indexOf returns -1, and the group must
    // neither mark option -1 nor end up with no tab stop at all.
    const html = render({ value: '🛸' });
    expect(html.match(/aria-selected="true"/g) ?? []).toHaveLength(1);
    expect(html.match(/tabindex="0"/g) ?? []).toHaveLength(1);
  });
});
