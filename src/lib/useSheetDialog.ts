'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useBodyScrollLock } from './useBodyScrollLock';

/**
 * The width at which a sheet stops being a sheet.
 *
 * Kept in step with the `@media (min-width: 640px)` block in the sheet modules,
 * where the panel comes off the bottom edge and centres. It is a real behaviour
 * fork rather than a styling one — see `initialFocus` below — so the number has
 * to be readable from script, and matchMedia is what reads the same value the
 * stylesheet used rather than a guess at what a phone is.
 */
const SHEET_BREAKPOINT = '(min-width: 640px)';

/** How long to wait for an exit animation that never reports finishing. */
const EXIT_FALLBACK_MS = 700;

interface SheetDialogOptions {
  isOpen: boolean;
  /**
   * Focused once the sheet has opened, on a surface where opening the keyboard
   * is not a cost — see `skipOnPhone`. Returning null falls through to the
   * panel itself.
   */
  initialFocus?: () => HTMLElement | null;
  /**
   * Whether `initialFocus` is a text field, and so whether to skip it on a
   * phone.
   *
   * On a sheet, focusing an input is not a small thing: the software keyboard
   * comes up with it and takes roughly half the screen, which on this sheet
   * covers the emoji reel — the control most people came to use. So the phone
   * gets the panel focused instead. Assistive tech still lands inside the
   * dialog and announces its title; nothing is trapped outside it; the field is
   * one tap away for anybody who actually wants to type.
   *
   * Above the breakpoint the sheet is a centred dialog with a hardware
   * keyboard in front of it, nothing is covered by focusing a field, and
   * landing on the text input is the courtesy it always was.
   */
  skipOnPhone?: boolean;
}

interface SheetDialog {
  /**
   * Goes on the <dialog>.
   *
   * `| null` in the type because React 19 stopped pretending otherwise: a ref
   * created with `useRef<T>(null)` is empty until the element mounts, and
   * `RefObject<T>` used to hide that. Every reader here already handles the
   * null.
   */
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  /** Goes on the animated panel inside it, and is what focus falls back to. */
  panelRef: React.RefObject<HTMLDivElement | null>;
  /**
   * True from the moment `isOpen` goes false until the exit animation has
   * finished. The panel is still mounted and the dialog still open throughout;
   * the component paints its closing state off this.
   */
  closing: boolean;
  /** <body> is absent during SSR, so the portal target is taken after mount. */
  portalTarget: HTMLElement | null;
}

/**
 * A <dialog> that animates both ways.
 *
 * `showModal()` is what makes any of this a dialog rather than a positioned
 * div: top layer, Tab trapped inside, the rest of the page inert, `cancel` on
 * Escape, focus returned on close. None of that is worth hand-rolling.
 *
 * What it does not give you is an exit. `close()` is synchronous — the element
 * leaves the top layer in the same frame, so a closing animation has nothing
 * to run on and every dialog in this app used to vanish instantly after
 * springing in. There is a platform answer now (`transition-behavior:
 * allow-discrete` with `@starting-style`) and it is not old enough to be the
 * only thing standing between a reader and a dialog that will not shut. So the
 * close is deferred here instead: raise `closing`, let the panel's own exit
 * animation run, call `close()` when it reports finishing.
 *
 * Two things make that safe rather than clever. The fallback timer closes the
 * dialog regardless if `animationend` never arrives — a display:none, a
 * dropped frame, an engine that does not fire it — because a sheet stuck over
 * the page is a far worse failure than one that skips its animation. And the
 * listener checks `event.target`, since `animationend` bubbles: the error box
 * and every emoji chip inside the panel run their own entrances, and an
 * unfiltered handler would treat the first of those as the exit finishing and
 * close the dialog out from under the reader.
 *
 * Reduced motion needs nothing special. globals.css flattens every animation to
 * 0.01ms, so the exit still fires `animationend`, just immediately.
 */
export function useSheetDialog({
  isOpen,
  initialFocus,
  skipOnPhone = false,
}: SheetDialogOptions): SheetDialog {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  const [closing, setClosing] = useState(false);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

  // Read through a ref so the open/close effect does not re-run — and re-open
  // the dialog — every time the caller passes a fresh closure.
  const initialFocusRef = useRef(initialFocus);
  initialFocusRef.current = initialFocus;

  useEffect(() => {
    setPortalTarget(document.body);
  }, []);

  /** Hand focus back to whatever opened this, if it is still on the page. */
  const restoreFocus = useCallback(() => {
    const opener = openerRef.current;
    // close() restores focus itself, but only while the opener is still in the
    // document — and saving or deleting a flush re-renders the row the trigger
    // lived in. This is the re-aim for when the browser could not.
    if (opener && opener.isConnected && document.activeElement !== opener) {
      opener.focus();
    }
    openerRef.current = null;
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      setClosing(false);
      if (!dialog.open) {
        openerRef.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        dialog.showModal();

        const wantsField = !skipOnPhone || window.matchMedia(SHEET_BREAKPOINT).matches;
        const target = wantsField ? initialFocusRef.current?.() ?? null : null;
        // The panel is the fallback and not merely a last resort: it is a
        // deliberate landing spot, which is why it carries tabindex="-1". Left
        // to itself the dialog's focusing steps pick the first tabbable thing,
        // and in both of these sheets that is the close button — so a screen
        // reader opens the composer and is told "Close".
        (target ?? panelRef.current)?.focus();
      }
      return;
    }

    if (!dialog.open) return;

    // Closing, the long way round. See the note above the hook.
    setClosing(true);

    const panel = panelRef.current;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      dialog.close();
      setClosing(false);
      restoreFocus();
    };

    // Only the panel's own animation ends this; animationend bubbles, and the
    // panel is full of children that animate.
    const handleAnimationEnd = (event: AnimationEvent) => {
      if (event.target === panel) finish();
    };

    panel?.addEventListener('animationend', handleAnimationEnd);
    const timer = window.setTimeout(finish, EXIT_FALLBACK_MS);

    return () => {
      panel?.removeEventListener('animationend', handleAnimationEnd);
      window.clearTimeout(timer);
    };
    // portalTarget: the <dialog> does not exist until it is set, so on the
    // render where isOpen first becomes true there may be nothing to open yet
    // and the effect has to run again once there is.
  }, [isOpen, portalTarget, skipOnPhone, restoreFocus]);

  // Held through the exit as well: the dialog is still over the page while the
  // panel animates out, and letting the feed behind it scroll for those few
  // hundred milliseconds is exactly the jump the lock exists to prevent.
  useBodyScrollLock(isOpen || closing);

  return { dialogRef, panelRef, closing, portalTarget };
}
