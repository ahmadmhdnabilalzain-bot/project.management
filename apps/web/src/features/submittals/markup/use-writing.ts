import { fitNote } from './geometry';
/**
 * The words being typed on the sheet, one note at a time. A press elsewhere finishes it and does
 * nothing more, and an answer from the server closes only the note that was sent: typed words are
 * never replaced or thrown away by something else.
 */
import { MARKUP_LIMITS, type MarkupAnnotation } from '@pm/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { UNSENT_PREFIX } from '../../../api/unsent-work';
import type { DraftStore } from './draft-store';
import type { useCommentCommands } from './queries';
import type { NewWriting, Writing } from './writing';

interface Typed {
  /** Whose words, on which revision. */
  readonly owner: string;
  readonly storeOf: (fileId: string) => DraftStore | undefined;
  /** Absent where nothing takes comments. */
  readonly commands?: ReturnType<typeof useCommentCommands> | undefined;
  /** Brings the place of a note into view, on whatever file and page it is. */
  readonly reveal: (fileId: string, page: number, at: readonly [number, number]) => void;
}

/** Words that exist only here. */
const isUnsent = (note: Writing | undefined): note is Writing =>
  note !== undefined &&
  note.value.trim() !== '' &&
  !(note.kind === 'text' && note.value === note.was);

/** Words typed before the page was left or the session lost. */
function keptWriting(noteKey: string): Writing | undefined {
  const kept = window.sessionStorage.getItem(noteKey);
  if (kept === null) return undefined;
  try {
    return { ...(JSON.parse(kept) as Writing), id: 0 };
  } catch {
    return undefined;
  }
}

export function useWriting({ owner, storeOf, commands, reveal }: Typed) {
  const noteKey = `${UNSENT_PREFIX}-note:${owner}`;
  // Offered again, and read anew where the words are another owner's.
  const [writing, setWriting] = useState(() => keptWriting(noteKey));
  const [readFor, setReadFor] = useState(noteKey);
  if (readFor !== noteKey) {
    setReadFor(noteKey);
    setWriting(keptWriting(noteKey));
  }
  const latest = useRef(writing);
  useEffect(() => {
    latest.current = writing;
  });
  const opened = useRef(0);
  // Known at once, where the mutation's own state follows a moment later.
  const sent = useRef<number>(undefined);
  const isSending = commands?.add.isPending === true || commands?.change.isPending === true;

  const write = (next: Writing | undefined) => {
    latest.current = next;
    setWriting(next);
    if (isUnsent(next)) {
      window.sessionStorage.setItem(noteKey, JSON.stringify(next));
    } else window.sessionStorage.removeItem(noteKey);
  };

  // The browser asks before the page closes over typed words.
  const isAtRisk = isUnsent(writing);
  useEffect(() => {
    if (!isAtRisk) return;
    const warn = (event: Event) => {
      // Signing out takes the kept words away first: the person has already answered.
      if (window.sessionStorage.getItem(noteKey) !== null) event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
    };
  }, [isAtRisk, noteKey]);

  // How many forms show the note: none when its file or page is not on the screen.
  const [shown, setShown] = useState(0);
  const hold = useCallback(() => {
    setShown((count) => count + 1);
    return () => {
      setShown((count) => count - 1);
    };
  }, []);
  const elsewhere = isAtRisk && shown === 0 ? writing : undefined;

  const goTo = () => {
    if (!writing) return;
    if (writing.kind === 'comment') {
      const { fileId, page, x, y } = writing.anchor;
      reveal(fileId, page, [x, y]);
    } else reveal(writing.fileId, writing.page, [writing.rect[0], writing.rect[1]]);
  };

  const discard = () => {
    write(undefined);
    commands?.add.reset();
    commands?.change.reset();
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
    // The mark that was being rewritten, unless others have changed the layer since.
    const old = note.index === undefined ? undefined : marks[note.index];
    const index = old && 'text' in old && old.text === note.was ? note.index : undefined;
    if (!isBlank || index !== undefined) {
      const next = isBlank
        ? marks.filter((_, i) => i !== index)
        : index === undefined
          ? [...marks, mark]
          : marks.map((kept, i) => (i === index ? mark : kept));
      if (!store.change(next)) return false;
    }
    discard();
    return true;
  };

  /** Keeps what was written. False when it could not be taken. */
  const finish = (): boolean => {
    if (!writing) return true;
    // Nothing is sent from a place the person cannot see.
    if (elsewhere) {
      goTo();
      return false;
    }
    if (writing.kind === 'text') return placeNote(writing);
    const value = writing.value.trim();
    if (value === '') {
      discard();
      return true;
    }
    if (!commands || isSending || sent.current !== undefined) return false;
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
      const attempt =
        writing.attempt?.body === value
          ? writing.attempt
          : { key: crypto.randomUUID(), body: value };
      write({ ...writing, attempt });
      const accepted = () => {
        const kept = window.sessionStorage.getItem(noteKey);
        if (kept?.includes(attempt.key)) window.sessionStorage.removeItem(noteKey);
      };
      const comment = { body: value, lang, anchor: writing.anchor } as const;
      commands.add.mutate({ ...comment, key: attempt.key, accepted }, done);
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

  return { writing, open, write, finish, discard, isSending, hold, elsewhere, goTo };
}
