/** What the sheet viewer lays over a drawing for its notes: tools, marks, keys and the list. */
import { useRef } from 'react';
import { markKeys } from '../../submittals/markup/mark-keys';
import { MarkSurface } from '../../submittals/markup/surface';
import { MarkToolbar } from '../../submittals/markup/toolbar';
import type { SheetLayer, SheetPlace } from '../sheet-layer';
import { NoteBar } from './note-bar';
import { NoteList } from './notes-card';
import { useNotesOfSheet } from './notes-provider';

export function useNoteLayer(): SheetLayer | undefined {
  const notes = useNotesOfSheet();
  // The shape of the page on screen, for a text box placed by the keyboard.
  const aspect = useRef(1);
  const fileId = notes?.fileId;
  // A sheet with nothing on it, for a person who may write nothing, stays a plain one.
  const isOffered =
    notes !== undefined &&
    fileId !== undefined &&
    (notes.isEditable || notes.mine?.store !== undefined || (notes.data?.data.length ?? 0) > 0);
  if (!isOffered) return undefined;

  return {
    header: () => <NoteBar notes={notes} />,
    toolbar: () => <MarkToolbar fileId={fileId} />,
    overlay: (page) => {
      aspect.current = page.aspect;
      return <MarkSurface key={`${fileId}:${String(page.number)}`} fileId={fileId} page={page} />;
    },
    aside: <NoteList notes={notes} />,
    isPanning: notes.host.tool === 'pan',
    focus: notes.focus,
    onKeyDown: (event, centre: SheetPlace) =>
      markKeys(notes.host, fileId, () => aspect.current)(event, centre),
  };
}
