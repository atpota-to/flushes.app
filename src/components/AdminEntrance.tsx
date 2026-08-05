'use client';

import { useCallback, useEffect, useState } from 'react';
import Entrance from './Entrance';
import EntranceNote from './EntranceNote';
import styles from './AdminEntrance.module.css';
import { useAuth } from '@/lib/auth-context';
import { errorMessage } from '@/lib/fetch-json';
import { SCOPE_UPGRADE_REQUIRED } from '@/lib/scope-error';
import {
  DEFAULT_CONFIG,
  hasDoorkey,
  setDoorkey,
  DOOR_LABELS,
  DOOR_STYLES,
  decorationsFor,
  type DoorStyle,
  type EntranceConfig,
  type EntranceSnapshot,
  type UpdateNote,
  type UpdateNoteItem,
} from '@/lib/entrance';

/**
 * The front door, from the inside.
 *
 * Every control here writes a record to the signed-in account's own repo, the
 * same way the fundraiser form does, and the site reads only from one DID —
 * so this panel is a convenience for one person rather than a privilege
 * anybody could take. See the note at the top of app/admin/page.tsx.
 *
 * Two things are worth knowing before changing anything:
 *
 * The settings are baked into the build. Publishing here reaches visitors on
 * their next page load, within the route's one-minute cache — not instantly,
 * and not only on the next deploy. Closing the site is the one case where that
 * gap is visible: somebody already on the page keeps reading it for a moment.
 *
 * Closing is a real gate. `middleware.ts` rewrites every page request to
 * /closed while it is set, so the feed's markup stops being served — not a lid
 * over a page that still exists, but the page not existing. It applies on every
 * route and ignores whether somebody has been here before.
 *
 * Which is why the doorkey below matters: close the site without taking one and
 * the only ways back are /admin, which is exempt, and a redeploy.
 */

const BLANK_ITEM: UpdateNoteItem = { lead: '', body: '' };

interface Draft {
  /** Absent for a new note; present means replace that record in place. */
  uri?: string;
  version: string;
  title: string;
  items: UpdateNoteItem[];
}

const BLANK_DRAFT: Draft = {
  version: '',
  title: "What's new",
  items: [{ ...BLANK_ITEM }],
};

function noteLabel(note: UpdateNote): string {
  return note.version ? `${note.title} · ${note.version}` : note.title;
}

