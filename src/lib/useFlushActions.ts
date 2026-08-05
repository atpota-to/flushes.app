'use client';

import { useCallback, useState } from 'react';
import type { OAuthSession } from '@atproto/oauth-client-browser';
import type { FlushEntry } from './types/flush';
import { errorMessage } from './fetch-json';

/**
 * Edit and delete for a flush, plus the modal state around them.
 *
 * The home page and the profile page each carried their own copy of this. They
 * were not merely similar: `diff` over the two ranges produced a single line of
 * output, and that one line was the profile page decrementing its own total —
 * which is why this hook takes an `onDeleted` callback rather than trying to
 * generalise the difference away. A third copy on /feed and a fourth on
 * /dashboard went with those routes.
 *
 * Both copies also wrote `setEntries(entries.map(...))`, closing over `entries`
 * from the render in which the handler was created. The functional form below
 * is correct regardless of when the promise resolves.
 */
export function useFlushActions({
  session,
  updateEntries,
  onDeleted,
}: {
  session: OAuthSession | null;
  /**
   * Apply a transform to whatever lists the calling surface holds its flushes
   * in. A plain `setEntries` satisfies this — a state setter's functional form
   * *is* this signature — which is what the profile page passes.
   *
   * It takes a transform rather than the setter itself because the home feed
   * has two lists: the server's, and the flushes this tab has written that the
   * index has not returned yet. Editing or deleting one of the latter has to
   * reach both, and handing this hook one of the two setters silently left the
   * row on screen after it had been deleted from the repo.
   */
  updateEntries: (transform: (entries: FlushEntry[]) => FlushEntry[]) => void;
  /** Called after a successful delete, for surfaces that track their own count. */
  onDeleted?: (entry: FlushEntry) => void;
}) {
  const [editingFlush, setEditingFlush] = useState<FlushEntry | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const handleUpdate = useCallback(
    async (text: string, emoji: string) => {
      if (!session || !editingFlush) {
        setActionError('You must be logged in to update a flush');
        return;
      }

      try {
        setActionError(null);
        setActionSuccess(null);

        const { updateFlushRecord } = await import('./api-client');
        await updateFlushRecord(
          session,
          editingFlush.uri,
          text,
          emoji,
          editingFlush.createdAt,
        );

        setActionSuccess('Flush updated successfully!');
        updateEntries((current) =>
          current.map((entry) =>
            entry.uri === editingFlush.uri ? { ...entry, text, emoji } : entry,
          ),
        );
        setTimeout(() => setActionSuccess(null), 3000);
      } catch (error) {
        console.error('Error updating flush:', error);
        setActionError(errorMessage(error));
      }
    },
    [session, editingFlush, updateEntries],
  );

  const handleDelete = useCallback(async () => {
    if (!session || !editingFlush) {
      setActionError('You must be logged in to delete a flush');
      return;
    }

    try {
      setActionError(null);
      setActionSuccess(null);

      const { deleteFlushRecord } = await import('./api-client');
      await deleteFlushRecord(session, editingFlush.uri);

      setActionSuccess('Flush deleted successfully!');
      updateEntries((current) =>
        current.filter((entry) => entry.uri !== editingFlush.uri),
      );
      onDeleted?.(editingFlush);
      setEditingFlush(null);
      setTimeout(() => setActionSuccess(null), 3000);
    } catch (error) {
      console.error('Error deleting flush:', error);
      setActionError(errorMessage(error));
    }
  }, [session, editingFlush, updateEntries, onDeleted]);

  return {
    editingFlush,
    setEditingFlush,
    actionError,
    actionSuccess,
    handleUpdate,
    handleDelete,
  };
}
