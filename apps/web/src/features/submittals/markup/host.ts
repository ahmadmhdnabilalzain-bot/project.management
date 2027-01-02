/**
 * What the tools, the drawing surface, the keys and the forms on the sheet need, whatever is being
 * marked: a submittal under review, or an issued drawing.
 */
import { MARKUP_LIMITS, type MarkupColour, type MarkupLayer } from '@pm/contracts';
import { createContext, useContext, useState } from 'react';
import type { DraftSnapshot, DraftStore } from './draft-store';
import { pointsLeft } from './stroke';
import type { Tool } from './tools';
import type { useCommentCommands } from './queries';
import type { useWriting } from './use-writing';
import type { NumberedComment } from './provider';

/** Another layer, as the sheet draws it. */
export type SeenLayer = Pick<MarkupLayer, 'layerId' | 'organisationName' | 'colour' | 'document'>;

export interface FileMarks<Layer extends SeenLayer = MarkupLayer> {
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
  /** Every other layer that may be seen. */
  readonly layers: readonly Layer[];
  readonly retry: () => void;
}

export interface Selected {
  readonly fileId: string;
  readonly index: number;
}

export interface MarkHost {
  readonly canDraw: (fileId: string) => boolean;
  readonly canComment: boolean;
  readonly files: ReadonlyMap<string, FileMarks<SeenLayer>>;
  readonly comments: readonly NumberedComment[];
  /** Absent where nothing takes comments. */
  readonly commands?: ReturnType<typeof useCommentCommands> | undefined;
  readonly tool: Tool;
  readonly setTool: (tool: Tool) => void;
  readonly selected: Selected | undefined;
  readonly select: (selected: Selected | undefined) => void;
  /** The note being typed, and what may be done with it. */
  readonly note: ReturnType<typeof useWriting>;
  /** Whether a file takes no new mark of this tool: it holds as many marks, or points, as one may. */
  readonly isFull: (fileId: string, tool: Tool) => boolean;
  /** Layers taken off the sheet by the person, and the caller's own as `mine`. */
  readonly hidden: ReadonlySet<string>;
  readonly toggle: (key: string) => void;
}

export const MarkHostContext = createContext<MarkHost | undefined>(undefined);

export const useMarkHost = (): MarkHost | undefined => useContext(MarkHostContext);

/** The tool in hand, the mark picked up and the layers put aside. */
/** `on` names what is marked up: when it changes, the choices made on the last one are dropped. */
export function useMarkTools(on = '') {
  const [tool, setTool] = useState<Tool>('pan');
  const [selected, select] = useState<Selected>();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [marked, setMarked] = useState(on);
  if (marked !== on) {
    setMarked(on);
    setTool('pan');
    select(undefined);
    setHidden(new Set());
  }
  return {
    tool,
    setTool: (next: Tool) => {
      setTool(next);
      if (next !== 'select') select(undefined);
    },
    selected,
    select,
    hidden,
    toggle: (key: string) => {
      setHidden((now) => {
        const next = new Set(now);
        if (!next.delete(key)) next.add(key);
        return next;
      });
    },
  };
}

export function isFileFull(file: FileMarks<SeenLayer> | undefined, tool: Tool): boolean {
  const marks = file?.draft?.annotations ?? [];
  if (tool === 'pan' || tool === 'select' || tool === 'comment') return false;
  return marks.length >= MARKUP_LIMITS.annotations || (tool === 'pen' && pointsLeft(marks) < 2);
}
