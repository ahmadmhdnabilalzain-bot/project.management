import type { FormSubmissionDetail } from '@pm/contracts';
import { useRef, useState } from 'react';
import { useSignedInUser } from '../auth/session-context';
import { formDraftKey } from './draft-storage';
import type { Values } from './model';

export type Update<T> = (previous: T) => T;

export interface Draft {
  readonly values: Values;
  /** The version of the record these answers are built on. */
  readonly rowVersion: number;
  /** How often the answers changed, and how far that is saved. */
  readonly edits: number;
  readonly savedEdits: number;
}

export const isUnsaved = (draft: Draft): boolean => draft.edits !== draft.savedEdits;

function kept(key: string): Draft | undefined {
  try {
    const found = JSON.parse(window.sessionStorage.getItem(key) ?? '') as Partial<Draft>;
    if (typeof found.rowVersion !== 'number' || typeof found.values !== 'object') return undefined;
    return { values: found.values, rowVersion: found.rowVersion, edits: 1, savedEdits: 0 };
  } catch {
    // Nothing kept, or nothing readable: the saved answers are shown.
    return undefined;
  }
}

function keep(key: string, draft: Draft): void {
  try {
    if (!isUnsaved(draft)) window.sessionStorage.removeItem(key);
    else {
      const { values, rowVersion } = draft;
      window.sessionStorage.setItem(key, JSON.stringify({ values, rowVersion }));
    }
  } catch {
    // A full or closed storage: the answers stay on screen, and leaving is still asked about.
  }
}

/**
 * The answers on screen. `now()` is current inside work that waits on the server, where the
 * rendered values are already old.
 */
export function useDraft(submission: FormSubmissionDetail) {
  const key = formDraftKey(useSignedInUser().identityId, submission.id);
  const [first] = useState<Draft>(
    () =>
      kept(key) ?? {
        values: submission.values,
        rowVersion: submission.rowVersion,
        edits: 0,
        savedEdits: 0,
      },
  );
  const held = useRef(first);
  const [draft, setDraft] = useState(first);
  const put = (update: Update<Draft>) => {
    held.current = update(held.current);
    keep(key, held.current);
    setDraft(held.current);
  };
  return {
    draft,
    now: () => held.current,
    change: (update: Update<Values>) => {
      put((d) => ({ ...d, values: update(d.values), edits: d.edits + 1 }));
    },
    /** The server holds what was there after `edits` changes. */
    saved: (rowVersion: number, edits: number) => {
      put((d) => ({ ...d, rowVersion, savedEdits: edits }));
    },
    /** What is on screen is kept, on top of the newer version. */
    rebase: (rowVersion: number) => {
      put((d) => ({ ...d, rowVersion }));
    },
    /** What is on screen is given up for what the server holds. */
    adopt: (from: FormSubmissionDetail) => {
      put((d) => ({
        values: from.values,
        rowVersion: from.rowVersion,
        edits: d.edits,
        savedEdits: d.edits,
      }));
    },
  };
}
