import { fitNote } from './geometry';
/**
 * The words being typed on the sheet, one note at a time. A press elsewhere finishes it and does
 * nothing more, and an answer from the server closes only the note that was sent: typed words are
 * never replaced or thrown away by something else.
 */
import { MARKUP_LIMITS, type MarkupAnnotation } from '@pm/contracts';
import { useEffect, useRef, useState } from 'react';
import { UNSENT_PREFIX } from '../../../api/unsent-work';
import type { DraftStore } from './draft-store';
import type { useCommentCommands } from './queries';
import type { NewWriting, Writing } from './writing';

interface Typed {
  /** Whose words, on which revision. */
  readonly owner: string;
  readonly storeOf: (fileId: string) => DraftStore | undefined;
  readonly commands: ReturnType<typeof useCommentCommands>;
}

export function useWriting({ owner, storeOf, commands }: Typed) {
  const noteKey = `${UNSENT_PREFIX}-note:${owner}`;
  // A comment typed before a lost session is offered again.
  const [writing, setWriting] = useState<Writing | undefined>(() => {
    const kept = window.sessionStorage.getItem(noteKey);
    if (kept === null) return undefined;
    try {
      return { ...(JSON.parse(kept) as Writing), id: 0 };
    } catch {
      return undefined;
    }
  });
  const latest = useRef(writing);
  useEffect(() => {
    latest.current = writing;
  });
  const opened = useRef(0);
  // Known at once, where the mutation's own state follows a moment later.
  const sent = useRef<number>(undefined);
  const isSending = commands.add.isPending || commands.change.isPending;

  const write = (next: Writing | undefined) => {
    latest.current = next;
    setWriting(next);
    if (next?.kind === 'comment' && next.value !== '') {
      window.sessionStorage.setItem(noteKey, JSON.stringify(next));
    } else window.sessionStorage.removeItem(noteKey);
  };

  const discard = () => {
    write(undefined);
    commands.add.reset();
    commands.change.reset();
  };

  const placeNote = (note: Extract<Writing, { kind: 'text' }>): boolean => {
    const store = storeOf(note.fileId);
    if (!store) return false;
    const marks = store.getSnapshot().annotations;
    const words = note.value.slice(0, MARKUP_LIMITS.textLength);
    const rect = [...fitNote(note.rect, words, note.aspect)] as [number, number, number, number];
    const mark: MarkupAnnotation = {
      page: note.page,
      kind: 'text',
      geometry: { rect },
      text: words,
    };
    const isBlank = note.value.trim() === '';
    if (!isBlank || note.index !== undefined) {
      const next = isBlank
        ? marks.filter((_, i) => i !== note.index)
        : note.index === undefined
          ? [...marks, mark]
          : marks.map((old, i) => (i === note.index ? mark : old));
      if (!store.change(next)) return false;
    }
    discard();
    return true;
  };

  /** Keeps what was written. False when it could not be taken. */
  const finish = (): boolean => {
    if (!writing) return true;
    if (writing.kind === 'text') return placeNote(writing);
    const value = writing.value.trim();
    if (value === '') {
      discard();
      return true;
    }
    if (isSending || sent.current !== undefined) return false;
    const { id } = writing;
    const done = {
      onSuccess: () => {
        if (latest.current?.id === id) write(undefined);
      },
      onSettled: () => {
        sent.current = undefined;
      },
    };
    sent.current = id;
    if (writing.comment) commands.change.mutate({ comment: writing.comment, body: value }, done);
    else {
      const lang = /\p{Script=Arabic}/u.test(value) ? 'ar' : 'en';
      commands.add.mutate({ body: value, lang, anchor: writing.anchor }, done);
    }
    return true;
  };

  /** Starts a new note; while another one holds words, that one is finished instead. */
  const open = (next: NewWriting) => {
    if (writing && writing.value.trim() !== '') {
      finish();
      return;
    }
    discard();
    opened.current += 1;
    write({ ...next, id: opened.current });
  };

  return { writing, open, write, finish, discard, isSending };
}
