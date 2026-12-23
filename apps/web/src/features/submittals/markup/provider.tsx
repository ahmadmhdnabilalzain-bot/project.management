/**
 * What is being marked on the revision on screen: the drafts, the sealed layers, the comments and
 * the tool in hand. The sheet, the list beside it and the decision all read from here.
 */
import {
  MARKUP_UNIT,
  type AttachmentResponse,
  type CommentAnchor,
  type MarkupAnnotation,
  type MarkupColour,
  type MarkupLayer,
  type ReviewComment,
  type SubmittalDetail,
} from '@pm/contracts';
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useApiClient } from '../../../api/api-client-context';
import { useSignedInUser } from '../../auth/session-context';
import { useRevisionFiles } from '../file-queries';
import type { DraftSnapshot, DraftStore } from './draft-store';
import { useCommentCommands, useComments, useLayers } from './queries';
import type { Tool } from './tools';
import { useDraftStores } from './use-draft-stores';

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

/** A note being typed on the sheet: a text of a mark, or a comment. */
export type Writing =
  | {
      readonly kind: 'text';
      readonly fileId: string;
      readonly page: number;
      readonly rect: readonly [number, number, number, number];
      /** The mark being rewritten; absent for a new one. */
      readonly index?: number;
      readonly value: string;
    }
  | {
      readonly kind: 'comment';
      readonly anchor: CommentAnchor;
      readonly comment?: ReviewComment;
      readonly value: string;
    };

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
  readonly writing: Writing | undefined;
  readonly write: (writing: Writing | undefined) => void;
  /** Keeps what was written. False when it could not be taken. */
  readonly finishWriting: () => boolean;
  readonly commands: ReturnType<typeof useCommentCommands>;
  readonly hidden: ReadonlySet<string>;
  readonly toggle: (key: string) => void;
  readonly focus: Focus | undefined;
  readonly reveal: (fileId: string, page: number, at: readonly [number, number]) => void;
  /** Marks or notes that are still on their way to the server. */
  readonly isUnsaved: boolean;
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
  const [writing, setWriting] = useState<Writing>();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [focus, setFocus] = useState<Focus>();
  const noteKey = `pm.markup-note:${user.identityId}:${user.organisationId ?? ''}:${submittal.revisionId}`;

  // A comment typed before a lost session is offered again.
  const [isRestored, setRestored] = useState(false);
  if (!isRestored) {
    setRestored(true);
    const kept = window.sessionStorage.getItem(noteKey);
    if (kept !== null) {
      try {
        setWriting(JSON.parse(kept) as Writing);
      } catch {
        window.sessionStorage.removeItem(noteKey);
      }
    }
  }

  const write = (next: Writing | undefined) => {
    setWriting(next);
    if (next?.kind === 'comment' && next.value !== '') {
      window.sessionStorage.setItem(noteKey, JSON.stringify(next));
    } else window.sessionStorage.removeItem(noteKey);
  };

  const finishWriting = (): boolean => {
    if (!writing) return true;
    const value = writing.value.trim();
    if (writing.kind === 'text') {
      const store = files.get(writing.fileId)?.store;
      if (!store) return false;
      const marks = store.getSnapshot().annotations;
      const rect = [...writing.rect] as [number, number, number, number];
      const note: MarkupAnnotation = {
        page: writing.page,
        kind: 'text',
        geometry: { rect },
        text: writing.value,
      };
      if (value === '') {
        if (writing.index !== undefined) {
          store.change(marks.filter((_, i) => i !== writing.index));
        }
      } else {
        const next =
          writing.index === undefined
            ? [...marks, note]
            : marks.map((mark, i) => (i === writing.index ? note : mark));
        if (!store.change(next)) return false;
      }
      write(undefined);
      return true;
    }
    if (value === '') return false;
    const done = {
      onSuccess: () => {
        write(undefined);
      },
    };
    if (writing.comment) commands.change.mutate({ comment: writing.comment, body: value }, done);
    else {
      const lang = /\p{Script=Arabic}/u.test(value) ? 'ar' : 'en';
      commands.add.mutate({ body: value, lang, anchor: writing.anchor }, done);
    }
    return true;
  };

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
    writing,
    write,
    finishWriting,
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
    reveal: (fileId, page, [x, y]) => {
      onShowFile(fileId);
      setFocus((now) => ({
        fileId,
        page,
        x: x / MARKUP_UNIT,
        y: y / MARKUP_UNIT,
        nonce: (now?.nonce ?? 0) + 1,
      }));
    },
    isUnsaved,
    flush: async () => {
      await Promise.all(present.map((store) => store.flush()));
    },
  };
  return <MarkupContext.Provider value={value}>{children}</MarkupContext.Provider>;
}
