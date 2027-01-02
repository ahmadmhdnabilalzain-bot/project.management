import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useCan } from '../../shell/permissions';
import { DOWNLOAD_PERMISSION } from './file-access';
import { Button, ErrorState, Skeleton } from '../../components/ui';
import { useSheetGestures } from './sheet-gestures';
import { useOnlyHere } from './use-only-here';
import type { SheetLayer, SheetPageBox } from './sheet-layer';
import type { DrawnPage } from './sheet-renderer';
import { Statement } from './sheet-statement';
import { SheetToolbar } from './sheet-toolbar';
import { useSheet } from './use-sheet';
import { useSheetDetail } from './use-sheet-detail';
import { useSheetZoom } from './use-sheet-zoom';
import { BOUNCE_MS, followWidth, settleWidth, type FrameWidth } from './sheet-width';

/** Multiples of "fit the width". A sheet that is drawn on goes closer. */
const ZOOMS = [1, 1.5, 2, 3, 4] as const;
const CLOSE_ZOOMS = [...ZOOMS, 6, 8] as const;
const FALLBACK_WIDTH = 800;
/** The height of the whole sheet at "fit", within what the window can show. */
const fixedHeight = (width: number, aspect: number) => ({
  height: `clamp(20rem, ${String(Math.ceil((width || FALLBACK_WIDTH) / aspect))}px, max(70vh, 100dvh - 13rem))`,
});

interface SheetViewerProps {
  readonly url: string;
  /** Names the sheet for assistive technology. */
  readonly label: string;
  /** A new signed link, for when the one in hand has expired. */
  readonly renewUrl: () => Promise<string>;
  /** What to say when the file is refused. */
  readonly refusal: string;
  /** Whether the reader may save this file; left out, the right to download drawings decides. */
  readonly canSave?: boolean;
  /** What lies on top of the sheet, such as markup. */
  readonly layer?: SheetLayer | undefined;
}

