/**
 * What is being marked on the revision on screen: the drafts, the sealed layers, the comments and
 * the tool in hand. The sheet, the list beside it and the decision all read from here.
 */
import {
  MARKUP_LIMITS,
  MARKUP_UNIT,
  type AttachmentResponse,
  type MarkupColour,
  type MarkupLayer,
  type ReviewComment,
  type ReviewDrafts,
  type SubmittalDetail,
} from '@pm/contracts';
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useApiClient } from '../../../api/api-client-context';
import { useSignedInUser } from '../../auth/session-context';
import { useRevisionFiles } from '../file-queries';
import type { DraftSnapshot, DraftStore } from './draft-store';
import { useCommentCommands, useComments, useLayers } from './queries';
import { pointsLeft } from './stroke';
import type { Tool } from './tools';
import { useDraftStores } from './use-draft-stores';
import { useWriting } from './use-writing';

export interface FileMarks {
  readonly fileId: string;
  readonly filename: string;
  /** The copy that is drawn on; null while there is none. */
  readonly canvasFileId: string | null;
  readonly isPending: boolean;
  readonly hasFailed: boolean;
  /** The caller's own open layer; absent for a reader. */
  readonly store: DraftStore | undefined;
  readonly draft: DraftSnapshot | undefined;
  readonly colour: MarkupColour;
  /** Every other layer that may be seen: sealed ones, and a colleague's open one. */
  readonly layers: readonly MarkupLayer[];
  readonly retry: () => void;
}

export interface NumberedComment extends ReviewComment {
  readonly number: number;
  readonly colour: MarkupColour;
}

export interface Selected {
  readonly fileId: string;
  readonly index: number;
}

export interface Focus {
  readonly fileId: string;
  readonly page: number;
  readonly x: number;
  readonly y: number;
  readonly nonce: number;
}

export interface Markup {
  readonly isEnabled: boolean;
  readonly submittal: SubmittalDetail;
  readonly canDraw: (fileId: string) => boolean;
  readonly canComment: boolean;
  readonly files: ReadonlyMap<string, FileMarks>;
  readonly comments: readonly NumberedComment[];
  readonly commentsFailed: boolean;
  readonly tool: Tool;
  readonly setTool: (tool: Tool) => void;
  readonly selected: Selected | undefined;
  readonly select: (selected: Selected | undefined) => void;
  /** The note being typed, and what may be done with it. */
  readonly note: ReturnType<typeof useWriting>;
  /** Whether a file takes no new mark of this tool: it holds as many marks, or points, as one may. */
  readonly isFull: (fileId: string, tool: Tool) => boolean;
  readonly commands: ReturnType<typeof useCommentCommands>;
  readonly hidden: ReadonlySet<string>;
  readonly toggle: (key: string) => void;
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
    client,
    revision,
    revisionId: submittal.revisionId,
    person: `${user.identityId}:${user.organisationId ?? ''}`,
    files: marked.map((file, i) => ({ fileId: file.id, data: layers[i]?.data })),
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

  const [tool, setTool] = useState<Tool>('pan');
  const [selected, select] = useState<Selected>();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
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
    tool,
    setTool: (next) => {
      setTool(next);
      if (next !== 'select') select(undefined);
    },
    selected,
    select,
    note,
    isFull: (fileId, next) => {
      const marks = files.get(fileId)?.draft?.annotations ?? [];
      if (next === 'pan' || next === 'select' || next === 'comment') return false;
      return marks.length >= MARKUP_LIMITS.annotations || (next === 'pen' && pointsLeft(marks) < 2);
    },
    commands,
    hidden,
    toggle: (key) => {
      setHidden((now) => {
        const next = new Set(now);
        if (!next.delete(key)) next.add(key);
        return next;
      });
    },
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
  return <MarkupContext.Provider value={value}>{children}</MarkupContext.Provider>;
}
