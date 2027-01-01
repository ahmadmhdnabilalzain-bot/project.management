/** The pins of one page, laid over the sheet; while one is being placed, the sheet takes a tap. */
import type { Pin } from '@pm/contracts';
import { useRef, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { placeUnder } from './pin-place';
import { usePinTitle } from './use-pin-title';
import type { PinsView } from './use-pins';

/** A pointer that travelled this far was moving the sheet, not choosing a place. */
const DRAG_PX = 6;
const PERCENT = 100;

/** Shape and glyph tell the states apart, not only the colour. */
const LOOK: Readonly<Record<'open' | 'review' | 'closed', { tone: string; glyph: string }>> = {
  open: { tone: 'border-surface bg-critical text-surface', glyph: '●' },
  review: { tone: 'border-dashed border-attention bg-surface text-text', glyph: '?' },
  closed: { tone: 'border-text-muted bg-surface text-text-muted', glyph: '✓' },
};

const lookOf = (pin: Pin) => {
  if (pin.record.closed) return LOOK.closed;
  return pin.status === 'needs_review' ? LOOK.review : LOOK.open;
};

const position = (x: number, y: number) => ({
  // The sheet is never mirrored (its frame is `ltr`), so the start of the line is its left.
  insetInlineStart: `${String(x * PERCENT)}%`,
  insetBlockStart: `${String(y * PERCENT)}%`,
});

const DOT =
  'absolute flex size-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 text-sm font-semibold shadow-elev-2';

export function PinMarkers({ pins, page }: { readonly pins: PinsView; readonly page: number }) {
  const { t } = useTranslation('document-control');
  const titleOf = usePinTitle();
  const down = useRef<{ x: number; y: number }>(undefined);
  const { isPlacing, isReplaced, chosen } = pins;
  // A place that can no longer be saved is not shown as one.
  const at = isReplaced ? undefined : pins.at;

  const choose = (event: MouseEvent<HTMLElement>) => {
    const from = down.current;
    down.current = undefined;
    if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) > DRAG_PX) return;
    const place = placeUnder(event.currentTarget.getBoundingClientRect(), event, page);
    if (place) pins.put(place);
  };

  const nameOf = (pin: Pin) =>
    [
      t('pins.markerName', { ref: pin.record.reference, title: titleOf(pin.record) }),
      pin.record.closed && t('pins.closed'),
      !pin.record.closed && pin.status === 'needs_review' && t('pins.needsReview'),
    ]
      .filter(Boolean)
      .join('. ');

  return (
    <div className="pointer-events-none absolute inset-0">
      {isPlacing && !isReplaced && (
        // For a pointer only: the keys are the sheet's, which holds the focus.
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          data-testid="pin-placing"
          className="pointer-events-auto absolute inset-0 cursor-crosshair"
          onPointerDownCapture={(event) => {
            down.current = { x: event.clientX, y: event.clientY };
          }}
          onClick={choose}
        />
      )}
      {pins.pins
        .filter(
          (pin) => pin.page === page && !(pins.mode.kind === 'moving' && pin === chosen && at),
        )
        .map((pin) => (
          <button
            key={pin.id}
            type="button"
            // Its own press and keys: not the start of a drag of the sheet.
            data-sheet-form
            aria-label={nameOf(pin)}
            aria-pressed={pin.id === chosen?.id}
            // While a pin is being placed, choosing another would throw the place away.
            tabIndex={isPlacing ? -1 : undefined}
            onClick={() => {
              if (!isPlacing) pins.select(pin);
            }}
            style={position(pin.x, pin.y)}
            className={`${DOT} ${lookOf(pin).tone} ${isPlacing ? '' : 'pointer-events-auto'} aria-pressed:z-10 aria-pressed:ring-4 aria-pressed:ring-focus`}
          >
            <span aria-hidden="true">{lookOf(pin).glyph}</span>
          </button>
        ))}
      {at?.page === page && (
        <span
          aria-hidden="true"
          data-testid="pin-draft"
          style={position(at.x, at.y)}
          className={`${DOT} border-dashed border-surface bg-critical text-surface ring-4 ring-focus`}
        >
          +
        </span>
      )}
    </div>
  );
}
