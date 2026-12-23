/**
 * The drawing surface laid over one page: it shows the marks and turns pointer strokes into them.
 * Moving and zooming the sheet are the viewer's; what reaches this is meant to draw.
 */
import { MARKUP_UNIT } from '@pm/contracts';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { SheetPageBox } from '../../document-control/sheet-layer';
import {
  boundsOf,
  markAt,
  moved,
  rectBetween,
  rectToSheet,
  sheetSize,
  toRecord,
  toSheet,
} from './geometry';
import { useMarkup } from './provider';
import { LINE, MarkShape } from './shapes';
import { SheetNotes } from './sheet-notes';
import { boxAt, CLICK_PX, markOf, NOTE_SIZE, pointsLeft, REACH_PX, type Stroke } from './stroke';

export function MarkSurface({
  fileId,
  page,
}: {
  readonly fileId: string;
  readonly page: SheetPageBox;
}) {
  const markup = useMarkup();
  const surface = useRef<SVGSVGElement>(null);
  const [stroke, setStroke] = useState<Stroke>();
  const active = useRef<Stroke>(undefined);
  const file = markup?.files.get(fileId);
  const size = sheetSize(page.aspect);
  const marks = file?.draft?.annotations ?? [];
  const canDraw = markup?.canDraw(fileId) === true;
  const tool = markup?.tool ?? 'pan';
  const isDrawing =
    tool !== 'pan' && (canDraw || (tool === 'comment' && markup?.canComment === true));

  const show = (next: Stroke | undefined) => {
    active.current = next;
    setStroke(next && { ...next });
  };

  // A second finger, or the stylus after a resting palm, ends the stroke under way without a mark.
  useEffect(() => {
    const other = (event: PointerEvent) => {
      const now = active.current;
      if (!now || event.pointerId === now.pointerId) return;
      if (now.pointerType === 'touch') {
        active.current = undefined;
        setStroke(undefined);
      }
    };
    window.addEventListener('pointerdown', other, true);
    return () => {
      window.removeEventListener('pointerdown', other, true);
    };
  }, []);

  if (!markup || !file) return null;

  const box = () => surface.current?.getBoundingClientRect() ?? new DOMRect();
  const perPixel = () => size.width / Math.max(1, box().width);
  const at = (event: { clientX: number; clientY: number }) =>
    toRecord({ x: event.clientX, y: event.clientY }, box());

  const down = (event: ReactPointerEvent) => {
    if (event.button !== 0 || !isDrawing || active.current) return;
    event.preventDefault();
    // A press away from a note being typed finishes it, and is used up by that.
    if (markup.note.writing) {
      markup.note.finish();
      return;
    }
    // A full file takes no new mark; the reason is said above the tools.
    if (markup.isFull(fileId, tool)) return;
    // Keys such as Delete and undo then reach the sheet.
    surface.current?.closest<HTMLElement>('[role="region"]')?.focus({ preventScroll: true });
    surface.current?.setPointerCapture(event.pointerId);
    const start = at(event);
    const picked =
      tool === 'select'
        ? markAt(marks, page.number, toSheet(start, size), size, REACH_PX * perPixel())
        : undefined;
    if (tool === 'select') {
      markup.select(picked === undefined ? undefined : { fileId, index: picked });
    }
    show({
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      tool,
      start,
      current: start,
      startClient: { x: event.clientX, y: event.clientY },
      points: [start],
      ...(picked !== undefined && { picked }),
      hasMoved: false,
    });
  };

  const move = (event: ReactPointerEvent) => {
    const now = active.current;
    if (event.pointerId !== now?.pointerId) return;
    const native = event.nativeEvent;
    // Every place the pointer passed since the last frame, so that a quick stroke stays round.
    const all =
      typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : [native];
    if (now.tool === 'pen') now.points.push(...(all.length > 0 ? all : [native]).map(at));
    now.current = at(event);
    now.hasMoved ||=
      Math.hypot(event.clientX - now.startClient.x, event.clientY - now.startClient.y) >= CLICK_PX;
    show(now);
  };

  const up = (event: ReactPointerEvent) => {
    const now = active.current;
    if (event.pointerId !== now?.pointerId) return;
    now.current = at(event);
    show(undefined);
    if (now.tool === 'select') {
      if (now.picked !== undefined && now.hasMoved) {
        const dx = now.current[0] - now.start[0];
        const dy = now.current[1] - now.start[1];
        file.store?.change(marks.map((mark, i) => (i === now.picked ? moved(mark, dx, dy) : mark)));
      }
      return;
    }
    if (now.tool === 'comment') {
      markup.note.open({
        kind: 'comment',
        anchor: { fileId, page: page.number, x: now.current[0], y: now.current[1] },
        value: '',
      });
      return;
    }
    if (now.tool === 'text') {
      const dragged = rectBetween(now.start, now.current);
      const click = boxAt(now.start, NOTE_SIZE, page.aspect);
      const isBox = now.hasMoved && dragged[2] >= click[2] / 3 && dragged[3] >= click[3] / 3;
      markup.note.open({
        kind: 'text',
        fileId,
        page: page.number,
        rect: isBox ? dragged : click,
        aspect: page.aspect,
        value: '',
      });
      return;
    }
    // Half a screen pixel of wobble is not part of the stroke.
    const tolerance = (perPixel() / size.width) * MARKUP_UNIT * 0.6;
    const mark = markOf(now, page.number, tolerance, pointsLeft(marks));
    if (mark) file.store?.change([...marks, mark]);
  };

  const cancel = (event: ReactPointerEvent) => {
    if (active.current?.pointerId === event.pointerId) show(undefined);
  };

  const rewrite = (event: ReactPointerEvent | React.MouseEvent) => {
    if (!canDraw || tool !== 'select') return;
    const index = markAt(marks, page.number, toSheet(at(event), size), size, REACH_PX * perPixel());
    const mark = index === undefined ? undefined : marks[index];
    if (index === undefined || (mark?.kind !== 'text' && mark?.kind !== 'callout')) return;
    markup.note.open({
      kind: 'text',
      fileId,
      page: page.number,
      rect: mark.geometry.rect,
      aspect: page.aspect,
      index,
      was: mark.text,
      value: mark.text,
    });
  };

  const preview = stroke && markOf(stroke, page.number, 0);
  const shown = marks.map((mark, i) =>
    stroke?.picked === i && stroke.hasMoved
      ? moved(mark, stroke.current[0] - stroke.start[0], stroke.current[1] - stroke.start[1])
      : mark,
  );
  const selected = markup.selected?.fileId === fileId ? markup.selected.index : undefined;
  const chosen = selected === undefined ? undefined : shown[selected];
  const { writing } = markup.note;

  return (
    <>
      <svg
        ref={surface}
        data-testid="mark-surface"
        // What is on the sheet is listed beside it, where it can be read and reached.
        aria-hidden="true"
        viewBox={`0 0 ${String(size.width)} ${String(size.height)}`}
        preserveAspectRatio="none"
        className={`absolute inset-0 size-full overflow-hidden ${
          isDrawing
            ? tool === 'select'
              ? 'cursor-default'
              : tool === 'text'
                ? 'cursor-text'
                : 'cursor-crosshair'
            : 'pointer-events-none'
        }`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={cancel}
        onDoubleClick={rewrite}
      >
        {file.layers
          .filter((layer) => !markup.hidden.has(layer.layerId))
          .map((layer) => (
            <g key={layer.layerId} data-layer={layer.organisationName}>
              {layer.document.annotations
                .filter((mark) => mark.page === page.number)
                .map((mark, i) => (
                  <MarkShape key={i} mark={mark} size={size} colour={layer.colour} />
                ))}
            </g>
          ))}
        {!markup.hidden.has('mine') && (
          <g data-layer="mine">
            {shown.map((mark, i) =>
              mark.page === page.number &&
              !(writing?.kind === 'text' && writing.fileId === fileId && writing.index === i) ? (
                <MarkShape key={i} mark={mark} size={size} colour={file.colour} />
              ) : null,
            )}
          </g>
        )}
        {preview && (
          <g data-testid="mark-preview">
            <MarkShape mark={preview} size={size} colour={file.colour} />
          </g>
        )}
        {stroke?.tool === 'text' && stroke.hasMoved && (
          <Outline rect={rectToSheet(rectBetween(stroke.start, stroke.current), size)} by={0} />
        )}
        {chosen?.page === page.number && (
          <g data-testid="mark-selection">
            <Outline rect={rectToSheet(boundsOf(chosen), size)} by={LINE * 3} />
          </g>
        )}
      </svg>
      <SheetNotes fileId={fileId} page={page.number} colour={file.colour} isDrawing={isDrawing} />
    </>
  );
}

/** A dashed frame: what is picked up, or the box being made for a note. */
function Outline({
  rect: [x, y, width, height],
  by,
}: {
  readonly rect: readonly [number, number, number, number];
  readonly by: number;
}) {
  const frame = { x: x - by, y: y - by, width: width + by * 2, height: height + by * 2 };
  return (
    <>
      <rect {...frame} fill="none" stroke="var(--color-paper)" strokeWidth={LINE} />
      <rect
        {...frame}
        fill="none"
        stroke="var(--color-markup-5)"
        strokeWidth={LINE * 0.7}
        strokeDasharray={`${String(LINE * 3)} ${String(LINE * 2)}`}
      />
    </>
  );
}
