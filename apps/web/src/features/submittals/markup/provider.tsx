/**
 * What is being marked on the revision on screen: the drafts, the sealed layers, the comments and
 * the tool in hand. The sheet, the list beside it and the decision all read from here.
 */
import {
  MARKUP_UNIT,
  type AttachmentResponse,
  type MarkupColour,
  type ReviewComment,
  type ReviewDrafts,
  type SubmittalDetail,
} from '@pm/contracts';
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useApiClient } from '../../../api/api-client-context';
import { useSignedInUser } from '../../auth/session-context';
import { useRevisionFiles } from '../file-queries';
import { isFileFull, MarkHostContext, useMarkTools, type FileMarks, type MarkHost } from './host';
import { draftIo, ownDraft, useCommentCommands, useComments, useLayers } from './queries';
import { useDraftStores } from './use-draft-stores';
import { useWriting } from './use-writing';

export interface NumberedComment extends ReviewComment {
  readonly number: number;
  readonly colour: MarkupColour;
}

export interface Focus {
  readonly fileId: string;
  readonly page: number;
  readonly x: number;
  readonly y: number;
  readonly nonce: number;
}

export interface Markup extends MarkHost {
  readonly isEnabled: boolean;
  readonly submittal: SubmittalDetail;
  readonly files: ReadonlyMap<string, FileMarks>;
  readonly commands: ReturnType<typeof useCommentCommands>;
  readonly commentsFailed: boolean;
  readonly focus: Focus | undefined;
  readonly reveal: (fileId: string, page: number, at: readonly [number, number]) => void;
  /** Marks or notes that are still on their way to the server. */
  readonly isUnsaved: boolean;
  /** What a decision recorded now would seal, as the server counts it. */
  readonly stepDrafts: ReviewDrafts | undefined;
  /**
   * Sends what is unsent and reads again what a decision takes with it. False when something is
   * still only here, and a decision must wait.
   */
  readonly prepare: () => Promise<boolean>;
  readonly isPreparing: boolean;
  readonly flush: () => Promise<void>;
}

const MarkupContext = createContext<Markup | undefined>(undefined);

export const useMarkup = (): Markup | undefined => useContext(MarkupContext);

interface ProviderProps {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
  /** A file the person asked for, and how to ask for another. */
  readonly chosenId: string | undefined;
  readonly onShowFile: (fileId: string) => void;
  readonly children: ReactNode;
}

export type { FileMarks, Selected } from './host';

export function MarkupProvider(props: ProviderProps) {
  const { projectId, submittal, chosenId, onShowFile, children } = props;
  const client = useApiClient();
  const user = useSignedInUser();
  const revision = useMemo(
    () => ({ projectId, submittalId: submittal.id, revisionNo: submittal.revisionNo }),
    [projectId, submittal.id, submittal.revisionNo],
  );
  // A draft of a submittal has not been sent to anyone who could mark it.
  const isEnabled = submittal.state !== 'draft';

  const attachments = useRevisionFiles(user, projectId, submittal.revisionId);
  const pdfs: readonly AttachmentResponse[] = (attachments.data ?? []).filter(
    (file) => file.status === 'clean' && file.contentType === 'application/pdf',
  );
  const named = new Set([...submittal.files.map((file) => file.attachmentId), chosenId]);
  const marked = isEnabled ? pdfs.filter((file) => named.has(file.id)) : [];
  const layers = useLayers(
    client,
    user,
    revision,
    marked.map((file) => file.id),
  );
  const comments = useComments(client, user, revision, isEnabled);
  const commands = useCommentCommands(client, user, revision);

  const { present, storeOf, colours } = useDraftStores({
    revisionId: submittal.revisionId,
    person: `${user.identityId}:${user.organisationId ?? ''}`,
    files: marked.map((file, i) => {
      const data = layers[i]?.data;
      return { fileId: file.id, own: data && { ...ownDraft(data), editable: data.editable } };
    }),
    ioOf: (fileId) => draftIo(client, revision, fileId),
  });

  const files = new Map<string, FileMarks>(
    marked.map((file, i) => {
      const query = layers[i];
      const data = query?.data;
      const store = storeOf(file.id);
      const mine = data?.data.find((layer) => layer.layerId === data.myDraftLayerId);
      return [
        file.id,
        {
          fileId: file.id,
          filename: file.filename,
          canvasFileId: data?.canvasFileId ?? null,
          isPending: query?.isPending ?? true,
          hasFailed: query?.isError ?? false,
          store,
          draft: store?.getSnapshot(),
          colour: colours[file.id] ?? mine?.colour ?? 'markup-1',
          layers: (data?.data ?? []).filter((layer) => !store || layer !== mine),
          retry: () => void query?.refetch(),
        },
      ];
    }),
  );

  const tools = useMarkTools();
  const [focus, setFocus] = useState<Focus>();
  const reveal: Markup['reveal'] = (fileId, page, [x, y]) => {
    onShowFile(fileId);
    setFocus((now) => ({
      fileId,
      page,
      x: x / MARKUP_UNIT,
      y: y / MARKUP_UNIT,
      nonce: (now?.nonce ?? 0) + 1,
    }));
  };
  const note = useWriting({
    owner: `${user.identityId}:${user.organisationId ?? ''}:${submittal.revisionId}`,
    storeOf,
    commands,
    reveal,
  });
  const { writing } = note;

  const ordered = [...(comments.data?.data ?? [])].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.commentId.localeCompare(b.commentId),
  );
  const colourOfCompany = new Map(
    [...files.values()].flatMap((file) =>
      file.layers.map((layer) => [layer.organisationId, layer.colour] as const),
    ),
  );
  const myColour = [...files.values()].find((file) => file.store)?.colour ?? 'markup-1';
  const numbered = ordered.map((comment, i) => ({
    ...comment,
    number: i + 1,
    colour: comment.mine ? myColour : (colourOfCompany.get(comment.organisationId) ?? 'markup-2'),
  }));

  const [isPreparing, setPreparing] = useState(false);
  const flush = async () => {
    await Promise.all(present.map((store) => store.flush()));
  };
  const isUnsaved = present.some((store) => store.isDirty()) || writing !== undefined;

  const value: Markup = {
    isEnabled,
    submittal,
    canDraw: (fileId) => {
      const state = files.get(fileId)?.draft?.state;
      return state !== undefined && state !== 'closed';
    },
    canComment: comments.data?.editable === true,
    files,
    comments: numbered,
    commentsFailed: comments.isError,
    ...tools,
    note,
    isFull: (fileId, next) => isFileFull(files.get(fileId), next),
    commands,
    focus,
    reveal,
    isUnsaved,
    stepDrafts: comments.data?.stepDrafts ?? undefined,
    isPreparing,
    prepare: async () => {
      setPreparing(true);
      try {
        await flush();
        await comments.refetch();
        return !present.some((store) => store.isDirty()) && writing === undefined;
      } finally {
        setPreparing(false);
      }
    },
    flush,
  };
  return (
    <MarkupContext.Provider value={value}>
      <MarkHostContext.Provider value={value}>{children}</MarkHostContext.Provider>
    </MarkupContext.Provider>
  );
}
