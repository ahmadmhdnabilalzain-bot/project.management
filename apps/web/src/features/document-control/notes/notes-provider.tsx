/**
 * The notes of the revision on screen, as a host for the sheet's drawing tools: the caller's
 * private layer and its autosave, what may be seen beside it, and sharing and deleting.
 */
import type { DrawingNoteLayer, DrawingNotesResponse } from '@pm/contracts';
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useApiClient } from '../../../api/api-client-context';
import { useOperationKey } from '../../../api/use-operation-key';
import { useSignedInUser } from '../../auth/session-context';
import {
  isFileFull,
  MarkHostContext,
  useMarkTools,
  type FileMarks,
  type MarkHost,
} from '../../submittals/markup/host';
import type { DraftStore } from '../../submittals/markup/draft-store';
import { useDraftStores } from '../../submittals/markup/use-draft-stores';
import { useWriting } from '../../submittals/markup/use-writing';
import type { SheetLayer } from '../sheet-layer';
import {
  deleteNote,
  forgetOwnLayer,
  noteIo,
  notesKey,
  ownDraft,
  ownLayer,
  shareNote,
  useNotes,
  type NotedRevision,
} from './note-queries';

export interface Notes {
  readonly revisionId: string;
  readonly host: MarkHost;
  /** The file the notes lie on; undefined until known, or where there is none. */
  readonly fileId: string | undefined;
  readonly data: DrawingNotesResponse | undefined;
  readonly error: Error | null;
  readonly retry: () => void;
  /** The caller may write now. */
  readonly isEditable: boolean;
  readonly mine: FileMarks<DrawingNoteLayer> | undefined;
  /** The place of typed words the viewer was asked to bring into view. */
  readonly focus: SheetLayer['focus'];
  readonly share: UseMutationResult;
  readonly remove: UseMutationResult<unknown, Error, DrawingNoteLayer>;
}

const NotesContext = createContext<Notes | undefined>(undefined);

/** Undefined outside a revision that can carry notes. */
export const useNotesOfSheet = (): Notes | undefined => useContext(NotesContext);

interface ProviderProps extends NotedRevision {
  /** The revision is or was published: only such a one has notes. */
  readonly isOffered: boolean;
  readonly children: ReactNode;
}

export function NotesProvider({ isOffered, children, ...revision }: ProviderProps) {
  const client = useApiClient();
  const user = useSignedInUser();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  const query = useNotes(user, revision, isOffered);
  const data = query.data;
  const fileId = data?.canvasFileId ?? undefined;
  const person = `${user.identityId}:${user.organisationId ?? ''}`;
  const { storeOf, colours, drop } = useDraftStores({
    revisionId: revision.revisionId,
    person,
    files: fileId ? [{ fileId, own: data && { ...ownDraft(data), editable: data.editable } }] : [],
    ioOf: () => noteIo(client, queries, user, revision),
  });

  const store = fileId ? storeOf(fileId) : undefined;
  const own = data && ownLayer(data);
  const file: FileMarks<DrawingNoteLayer> | undefined = fileId
    ? {
        fileId,
        filename: '',
        canvasFileId: fileId,
        isPending: query.isPending,
        hasFailed: query.isError,
        store,
        draft: store?.getSnapshot(),
        colour: colours[fileId] ?? own?.colour ?? 'markup-1',
        // A layer begun elsewhere is shown beside this screen's until the store takes it up.
        layers: (data?.data ?? []).filter((layer) => layer.layerId !== store?.layer()),
        retry: () => void query.refetch(),
      }
    : undefined;
  const files = new Map(file ? [[file.fileId, file]] : []);

  const tools = useMarkTools(revision.revisionId);
  // Of one revision: another has its own pages.
  const [asked, setAsked] = useState<{ revisionId: string; focus: SheetLayer['focus'] }>();
  const note = useWriting({
    owner: `${person}:${revision.revisionId}`,
    storeOf,
    reveal: (_, page, [x, y]) => {
      setAsked((before) => ({
        revisionId: revision.revisionId,
        focus: { page, x, y, nonce: (before?.focus?.nonce ?? 0) + 1 },
      }));
    },
  });
  const canDraw = (id: string) => {
    const state = files.get(id)?.draft?.state;
    return state !== undefined && state !== 'closed';
  };
  const host: MarkHost = {
    ...tools,
    canDraw,
    canComment: false,
    comments: [],
    files,
    note,
    isFull: (id, tool) => isFileFull(files.get(id), tool),
  };

  const read = () => queries.invalidateQueries({ queryKey: notesKey(user, revision) });

  /**
   * Ends the private layer: `send` makes it a shared copy or removes it. Its store takes no mark
   * from here on, where one would belong to neither, and once the server has answered it is
   * dropped: the next mark starts a new layer. A refusal gives the store back as it was.
   */
  const endLayer = async (ending: DraftStore, send: () => Promise<unknown>) => {
    const release = ending.hold();
    try {
      await send();
    } catch (error) {
      release();
      throw error;
    }
    // Said here too: the read that follows may fail, and the next store is made from the cache.
    await forgetOwnLayer(queries, notesKey(user, revision), ending.layer());
    await queries.refetchQueries({ queryKey: notesKey(user, revision) });
    if (fileId) drop(fileId);
  };

  const share = useMutation({
    mutationFn: async (_: unknown) => {
      if (!store) return;
      await endLayer(store, async () => {
        await store.flush();
        // The layer whose marks are on the screen, never another that has taken its place.
        const layerId = store.layer();
        // What is shared is what is on this screen, or nothing.
        if (!layerId || store.isDirty()) throw new NotAllSavedError();
        const layer = { layerId, rowVersion: store.version() };
        await shareNote(client, revision, { ...layer, key: keyFor([layerId, layer.rowVersion]) });
      });
    },
    onError: read,
  });

  const remove = useMutation({
    mutationFn: async (layer: DrawingNoteLayer) => {
      if (layer.layerId !== store?.layer()) {
        const rowVersion = layer.rowVersion ?? 0;
        await deleteNote(client, revision, { layerId: layer.layerId, rowVersion });
        await read();
        return;
      }
      await endLayer(store, async () => {
        await store.flush();
        const rowVersion = store.version();
        await deleteNote(client, revision, { layerId: layer.layerId, rowVersion });
      });
    },
    onError: read,
  });

  // What was said of one revision's sharing or deleting is not said of another's.
  const { reset: forgetShare } = share;
  const { reset: forgetRemove } = remove;
  useEffect(() => {
    forgetShare();
    forgetRemove();
  }, [revision.revisionId, forgetShare, forgetRemove]);

  const notes: Notes = {
    revisionId: revision.revisionId,
    host,
    fileId,
    data,
    error: query.error,
    retry: () => void query.refetch(),
    isEditable: data?.editable === true,
    mine: file,
    focus: asked?.revisionId === revision.revisionId ? asked.focus : undefined,
    share,
    remove,
  };

  return (
    <NotesContext.Provider value={isOffered ? notes : undefined}>
      <MarkHostContext.Provider value={isOffered ? host : undefined}>
        {children}
      </MarkHostContext.Provider>
    </NotesContext.Provider>
  );
}

/** Something on the screen has not reached the server, so it cannot be shared yet. */
export class NotAllSavedError extends Error {}
