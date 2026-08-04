# Building with SQUISH

SQUISH is the design system behind flushes.app. It is **CSS Modules plus CSS
custom properties** — there is no utility-class vocabulary. Components carry
their own styling; you style your own layout glue with `var(--*)` tokens.
Never invent class names: they would resolve to nothing.

## Wrap everything in SquishRoot

```jsx
<SquishRoot>
  <NavigationBar />
  <main>{/* your layout */}</main>
  <SiteFooter />
</SquishRoot>
```

`SquishRoot` composes the four providers the components read from context —
auth, theme, sound, cascade — and stamps `data-theme` on `<html>`. Without it,
`NavigationBar` throws outright (`useAuth` requires its provider) and
`ThemeToggle`, `SoundToggle`, `EmojiDial`, `HoldToFlush`, `SwipeToReact` and
`ComposeFlushModal` render without the state they depend on. It takes an
optional `theme` prop, `'light'` (default) or `'dark'`.

## The look, in five rules

Read off the logo, not invented:

1. **No black.** Every ink is a deep blue — `--ink` / `--ink-2` / `--ink-3`.
2. **Shading, not outlines.** Borders are replaced by coloured shadows. Where
   an edge is genuinely needed it is the wordmark's white halo, `--halo`.
3. **Round everything.** Nothing sharper than `--r-sm` (12px); most things are
   `--r-pill` (999px).
4. **Coloured shadows.** Hard offsets in a blue tint — `--shadow-tint`,
   `--shadow-tint-strong` — never grey or black. This is what makes a surface
   read as inflated rather than as a card.
5. **Chunky over fine.** Weights 600/700, targets ≥44px, thick strokes.

Sky blue is a ground, not an accent.

## Token vocabulary

| Family | Names |
|---|---|
| Ground & surface | `--sky-soft` (page ground), `--sky-softer` (recessed wells), `--sky`, `--panel`, `--panel-2`, `--wall` (the tile) |
| Ink | `--ink`, `--ink-2`, `--ink-3`, `--sky-text`, `--sky-text-hover`, `--on-sky`, `--on-accent`, `--halo` |
| Radius | `--r-sm` `--r-md` `--r-lg` `--r-xl` `--r-pill` |
| Space | `--space-1` … `--space-9` |
| Shadow | `--shadow-tint`, `--shadow-tint-strong`, `--sh-1` … `--sh-3`, `--sh-float`, `--sh-press` |
| Type | `--font-round`, `--font-display`, `--text-2xs` … `--text-4xl` |
| Motion | `--dur-1` … `--dur-4`, `--ease-in`, `--ease-out`, `--spring`, `--spring-big`, `--spring-soft`, `--squish` |
| Status | `--ok` / `--ok-soft`, `--warn` / `--warn-soft`, `--bad` / `--bad-soft` |
| Loading | `--skeleton`, `--skeleton-highlight` |

Dark mode is automatic: every token has a `--dark-*` twin and
`[data-theme='dark']` swaps them. Use the plain names and both themes work —
never reference a `--dark-*` token directly.

## Two things that will catch you out

- **`--skeleton` is a pale fill for a white panel.** On `--sky-soft` it is
  invisible. Put `Skeleton` on a `--panel` surface.
- **Some components draw outside their own box on purpose.** `EmojiDial`
  renders a disc far larger than its frame and expects *you* to clip it —
  `overflow: hidden` with a `--r-lg` corner. `Waterline` and `FlushCascade`
  are full-viewport and fixed; place them once, not per-card.

## Where the truth is

- `_ds/<folder>/styles.css` and its `@import` closure — every token above is
  declared there, with the contrast ratio it was chosen for.
- `components/<group>/<Name>/<Name>.prompt.md` — per-component usage.
- `components/<group>/<Name>/<Name>.d.ts` — the prop contract, carrying the
  original JSDoc.

## An idiomatic composition

```jsx
<SquishRoot>
  <div style={{
    display: 'grid',
    gap: 'var(--space-4)',
    padding: 'var(--space-5)',
    maxWidth: '44rem',
    margin: '0 auto',
  }}>
    <LiveOdometer value={128407} label="flushes and counting" />
    <div style={{
      padding: 'var(--space-4)',
      borderRadius: 'var(--r-lg)',
      background: 'var(--panel)',
      boxShadow: '0 6px 0 var(--shadow-tint)',
    }}>
      <StreakBadge currentStreak={12} longestStreak={31} activeToday />
    </div>
  </div>
</SquishRoot>
```

`44rem` is the column the app holds its content to. The panel above is the
whole surface idiom: round corner, flat fill, one hard offset shadow in a blue
tint — no border.
