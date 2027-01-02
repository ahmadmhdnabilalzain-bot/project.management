/**
 * One draft store for each file the caller may draw on. They outlive the screen: leaving for
 * another page does not stop a save half way, and coming back finds what was drawn.
 */
import type { MarkupColour, MarkupDocument } from '@pm/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useReducer, useState } from 'react';
import { holdUnsent, UNSENT_PREFIX } from '../../../api/unsent-work';
import { DraftStore, type Saved } from './draft-store';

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

/** How one file's draft is read and replaced. */
export interface DraftIo {
  readonly write: (
    document: MarkupDocument,
    rowVersion: number,
    layerId?: string | null,
  ) => Promise<Written>;
  readonly read: () => Promise<Saved>;
}

type Written = Saved & { readonly colour: MarkupColour };

interface Drafted {
  readonly revisionId: string;
  /** Whose drafts these are: another person or company never sees them. */
  readonly person: string;
  readonly files: readonly {
    readonly fileId: string;
    /** Absent until the server has said what the caller holds. */
    readonly own: (Saved & { readonly editable: boolean }) | undefined;
  }[];
  readonly ioOf: (fileId: string) => DraftIo;
}

export function useDraftStores({ revisionId, person, files, ioOf }: Drafted) {
  const stores = storesOf(useQueryClient());
  const keyOf = (fileId: string) => `${UNSENT_PREFIX}:${person}:${revisionId}:${fileId}`;
  const [, changed] = useReducer((count: number) => count + 1, 0);
  const [colours, setColours] = useState<Readonly<Record<string, MarkupColour>>>({});

  // A store is made where the caller may draw, and dropped once nothing of theirs is left.
  useEffect(() => {
    let hasChanged = false;
    for (const { fileId, own } of files) {
      if (!own) continue;
      const key = keyOf(fileId);
      const store = stores.get(key);
      const { editable, ...server } = own;
      // Marks that never reached the server stay readable after the right to draw is gone.
      const isLeft = !editable && window.sessionStorage.getItem(key) !== null;
      if (!store && (editable || isLeft)) {
        const io = ioOf(fileId);
        const write = async (
          document: MarkupDocument,
          rowVersion: number,
          layerId?: string | null,
        ) => {
          const saved = await io.write(document, rowVersion, layerId);
          setColours((now) => ({ ...now, [fileId]: saved.colour }));
          return saved;
        };
        const options = { server, write, read: io.read, key };
        const made = new DraftStore({ ...options, storage: window.sessionStorage });
        if (isLeft) made.close();
        stores.set(key, made);
        hasChanged = true;
      } else if (store && editable) {
        store.adopt(server);
      } else if (store) {
        // The layer is not the caller's to write any more. Unsent marks stay on the screen.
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

  /** Forgets a draft that the server no longer holds, so that the next one starts afresh. */
  const drop = (fileId: string) => {
    stores.get(keyOf(fileId))?.dispose();
    stores.delete(keyOf(fileId));
    // Marks that never got through went with the layer: they must not come back over the next.
    window.sessionStorage.removeItem(keyOf(fileId));
    changed();
  };

  return { present, storeOf, colours, drop };
}
