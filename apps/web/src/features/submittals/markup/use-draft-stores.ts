/**
 * One draft store for each file the caller may draw on. They outlive the screen: leaving for
 * another page does not stop a save half way, and coming back finds what was drawn.
 */
import type { MarkupColour, MarkupLayersResponse } from '@pm/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useReducer, useState } from 'react';
import type { ApiClient } from '../../../api/client';
import { holdUnsent, UNSENT_PREFIX } from '../../../api/unsent-work';
import { DraftStore } from './draft-store';
import { draftIo, ownDraft, type Revision } from './queries';

const registry = new WeakMap<object, Map<string, DraftStore>>();

function storesOf(owner: object): Map<string, DraftStore> {
  let stores = registry.get(owner);
  if (!stores) {
    const made = new Map<string, DraftStore>();
    stores = made;
    registry.set(owner, made);
    holdUnsent({
      send: () => Promise.all([...made.values()].map((store) => store.flush())),
      drop: () => {
        made.forEach((store) => {
          store.dispose();
        });
        made.clear();
      },
    });
  }
  return stores;
}

interface Drafted {
  readonly client: ApiClient;
  readonly revision: Revision;
  readonly revisionId: string;
  /** Whose drafts these are: another person or company never sees them. */
  readonly person: string;
  readonly files: readonly {
    readonly fileId: string;
    readonly data: MarkupLayersResponse | undefined;
  }[];
}

export function useDraftStores({ client, revision, revisionId, person, files }: Drafted) {
  const stores = storesOf(useQueryClient());
  const keyOf = (fileId: string) => `${UNSENT_PREFIX}:${person}:${revisionId}:${fileId}`;
  const [, changed] = useReducer((count: number) => count + 1, 0);
  const [colours, setColours] = useState<Readonly<Record<string, MarkupColour>>>({});

  // A store is made where the caller may draw, and dropped once nothing of theirs is left.
  useEffect(() => {
    let hasChanged = false;
    for (const { fileId, data } of files) {
      if (!data) continue;
      const key = keyOf(fileId);
      const store = stores.get(key);
      // Marks that never reached the server stay readable after the step has been taken away.
      const isLeft = !data.editable && window.sessionStorage.getItem(key) !== null;
      if (!store && (data.editable || isLeft)) {
        const io = draftIo(client, revision, fileId);
        const write: typeof io.write = async (document, rowVersion) => {
          const saved = await io.write(document, rowVersion);
          setColours((now) => ({ ...now, [fileId]: saved.colour }));
          return saved;
        };
        const options = { server: ownDraft(data), write, read: io.read, key };
        const made = new DraftStore({ ...options, storage: window.sessionStorage });
        if (isLeft) made.close();
        stores.set(key, made);
        hasChanged = true;
      } else if (store && data.editable) {
        store.adopt(ownDraft(data));
      } else if (store) {
        // The step is not the caller's any more. Unsent marks stay on the screen.
        if (store.isDirty()) store.close();
        else {
          store.dispose();
          stores.delete(key);
          hasChanged = true;
        }
      }
    }
    if (hasChanged) changed();
  });

  const storeOf = (fileId: string) => stores.get(keyOf(fileId));
  const present = files.flatMap(({ fileId }) => storeOf(fileId) ?? []);
  const subscribed = files.map(({ fileId }) => (storeOf(fileId) ? '1' : '0')).join('');
  useEffect(() => {
    const ends = present.map((store) => store.subscribe(changed));
    // A store may have moved on between being drawn and being listened to.
    changed();
    return () => {
      for (const end of ends) end();
    };
    // Which stores exist is what `subscribed` says.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subscribed, revisionId]);

  return { present, storeOf, colours };
}
