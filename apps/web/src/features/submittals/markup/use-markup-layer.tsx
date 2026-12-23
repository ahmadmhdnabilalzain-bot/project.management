/** What the sheet viewer lays over a file of the revision: tools, marks, keys and the list. */
import { MARKUP_UNIT } from '@pm/contracts';
import type { KeyboardEvent } from 'react';
import type { SheetLayer, SheetPlace } from '../../document-control/sheet-layer';
import { ReviewNotes } from './notes';
import { markActions } from './mark-actions';
import { useMarkup } from './provider';
import { boxAt, NOTE_SIZE } from './stroke';
import { MarkSurface } from './surface';
import { MarkHeader, MarkToolbar } from './toolbar';
import { TOOLS } from './tools';

/** How far an arrow key moves a mark, as a share of the page; with Shift, further. */
const NUDGE = MARKUP_UNIT / 400;
const FAR = MARKUP_UNIT / 50;
/** The share of the page that a mark placed by the keyboard covers, each way. */
const PLACED = MARKUP_UNIT / 12;

export function useMarkupLayer(fileId: string, aspectOf: () => number): SheetLayer | undefined {
  const markup = useMarkup();
  const file = markup?.files.get(fileId);
  // Nothing is laid over a file that has no copy to draw on, or before that is known.
  if (!markup?.isEnabled || !file?.canvasFileId) return undefined;

  const onKeyDown = (event: KeyboardEvent, centre: SheetPlace): boolean => {
    const canDraw = markup.canDraw(fileId);
    const key = event.key.toLowerCase();
    // By the place of the key, not the letter on it: an Arabic keyboard types other letters.
    const letter = /^Key([A-Z])$/.exec(event.code)?.[1]?.toLowerCase();
    if (event.ctrlKey || event.metaKey) {
      if (!canDraw || (letter !== 'z' && letter !== 'y')) return false;
      markup.select(undefined);
      if (letter === 'y' || event.shiftKey) file.store?.redo();
      else file.store?.undo();
      return true;
    }
    if (event.altKey) return false;
    const chosen = TOOLS.find((entry) => entry.key === letter);
    if (chosen) {
      const isOffered =
        chosen.tool === 'pan' || (chosen.tool === 'comment' ? markup.canComment : canDraw);
      if (isOffered) markup.setTool(chosen.tool);
      return isOffered;
    }
    const selected = markup.selected?.fileId === fileId ? markup.selected.index : undefined;
    const actions = markActions(markup, fileId);
    if (selected !== undefined && canDraw) {
      const step = event.shiftKey ? FAR : NUDGE;
      const moves: Partial<Record<string, readonly [number, number]>> = {
        arrowleft: [-step, 0],
        arrowright: [step, 0],
        arrowup: [0, -step],
        arrowdown: [0, step],
      };
      const by = moves[key];
      if (by) {
        actions.nudge(selected, by[0], by[1]);
        return true;
      }
      if (key === 'delete' || key === 'backspace') {
        actions.remove(selected);
        return true;
      }
    }
    if (key === 'escape' && (selected !== undefined || markup.tool !== 'pan')) {
      if (selected !== undefined) markup.select(undefined);
      else markup.setTool('pan');
      return true;
    }
    if (key !== 'enter') return false;
    // Without a pointer, a mark is placed in the middle of what is in view and moved by the arrows.
    const at = [Math.round(centre.x * MARKUP_UNIT), Math.round(centre.y * MARKUP_UNIT)] as const;
    if (markup.tool === 'comment' && markup.canComment) {
      markup.note.open({
        kind: 'comment',
        anchor: { fileId, page: centre.page, x: at[0], y: at[1] },
        value: '',
      });
      return true;
    }
    if (!canDraw || !file.draft) return false;
    const marks = file.draft.annotations;
    if (markup.tool === 'text') {
      markup.note.open({
        kind: 'text',
        fileId,
        page: centre.page,
        rect: boxAt(at, NOTE_SIZE, aspectOf()),
        aspect: aspectOf(),
        value: '',
      });
      return true;
    }
    const corner = (value: number) =>
      Math.min(MARKUP_UNIT - PLACED, Math.max(0, value - PLACED / 2));
    const rect: [number, number, number, number] = [
      Math.round(corner(at[0])),
      Math.round(corner(at[1])),
      Math.round(PLACED),
      Math.round(PLACED),
    ];
    const tool = markup.tool;
    if (tool === 'highlight' || tool === 'rectangle' || tool === 'cloud') {
      file.store?.change([...marks, { page: centre.page, kind: tool, geometry: { rect } }]);
    } else if (tool === 'arrow') {
      const geometry = {
        from: [rect[0] + rect[2], rect[1] + rect[3]] as [number, number],
        to: [rect[0], rect[1]] as [number, number],
      };
      file.store?.change([...marks, { page: centre.page, kind: 'arrow', geometry }]);
    } else return false;
    markup.select({ fileId, index: marks.length });
    return true;
  };

  return {
    header: (leave) => <MarkHeader fileId={fileId} leave={leave} />,
    toolbar: () => <MarkToolbar fileId={fileId} />,
    overlay: (page) => (
      <MarkSurface key={`${fileId}:${String(page.number)}`} fileId={fileId} page={page} />
    ),
    aside: <ReviewNotes idPrefix="expanded-" />,
    isPanning: markup.tool === 'pan',
    focus: markup.focus?.fileId === fileId ? markup.focus : undefined,
    onKeyDown,
  };
}
