/** The stamps of one page laid over the sheet, and the box of the one being placed. */
import { DRAWING_STAMP_BOX, type DrawingStamp } from '@pm/contracts';
import { useEffect, useRef, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { placeUnder } from '../pins/pin-place';
import { useTap } from '../pins/use-tap';
import type { SheetPageBox } from '../sheet-layer';
import { useStampPicture } from './stamp-queries';
import type { StampsView } from './use-stamps';

const PERCENT = 100;
const share = (value: number) => `${String(value * PERCENT)}%`;

/** The sheet is never mirrored (its frame is `ltr`), so the start of a line is its left. */
const boxStyle = (x: number, y: number, width: number, height: number) => ({
  insetInlineStart: share(x),
  insetBlockStart: share(y),
  inlineSize: share(width),
  blockSize: share(height),
});

export function StampMarks({
  stamps,
  page,
}: {
  readonly stamps: StampsView;
  readonly page: SheetPageBox;
}) {
  const { t } = useTranslation('document-control');
  const tap = useTap();
  const at = stamps.placing?.at;

  const choose = (event: MouseEvent<HTMLElement>) => {
    if (tap.wasDrag(event)) return;
    const place = placeUnder(event.currentTarget.getBoundingClientRect(), event, page.number);
    if (place) stamps.put(place);
  };

  return (
    <div className="pointer-events-none absolute inset-0">
      {stamps.isPlacing && (
        // For a pointer only: the keys are the sheet's, which holds the focus.
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          data-testid="stamp-placing"
          className="pointer-events-auto absolute inset-0 cursor-crosshair"
          onPointerDownCapture={tap.press}
          onClick={choose}
        />
      )}
      {stamps.placed
        .filter((stamp) => stamp.page === page.number)
        .map((stamp) => (
          <Placed key={stamp.id} stamps={stamps} stamp={stamp} />
        ))}
      {at?.page === page.number && (
        <span
          aria-hidden="true"
          data-testid="stamp-draft"
          style={boxStyle(
            at.x,
            at.y,
            DRAWING_STAMP_BOX.width / page.points.width,
            DRAWING_STAMP_BOX.height / page.points.height,
          )}
          className="absolute border-2 border-dashed border-attention bg-attention/10 ring-2 ring-focus"
        />
      )}
      {stamps.isPlacing && (
        <span className="sr-only">{t('stamps.placing', { name: stamps.placing?.name })}</span>
      )}
    </div>
  );
}

function Placed({ stamps, stamp }: { readonly stamps: StampsView; readonly stamp: DrawingStamp }) {
  const { t } = useTranslation('document-control');
  const picture = useStampPicture(stamps.sheet, stamp.id);
  const image = useRef<HTMLImageElement>(null);
  const { data } = picture;
  // The address of the picture lives exactly as long as the element that shows it.
  useEffect(() => {
    if (!data || !image.current) return undefined;
    const url = URL.createObjectURL(data);
    image.current.src = url;
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [data]);
  const name = t('stamps.markName', { company: stamp.companyName });
  const style = boxStyle(stamp.x, stamp.y, stamp.width, stamp.height);
  // Until the picture is here, or if it cannot be, the place is still shown.
  return data ? (
    <img ref={image} alt={name} style={style} className="absolute object-contain" />
  ) : (
    <span
      role="img"
      aria-label={name}
      style={style}
      className="absolute border-2 border-info-line bg-info-tint/60"
    />
  );
}
