import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  ChevronIcon,
  ErrorState,
  IconButton,
  MinusIcon,
  PlusIcon,
  Skeleton,
} from '../../components/ui';
import { describeError, logger } from '../../observability/logger';
import { openSheet, type DrawnPage, type Sheet } from './sheet-renderer';
import { SheetRefusedError } from './sheet-source';
import { Statement } from './sheet-statement';
import { useSheetDetail } from './use-sheet-detail';

/** Multiples of "fit the width". */
const ZOOMS = [1, 1.5, 2, 3, 4] as const;
const FALLBACK_WIDTH = 800;

/** The name only: the library's messages quote the address, and a signed one opens the file. */
const safeFields = (error: unknown) => ({ errorName: describeError(error)['errorName'] });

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
  const [sheet, setSheet] = useState<Sheet>();
  const [failure, setFailure] = useState<'refused' | 'broken'>();
  // The file is opened once: a renewed link must not throw away the page and zoom.
  const [firstUrl] = useState(url);
  const renew = useRef(renewUrl);
  useEffect(() => {
    renew.current = renewUrl;
  });
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(0);
  const [width, setWidth] = useState(0);
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const detail = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState<DrawnPage>();
  const drawingFailed = useCallback((error: unknown) => {
    logger.warn('The sheet could not be drawn.', safeFields(error));
    setFailure('broken');
  }, []);

  useEffect(() => {
    let opened: Sheet | undefined;
    let isGone = false;
    const fail = (error: unknown) => {
      if (isGone) return;
      logger.warn('The sheet could not be read.', safeFields(error));
      setFailure(error instanceof SheetRefusedError ? 'refused' : 'broken');
    };
    openSheet(firstUrl, { renewUrl: () => renew.current(), onFailure: fail }).then((next) => {
      if (isGone) {
        next.destroy();
        return;
      }
      opened = next;
      setSheet(next);
    }, fail);
    return () => {
      isGone = true;
      opened?.destroy();
    };
  }, [firstUrl]);

  useEffect(() => {
    const element = frame.current;
    if (!element || typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(() => {
      setWidth(element.clientWidth);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  const scale = ZOOMS[zoom] ?? 1;
  useEffect(() => {
    if (!sheet || !canvas.current) return undefined;
    let isStale = false;
    const rendering = sheet.render(page, canvas.current, (width || FALLBACK_WIDTH) * scale);
    setDrawn(undefined);
    rendering.done.then(
      (result) => {
        if (!isStale) setDrawn(result);
      },
      (error: unknown) => {
        if (!isStale) drawingFailed(error);
      },
    );
    return () => {
      isStale = true;
      rendering.cancel();
    };
  }, [sheet, page, scale, width, drawingFailed]);

  useSheetDetail(sheet, page, drawn, frame, detail, drawingFailed);

  if (failure === 'refused') return <Statement>{refusal}</Statement>;
  if (failure) {
    return <ErrorState title={t('viewer.failed')} description={t('viewer.failedBody')} />;
  }

  const pages = sheet?.pageCount ?? 1;
  const zoomBy = (step: number) => {
    setZoom((value) => Math.min(ZOOMS.length - 1, Math.max(0, value + step)));
  };
  const turn = (step: number) => {
    setPage((value) => Math.min(pages, Math.max(1, value + step)));
  };
  const fit = () => {
    setZoom(0);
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
      <div
        className="flex flex-wrap items-center gap-2 border-b border-divider p-2"
        data-testid="sheet-toolbar"
      >
        {pages > 1 && (
          <>
            <IconButton
              label={t('viewer.previous')}
              icon={<ChevronIcon className="size-5 shrink-0 -scale-x-100 rtl:scale-x-100" />}
              disabled={page === 1}
              onClick={() => {
                turn(-1);
              }}
            />
            <span className="text-sm">{t('viewer.page', { page, pages })}</span>
            <IconButton
              label={t('viewer.next')}
              icon={<ChevronIcon className="size-5 shrink-0 rtl:-scale-x-100" />}
              disabled={page === pages}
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
              disabled={zoom === 0}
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
              disabled={zoom === ZOOMS.length - 1}
              onClick={() => {
                zoomBy(1);
              }}
            >
              <PlusIcon />
            </Button>
          </span>
        </span>
      </div>
      {!sheet && (
        <div className="p-4" role="status">
          <Skeleton />
          <span className="sr-only">{t('viewer.loading')}</span>
        </div>
      )}
      {/* The sheet never mirrors. A scrollable region must be reachable by keyboard. */}
      <div
        ref={frame}
        role="region"
        aria-label={label}
        tabIndex={0}
        dir="ltr"
        onKeyDown={onKeyDown}
        className="max-h-[70vh] overflow-auto bg-surface-2"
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