export default function AdminEntrance() {
  const { session } = useAuth();

  const [published, setPublished] = useState<EntranceConfig | null>(null);
  const [notes, setNotes] = useState<UpdateNote[]>([]);
  const [loading, setLoading] = useState(true);

  const [door, setDoor] = useState<DoorStyle>(DEFAULT_CONFIG.door);
  const [closed, setClosed] = useState(false);
  const [closedTitle, setClosedTitle] = useState(DEFAULT_CONFIG.closedTitle);
  const [closedNote, setClosedNote] = useState(DEFAULT_CONFIG.closedNote);
  const [noteUri, setNoteUri] = useState<string | null>(null);

  const [draft, setDraft] = useState<Draft | null>(null);
  const [previewNote, setPreviewNote] = useState<UpdateNote | null>(null);
  const [previewDoor, setPreviewDoor] = useState<EntranceSnapshot | null>(null);

  const [doorkey, setKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const refresh = useCallback(async () => {
    if (!session) return;
    const { readEntranceConfig, listUpdateNotes } = await import('@/lib/api-client');
    const [config, list] = await Promise.all([
      readEntranceConfig(session),
      listUpdateNotes(session),
    ]);
    setNotes(list);
    setPublished(config);
    if (config) {
      setDoor(config.door);
      setClosed(config.closed);
      setClosedTitle(config.closedTitle);
      setClosedNote(config.closedNote);
      setNoteUri(config.noteUri);
    }
    setLoading(false);
  }, [session]);

  /* Straight from the repo, not from /api/entrance: that route is cached for a
     minute, and the one person who must not be shown a stale door is the one
     about to change it. */
  useEffect(() => {
    void refresh();
    setKey(hasDoorkey());
  }, [refresh]);

  /** What the door would look like if Save were pressed now. */
  const pending: EntranceSnapshot = {
    config: {
      door,
      closed,
      closedTitle: closedTitle.trim() || DEFAULT_CONFIG.closedTitle,
      closedNote: closedNote.trim() || DEFAULT_CONFIG.closedNote,
      noteUri,
      updatedAt: new Date().toISOString(),
    },
    note: notes.find((entry) => entry.uri === noteUri) ?? null,
  };

  const dirty =
    !published ||
    published.door !== door ||
    published.closed !== closed ||
    published.closedTitle !== pending.config.closedTitle ||
    published.closedNote !== pending.config.closedNote ||
    published.noteUri !== noteUri;

  const save = async () => {
    if (!session) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const { writeEntranceConfig } = await import('@/lib/api-client');
      const next = await writeEntranceConfig(session, {
        door,
        closed,
        closedTitle: pending.config.closedTitle,
        closedNote: pending.config.closedNote,
        noteUri,
      });
      setPublished(next);
      setSaved(true);
    } catch (caught) {
      setError(
        errorMessage(caught) === SCOPE_UPGRADE_REQUIRED
          ? 'This session predates the entrance collection. Sign out and back in once, and it will work.'
          : errorMessage(caught),
      );
    } finally {
      setSaving(false);
    }
  };

  const saveNote = async () => {
    if (!session || !draft) return;
    setSavingNote(true);
    setError(null);
    try {
      const { writeUpdateNote } = await import('@/lib/api-client');
      const written = await writeUpdateNote(
        session,
        { version: draft.version.trim(), title: draft.title.trim(), items: draft.items },
        draft.uri,
      );
      setDraft(null);
      /* Publishing a brand-new note selects it. Editing the live one leaves it
         live. Neither is saved until the panel above is saved, so a note can
         be written and looked at before anybody sees it. */
      if (!draft.uri) setNoteUri(written.uri);
      await refresh();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSavingNote(false);
    }
  };

  const removeNote = async (note: UpdateNote) => {
    if (!session) return;
    if (!window.confirm(`Delete “${noteLabel(note)}”? This cannot be undone.`)) return;
    setError(null);
    try {
      const { deleteUpdateNote } = await import('@/lib/api-client');
      await deleteUpdateNote(session, note.uri);
      if (noteUri === note.uri) setNoteUri(null);
      await refresh();
    } catch (caught) {
      setError(errorMessage(caught));
    }
  };

  const editItem = (index: number, patch: Partial<UpdateNoteItem>) => {
    setDraft((current) =>
      current
        ? {
            ...current,
            items: current.items.map((item, i) =>
              i === index ? { ...item, ...patch } : item,
            ),
          }
        : current,
    );
  };

  if (loading) {
    return (
      <section className={styles.panel}>
        <h2 className={styles.panelTitle}>The front door</h2>
        <p className={styles.help}>Reading the published settings…</p>
      </section>
    );
  }

  return (
    <>
      <section className={styles.panel}>
        <h2 className={styles.panelTitle}>The front door</h2>
        <p className={styles.help}>
          What a first-time visitor meets. Published to your repo and baked into
          the next build, so a change here reaches people on their next page
          load rather than on the next deploy.
        </p>

        <fieldset className={styles.group}>
          <legend className={styles.legend}>Face</legend>
          <div className={styles.chips}>
            {DOOR_STYLES.map((style) => (
              <button
                key={style}
                type="button"
                className={styles.chip}
                aria-pressed={door === style}
                onClick={() => setDoor(style)}
              >
                {DOOR_LABELS[style]}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className={styles.group}>
          <legend className={styles.legend}>Closed</legend>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              checked={closed}
              onChange={(event) => setClosed(event.target.checked)}
            />
            <span>Tape the door up and turn people away</span>
          </label>
          <p className={styles.help}>
            Every page is rewritten to the door — all routes, everyone, whether
            or not they have been here before — and the feed stops being served
            at all. Knocking gets a refusal and nothing else. It is not a
            security boundary: the records are public and reachable without this
            site. It is a closed door.
          </p>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              checked={doorkey}
              onChange={(event) => {
                setDoorkey(event.target.checked);
                setKey(event.target.checked);
              }}
            />
            <span>Keep a doorkey on this browser</span>
          </label>
          <p className={styles.help}>
            A cookie that walks you past the gate for a day. Take one before you
            close the site, or the only ways back in are this page and a deploy.
          </p>
          {closed && (
            <div className={styles.fields}>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Sign</span>
                <input
                  className={styles.input}
                  value={closedTitle}
                  maxLength={40}
                  onChange={(event) => setClosedTitle(event.target.value)}
                  placeholder={DEFAULT_CONFIG.closedTitle}
                />
              </label>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Small print</span>
                <input
                  className={styles.input}
                  value={closedNote}
                  maxLength={80}
                  onChange={(event) => setClosedNote(event.target.value)}
                  placeholder={DEFAULT_CONFIG.closedNote}
                />
              </label>
            </div>
          )}
        </fieldset>

        <fieldset className={styles.group}>
          <legend className={styles.legend}>Taped to the door</legend>
          <div className={styles.chips}>
            <button
              type="button"
              className={styles.chip}
              aria-pressed={noteUri === null}
              onClick={() => setNoteUri(null)}
            >
              Nothing
            </button>
            {notes.map((note) => (
              <button
                key={note.uri}
                type="button"
                className={styles.chip}
                aria-pressed={noteUri === note.uri}
                onClick={() => setNoteUri(note.uri)}
              >
                {noteLabel(note)}
              </button>
            ))}
          </div>
          {!notes.length && (
            <p className={styles.help}>No notes written yet.</p>
          )}
        </fieldset>

        <div className={styles.row}>
          <button
            type="button"
            className={styles.save}
            onClick={save}
            disabled={saving || !dirty}
          >
            {saving ? 'Publishing…' : dirty ? 'Publish' : 'Published'}
          </button>
          <button
            type="button"
            className={styles.secondary}
            onClick={() => setPreviewDoor(pending)}
          >
            Preview the door
          </button>
        </div>

        {saved && !dirty && (
          <p className={styles.ok}>
            Published. Visitors pick it up within a minute; a deploy bakes it in.
          </p>
        )}
        {error && <p className={styles.error}>{error}</p>}
        <p className={styles.help}>
          Preview runs the real entrance over this page — same component, same
          stylesheet — from the settings above, saved or not.
          {decorationsFor(pending).length
            ? ` Currently showing: ${decorationsFor(pending).join(', ')}.`
            : ''}
        </p>
      </section>

      <section className={styles.panel}>
        <h2 className={styles.panelTitle}>What&rsquo;s new notes</h2>
        <p className={styles.help}>
          One record per note. Writing one does not put it on the door — pick it
          under <em>Taped to the door</em> above and publish.
        </p>

        {notes.length > 0 && (
          <ul className={styles.noteList}>
            {notes.map((note) => (
              <li key={note.uri} className={styles.noteRow}>
                <span className={styles.noteName}>
                  {noteLabel(note)}
                  {noteUri === note.uri && <span className={styles.live}>on the door</span>}
                </span>
                <span className={styles.noteActions}>
                  <button
                    type="button"
                    className={styles.link}
                    onClick={() => setPreviewNote(note)}
                  >
                    Preview
                  </button>
                  <button
                    type="button"
                    className={styles.link}
                    onClick={() =>
                      setDraft({
                        uri: note.uri,
                        version: note.version,
                        title: note.title,
                        items: note.items.map((item) => ({ ...item })),
                      })
                    }
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className={`${styles.link} ${styles.danger}`}
                    onClick={() => void removeNote(note)}
                  >
                    Delete
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}

        {!draft && (
          <button
            type="button"
            className={styles.secondary}
            onClick={() => setDraft({ ...BLANK_DRAFT, items: [{ ...BLANK_ITEM }] })}
          >
            Write a note
          </button>
        )}

        {draft && (
          <div className={styles.editor}>
            <div className={styles.fields}>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Heading</span>
                <input
                  className={styles.input}
                  value={draft.title}
                  maxLength={60}
                  onChange={(event) =>
                    setDraft({ ...draft, title: event.target.value })
                  }
                />
              </label>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Version</span>
                <input
                  className={styles.input}
                  value={draft.version}
                  maxLength={16}
                  placeholder="2.4"
                  onChange={(event) =>
                    setDraft({ ...draft, version: event.target.value })
                  }
                />
              </label>
            </div>
            <p className={styles.help}>
              The heading reads &ldquo;{draft.title || "What's new"}
              {draft.version ? ` in ${draft.version}` : ''}&rdquo;. The version
              goes in the heading rather than above it — a capitalised label with
              a version and a date in it is the house style of every changelog
              nobody reads.
            </p>

            {draft.items.map((item, index) => (
              <div key={index} className={styles.item}>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Lead {index + 1}</span>
                  <input
                    className={styles.input}
                    value={item.lead}
                    maxLength={60}
                    placeholder="Swipe to react."
                    onChange={(event) => editItem(index, { lead: event.target.value })}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>The rest of it</span>
                  <textarea
                    className={styles.textarea}
                    value={item.body}
                    maxLength={200}
                    rows={2}
                    placeholder="Drag any flush sideways to put a reaction on it."
                    onChange={(event) => editItem(index, { body: event.target.value })}
                  />
                </label>
                {draft.items.length > 1 && (
                  <button
                    type="button"
                    className={`${styles.link} ${styles.danger}`}
                    onClick={() =>
                      setDraft({
                        ...draft,
                        items: draft.items.filter((_, i) => i !== index),
                      })
                    }
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}

            <div className={styles.row}>
              {draft.items.length < 8 && (
                <button
                  type="button"
                  className={styles.secondary}
                  onClick={() =>
                    setDraft({ ...draft, items: [...draft.items, { ...BLANK_ITEM }] })
                  }
                >
                  Add a line
                </button>
              )}
              <button
                type="button"
                className={styles.secondary}
                onClick={() =>
                  setPreviewNote({
                    uri: draft.uri ?? 'at://draft',
                    version: draft.version.trim(),
                    title: draft.title.trim() || "What's new",
                    items: draft.items.filter((item) => item.lead || item.body),
                    createdAt: new Date().toISOString(),
                  })
                }
              >
                Preview
              </button>
              <button
                type="button"
                className={styles.save}
                onClick={saveNote}
                disabled={savingNote || !draft.title.trim()}
              >
                {savingNote ? 'Saving…' : draft.uri ? 'Save changes' : 'Save note'}
              </button>
              <button
                type="button"
                className={styles.link}
                onClick={() => setDraft(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>

      {previewNote && previewNote.items.length > 0 && (
        <div
          className={styles.previewScrim}
          role="dialog"
          aria-modal="true"
          aria-label="Note preview"
          onClick={() => setPreviewNote(null)}
        >
          <div
            className={styles.previewCard}
            onClick={(event) => event.stopPropagation()}
          >
            <EntranceNote
              note={previewNote}
              onClose={() => setPreviewNote(null)}
              closeLabel="Close preview"
            />
          </div>
        </div>
      )}

      {previewDoor && (
        <Entrance preview={previewDoor} onPreviewEnd={() => setPreviewDoor(null)} />
      )}
    </>
  );
}
