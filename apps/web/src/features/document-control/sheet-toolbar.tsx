import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  ChevronIcon,
  CloseIcon,
  ExpandIcon,
  IconButton,
  MinusIcon,
  MoreIcon,
  PHONE_QUERY,
  PlusIcon,
  Toolbar,
  useDismissible,
  useMediaQuery,
} from '../../components/ui';

interface SheetToolbarProps {
  readonly page: number;
  readonly pages: number;
  readonly isSmallest: boolean;
  readonly isLargest: boolean;
  readonly onTurn: (step: number) => void;
  readonly onZoom: (step: number) => void;
  readonly onFit: () => void;
  /** As a multiple of "fit the width". */
  readonly zoom: number;
  /** The tools of what lies on the sheet, at the start of the same bar. */
  readonly tools?: ReactNode;
  /** Where the sheet can fill the window, so as to draw on it. */
  readonly expand?: { readonly isExpanded: boolean; readonly toggle: () => void } | undefined;
}

/** Controls that act on one thing stand together, as on a drawing tool. */
const GROUP =
  'flex items-center rounded-control border border-divider-strong bg-surface p-px shadow-elev-1';
const TOOL = 'min-w-9 px-2 max-md:min-w-11';

/** Pages and zoom. On a phone they are one row, and fitting the width is under a menu button. */
export function SheetToolbar(props: SheetToolbarProps) {
  const { page, pages, isSmallest, isLargest, onTurn, onZoom, onFit, expand, tools } = props;
  const percent = `${String(Math.round(props.zoom * 100))}%`;
  const isFitted = percent === '100%';
  const hasTools = tools !== undefined;
  const { t } = useTranslation('document-control');
  const isPhone = useMediaQuery(PHONE_QUERY);
  const bar = (
    <Toolbar
      label={t('viewer.controls')}
      className={`flex items-center gap-1 ${
        hasTools ? 'grow' : 'border-b border-divider bg-surface-2 p-1.5 md:gap-2'
      }`}
      data-testid="sheet-toolbar"
    >
      {pages > 1 && (
        <span className={GROUP}>
          <Button
            variant="ghost"
            size="sm"
            className={TOOL}
            aria-label={t('viewer.previous')}
            aria-disabled={page === 1}
            onClick={() => {
              onTurn(-1);
            }}
          >
            <ChevronIcon className="size-5 shrink-0 -scale-x-100 rtl:scale-x-100" />
          </Button>
          <span className="px-1 text-sm whitespace-nowrap tabular-nums">
            {isPhone || hasTools ? (
              <>
                <span aria-hidden="true">{t('viewer.pageShort', { page, pages })}</span>
                <span className="sr-only">{t('viewer.page', { page, pages })}</span>
              </>
            ) : (
              t('viewer.page', { page, pages })
            )}
          </span>
          <Button
            variant="ghost"
            size="sm"
            className={TOOL}
            aria-label={t('viewer.next')}
            aria-disabled={page === pages}
            onClick={() => {
              onTurn(1);
            }}
          >
            <ChevronIcon className="size-5 shrink-0 rtl:-scale-x-100" />
          </Button>
        </span>
      )}
      {/* Placed by the page's direction; plus and minus themselves do not mirror. */}
      <span className={hasTools ? undefined : 'ms-auto'}>
        <span className={GROUP} dir="ltr" data-testid="sheet-zoom">
          <Button
            variant="ghost"
            size="sm"
            className={TOOL}
            aria-label={t('viewer.zoomOut')}
            aria-disabled={isSmallest}
            onClick={() => {
              onZoom(-1);
            }}
          >
            <MinusIcon />
          </Button>
          {!isPhone && (
            // Once the sheet is not fitted the button says how close it is, and fits it again.
            <Button
              variant="ghost"
              size="sm"
              className="rounded-none border-x-divider whitespace-nowrap tabular-nums"
              aria-label={isFitted ? undefined : `${percent} ${t('viewer.fit')}`}
              title={isFitted ? undefined : t('viewer.fit')}
              onClick={onFit}
            >
              {isFitted ? t('viewer.fit') : percent}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            className={TOOL}
            aria-label={t('viewer.zoomIn')}
            aria-disabled={isLargest}
            onClick={() => {
              onZoom(1);
            }}
          >
            <PlusIcon />
          </Button>
        </span>
      </span>
      {expand && (
        <IconButton
          label={t(expand.isExpanded ? 'viewer.shrink' : 'viewer.expand')}
          title={t(expand.isExpanded ? 'viewer.shrink' : 'viewer.expand')}
          icon={expand.isExpanded ? <CloseIcon /> : <ExpandIcon />}
          className={hasTools ? 'ms-auto' : undefined}
          onClick={expand.toggle}
        />
      )}
      {isPhone && <MoreMenu onFit={onFit} />}
    </Toolbar>
  );
  if (!hasTools) return bar;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-divider bg-surface-2 p-1.5">
      {tools}
      {bar}
    </div>
  );
}

function MoreMenu({ onFit }: { readonly onFit: () => void }) {
  const { t } = useTranslation('document-control');
  const { isOpen, toggle, close, containerRef, triggerRef } = useDismissible();
  return (
    <div ref={containerRef} className="relative">
      <IconButton
        ref={triggerRef}
        label={t('viewer.more')}
        icon={<MoreIcon />}
        aria-expanded={isOpen}
        onClick={toggle}
      />
      {isOpen && (
        <div className="absolute end-0 z-10 mt-1 rounded-card border border-card-line bg-raised p-1 shadow-elev-3">
          <Button
            variant="ghost"
            size="sm"
            className="whitespace-nowrap"
            onClick={() => {
              close();
              onFit();
            }}
          >
            {t('viewer.fit')}
          </Button>
        </div>
      )}
    </div>
  );
}