/** One sheet: fit, zoom and pages. Scrolls in both directions when zoomed. */
export function SheetViewer(props: SheetViewerProps) {
  const { url, label, renewUrl, refusal, canSave, layer } = props;
  const { t } = useTranslation('document-control');
  // A reader who may not download is not told to.
  const mayDownloadDrawings = useCan()(DOWNLOAD_PERMISSION);
  const canDownload = canSave ?? mayDownloadDrawings;
  const { sheet, failure, problem, report, reopen } = useSheet(url, renewUrl);
  const [asked, setPage] = useState(1);
  const [isExpanded, setExpanded] = useState(false);
  const whole = useRef<HTMLDivElement>(null);
  useOnlyHere(whole, isExpanded);
  const [box, setBox] = useState<SheetPageBox>();
  // Nothing yet: a place asked for before this viewer was there is still to be shown.
  const [focused, setFocused] = useState<number>();
  // Nothing is announced until the reader changes the page or the zoom.
  const [hasMoved, setMoved] = useState(false);
  const [width, setWidth] = useState(0);
  const [drawn, setDrawn] = useState<DrawnPage>();
  // Something on another page was asked for.
  if (layer?.focus && layer.focus.nonce !== focused) {
    setFocused(layer.focus.nonce);
    setPage(layer.focus.page);
    setMoved(true);
  }
  // A file opened again may have fewer pages.
  const page = sheet ? Math.min(asked, sheet.pageCount) : asked;
  const zooms = layer ? CLOSE_ZOOMS : ZOOMS;
  const largest = zooms[zooms.length - 1] ?? 1;

  const zoom = useSheetZoom({
    width: width || FALLBACK_WIDTH,
    largest,
    onZoom: () => {
      setMoved(true);
    },
  });
  const { frame, canvas, detail, scale, drawScale, scaleNow, zoomAt, zoomTo } = zoom;
  const { bringIntoView } = zoom;

  useEffect(() => {
    const element = frame.current;
    if (!element || typeof ResizeObserver !== 'function') return undefined;
    // The frame's own scrollbar has its place reserved, so these changes come from outside it.
    let followed: FrameWidth = { width: 0, before: 0, at: 0 };
    let settling: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      followed = followWidth(followed, element.clientWidth, performance.now());
      setWidth(followed.width);
      clearTimeout(settling);
      settling = setTimeout(() => {
        followed = settleWidth(followed, element.clientWidth, performance.now());
        setWidth(followed.width);
      }, BOUNCE_MS);
    });
    observer.observe(element);
    return () => {
      clearTimeout(settling);
      observer.disconnect();
    };
  }, [failure, isExpanded, frame]);

  useEffect(() => {
    if (!sheet || !canvas.current) return undefined;
    let isStale = false;
    const rendering = sheet.render(page, canvas.current, (width || FALLBACK_WIDTH) * drawScale);
    setDrawn(undefined);
    rendering.done.then(
      (result) => {
        if (isStale) return;
        setDrawn(result);
        if (result) {
          const aspect = result.width / result.height;
          setBox({ number: page, aspect, points: result.natural });
        }
      },
      (error: unknown) => {
        if (!isStale) report(error);
      },
    );
    return () => {
      isStale = true;
      rendering.cancel();
    };
  }, [sheet, page, drawScale, width, report, canvas]);

  useSheetDetail(sheet, page, drawn, frame, detail, report);

  useSheetGestures(frame, {
    isEnabled: layer !== undefined,
    isPanning: layer?.isPanning ?? true,
    isWheelZoom: isExpanded,
    scale: () => scaleNow.current,
    zoomAt,
  });

  // Brings the place asked for into the middle once its page has a size.
  const shownFocus = useRef<number>(undefined);
  const focus = layer?.focus;
  const bring = useRef(bringIntoView);
  useEffect(() => {
    bring.current = bringIntoView;
  });
  useEffect(() => {
    if (!focus || focus.nonce === shownFocus.current || focus.page !== page || !drawn) return;
    shownFocus.current = focus.nonce;
    bring.current(focus.x, focus.y);
  }, [focus, page, drawn]);

  const keysWanted = layer?.keysWanted;
  useEffect(() => {
    if (keysWanted !== undefined) frame.current?.focus();
  }, [keysWanted, frame]);

  if (failure === 'refused') return <Statement>{refusal}</Statement>;

  const pages = sheet?.pageCount ?? 1;
  const zoomBy = (step: number) => {
    const next =
      step > 0 ? zooms.find((z) => z > scale + 0.001) : zooms.findLast((z) => z < scale - 0.001);
    if (next !== undefined) zoomTo(next);
    else setMoved(true);
  };
  const turn = (step: number) => {
    setPage(Math.min(pages, Math.max(1, page + step)));
    setMoved(true);
  };
  const fit = () => {
    zoomTo(1);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    // A key in a note being written on the sheet is a letter of the note.
    if (event.target instanceof Element && event.target.closest('[data-sheet-form]')) return;
    if (layer?.onKeyDown(event, { page, ...zoom.centre() })) {
      event.preventDefault();
      return;
    }
    if (event.key === 'Escape' && isExpanded) {
      event.preventDefault();
      setExpanded(false);
      return;
    }
    // With a modifier the key is the browser's: page zoom, the next tab.
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const actions: Partial<Record<string, () => void>> = {
      '+': () => {
        zoomBy(1);
      },
      '-': () => {
        zoomBy(-1);
      },
      '0': fit,
      // With one page there is nothing to turn, and these scroll the zoomed sheet.
      ...(pages > 1 && {
        PageDown: () => {
          turn(1);
        },
        PageUp: () => {
          turn(-1);
        },
      }),
    };
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  };

  const shownBox = box?.number === page ? box : undefined;
  const aspect = shownBox?.aspect;

  return (
    <div
      ref={whole}
      data-expanded={isExpanded || undefined}
      className={
        isExpanded
          ? 'fixed inset-0 z-50 flex flex-col bg-surface'
          : 'overflow-hidden rounded-card border border-card-line bg-surface'
      }
    >
      {failure === 'interrupted' && (
        // The page and zoom stay; the sheet read so far stays under this.
        <ErrorState
          title={t('viewer.failed')}
          description={t(canDownload ? 'viewer.failedBody' : 'viewer.failedBodyViewOnly')}
          onRetry={reopen}
        />
      )}
      {layer?.header(
        isExpanded
          ? () => {
              setExpanded(false);
            }
          : undefined,
      )}
      <SheetToolbar
        tools={layer?.toolbar()}
        page={page}
        pages={pages}
        isSmallest={scale <= 1}
        isLargest={scale >= largest}
        onTurn={turn}
        onZoom={zoomBy}
        zoom={scale}
        onFit={fit}
        expand={
          layer && {
            isExpanded,
            toggle: () => {
              setExpanded(!isExpanded);
            },
          }
        }
      />
      <p role="status" className="sr-only">
        {hasMoved && t('viewer.announce', { page, pages, zoom: Math.round(scale * 100) })}
      </p>
      {!sheet && !drawn && !failure && (
        <div className="p-4" role="status">
          <Skeleton />
          <span className="sr-only">{t('viewer.loading')}</span>
        </div>
      )}
      {problem && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 border-b border-critical-line bg-critical-tint p-3 font-medium text-critical"
        >
          <p className="min-w-0 flex-1 basis-60">
            {t(
              problem === 'decoder-not-loaded'
                ? 'viewer.partialRetry'
                : canDownload
                  ? 'viewer.partial'
                  : 'viewer.partialViewOnly',
            )}
          </p>
          {problem === 'decoder-not-loaded' && (
            <Button variant="secondary" size="sm" onClick={reopen}>
              {t('viewer.tryAgain')}
            </Button>
          )}
        </div>
      )}
      {/* The sheet never mirrors. A scrollable region must be reachable by keyboard. */}
      <div className={isExpanded ? 'flex min-h-0 flex-1' : 'contents'}>
        <div
          ref={frame}
          role="region"
          aria-label={label}
          tabIndex={0}
          dir="ltr"
          // A sheet that is drawn on keeps its frame as it zooms, so the point under the pointer
          // can stay under it.
          style={
            layer && !isExpanded && aspect !== undefined ? fixedHeight(width, aspect) : undefined
          }
          onKeyDown={onKeyDown}
          // A sheet with something left out must not look like a complete one.
          className={`overflow-auto bg-surface-2 [scrollbar-gutter:stable_both-edges] ${
            isExpanded ? 'min-w-0 flex-1' : 'max-h-[max(70vh,calc(100dvh-13rem))]'
          } ${layer ? 'touch-none select-none' : ''} ${
            problem ? 'border-4 border-dashed border-critical-line' : ''
          }`}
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
            {layer && shownBox !== undefined && layer.overlay(shownBox)}
          </div>
        </div>
        {isExpanded && layer && (
          <div className="hidden w-80 shrink-0 overflow-y-auto border-s border-divider p-3 lg:block">
            {layer.aside}
          </div>
        )}
      </div>
    </div>
  );
}
