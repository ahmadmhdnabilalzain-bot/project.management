import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  ChevronIcon,
  ErrorState,
  IconButton,
  MinusIcon,
  PlusIcon,
  Skeleton,
  Toolbar,
} from '../../components/ui';
import { isBlankCanvas } from './sheet-blank';
import type { DrawnPage } from './sheet-renderer';
import { Statement } from './sheet-statement';
import { useSheet } from './use-sheet';
import { useSheetDetail } from './use-sheet-detail';

/** Multiples of "fit the width". */
const ZOOMS = [1, 1.5, 2, 3, 4] as const;
const FALLBACK_WIDTH = 800;

interface SheetViewerProps {
  readonly url: string;
  /** Names the sheet for assistive technology. */
  readonly label: string;
  /** A new signed link, for when the one in hand has expired. */
  readonly renewUrl: () => Promise<string>;
  /** What to say when the file is refused. */
  readonly refusal: string;
}

/** One sheet, read only: fit, zoom and pages. Scrolls in both directions when zoomed. */
export function SheetViewer({ url, label, renewUrl, refusal }: SheetViewerProps) {
  const { t } = useTranslation('document-control');
  const { sheet, failure, report, reopen } = useSheet(url, renewUrl);
  const [asked, setPage] = useState(1);
  const [zoom, setZoom] = useState(0);
  // Nothing is announced until the reader changes the page or the zoom.
  const [hasMoved, setMoved] = useState(false);
  const [width, setWidth] = useState(0);
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const detail = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState<DrawnPage>();
  const [isEmpty, setEmpty] = useState(false);
  // A file opened again may have fewer pages.
  const page = sheet ? Math.min(asked, sheet.pageCount) : asked;

  useEffect(() => {
    const element = frame.current;
    if (!element || typeof ResizeObserver !== 'function') return undefined;
    let outer: number | undefined;
    const observer = new ResizeObserver(() => {
      // Only the frame's own size counts. A scrollbar the sheet itself brings or takes away must
      // not redraw it: narrower, the sheet gets shorter, the scrollbar goes, and so on for ever.
      if (element.offsetWidth === outer) return;
      outer = element.offsetWidth;
      setWidth(element.clientWidth);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [failure]);

  const scale = ZOOMS[zoom] ?? 1;
  useEffect(() => {
    if (!sheet || !canvas.current) return undefined;
    let isStale = false;
    const rendering = sheet.render(page, canvas.current, (width || FALLBACK_WIDTH) * scale);
    setDrawn(undefined);
    const target = canvas.current;
    rendering.done.then(
      (result) => {
        if (isStale) return;
        setDrawn(result);
        setEmpty(result !== undefined && isBlankCanvas(target));
      },
      (error: unknown) => {
        if (!isStale) report(error);
      },
    );
    return () => {
      isStale = true;
      rendering.cancel();
    };
  }, [sheet, page, scale, width, report]);

  useSheetDetail(sheet, page, drawn, frame, detail, report);

  if (failure === 'refused') return <Statement>{refusal}</Statement>;

  const pages = sheet?.pageCount ?? 1;
  const zoomTo = (next: number) => {
    setZoom(Math.min(ZOOMS.length - 1, Math.max(0, next)));
    setMoved(true);
  };
  const zoomBy = (step: number) => {
    zoomTo(zoom + step);
  };
  const turn = (step: number) => {
    setPage(Math.min(pages, Math.max(1, page + step)));
    setMoved(true);
  };
  const fit = () => {
    zoomTo(0);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const actions: Partial<Record<string, () => void>> = {
      '+': () => {
        zoomBy(1);
      },
      '-': () => {
        zoomBy(-1);
      },
      '0': fit,
      PageDown: () => {
        turn(1);
      },
      PageUp: () => {
        turn(-1);
      },
    };
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  };

  return (
    <div className="overflow-hidden rounded-card border border-card-line bg-surface">
      {failure === 'interrupted' && (
        // The page and zoom stay; the sheet read so far stays under this.
        <ErrorState
          title={t('viewer.failed')}
          description={t('viewer.failedBody')}
          onRetry={reopen}
        />
      )}
      <Toolbar
        label={t('viewer.controls')}
        className="flex flex-wrap items-center gap-2 border-b border-divider p-2"
        data-testid="sheet-toolbar"
      >
        {pages > 1 && (
          <>
            <IconButton
              label={t('viewer.previous')}
              icon={<ChevronIcon className="size-5 shrink-0 -scale-x-100 rtl:scale-x-100" />}
              aria-disabled={page === 1}
              onClick={() => {
                turn(-1);
              }}
            />
            <span className="text-sm">{t('viewer.page', { page, pages })}</span>
            <IconButton
              label={t('viewer.next')}
              icon={<ChevronIcon className="size-5 shrink-0 rtl:-scale-x-100" />}
              aria-disabled={page === pages}
              onClick={() => {
                turn(1);
              }}
            />
          </>
        )}
        {/* Placed by the page's direction; plus and minus themselves do not mirror. */}
        <span className="ms-auto">
          <span className="flex items-center gap-1" dir="ltr" data-testid="sheet-zoom">
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('viewer.zoomOut')}
              aria-disabled={zoom === 0}
              onClick={() => {
                zoomBy(-1);
              }}
            >
              <MinusIcon />
            </Button>
            <Button variant="ghost" size="sm" onClick={fit}>
              {t('viewer.fit')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('viewer.zoomIn')}
              aria-disabled={zoom === ZOOMS.length - 1}
              onClick={() => {
                zoomBy(1);
              }}
            >
              <PlusIcon />
            </Button>
          </span>
        </span>
      </Toolbar>
      <p role="status" className="sr-only">
        {hasMoved &&
          t('viewer.announce', { page, pages, zoom: Math.round((ZOOMS[zoom] ?? 1) * 100) })}
      </p>
      {!sheet && !drawn && !failure && (
        <div className="p-4" role="status">
          <Skeleton />
          <span className="sr-only">{t('viewer.loading')}</span>
        </div>
      )}
      {isEmpty && (
        <p role="status" className="border-b border-info-line bg-info-tint p-3 text-sm">
          {t('viewer.blank')}
        </p>
      )}
      {/* The sheet never mirrors. A scrollable region must be reachable by keyboard. */}
      <div
        ref={frame}
        role="region"
        aria-label={label}
        tabIndex={0}
        dir="ltr"
        onKeyDown={onKeyDown}
        className="max-h-[70vh] overflow-auto bg-surface-2 [scrollbar-gutter:stable_both-edges]"
      >
        <div className="relative mx-auto w-max">
          <canvas ref={canvas} role="img" aria-label={label} className="block bg-surface" />
          {/* The part on screen, drawn again at full sharpness. Decoration to a screen reader. */}
          <canvas
            ref={detail}
            aria-hidden="true"
            data-testid="sheet-detail"
            className="pointer-events-none absolute"
            hidden
          />
        </div>
      </div>
    </div>
  );
}
