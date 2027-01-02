/** The sheet with what lies on it: the notes, and the stamps and pins above them. */
import { combineLayers } from './combine-layers';
import { useNoteLayer } from './notes/use-note-layer';
import { SheetPanel, type SheetPanelProps } from './sheet-panel';

export function NotedSheet({ layer: marks, ...sheet }: SheetPanelProps) {
  const notes = useNoteLayer();
  return <SheetPanel {...sheet} layer={combineLayers(notes, marks)} />;
}
