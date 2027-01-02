import type { ReactNode } from 'react';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  AlertIcon,
  Skeleton,
  SECTION_HEADING_LEVEL,
  type HeadingLevel,
} from '../ui';
import { cx } from '../ui/class-names';

export type WidgetStaleness = 'fresh' | 'stale' | 'failed';

export interface WidgetFreshness {
  readonly staleness: WidgetStaleness;
  /** "Updated 14:05, 2 min ago" (from `meta.computedAt`), already formatted and translated. */
  readonly updatedLabel: string;
  /** Stale and failed only: what is wrong, in words ("may be out of date"). */
  readonly warning?: string;
  /** Failed only: the stable error code, shown beside the retry control. */
  readonly errorCode?: string;
  /** Failed only: label of the retry control. */
  readonly retryLabel?: string;
}

interface FrameBase {
  readonly title: string;
  readonly headingLevel?: HeadingLevel;
  /** Controls in the header, such as a period picker. */
  readonly actions?: ReactNode;
  /** Space kept for the body in rem, so a late result causes no layout shift. */
  readonly minBodyRem?: number;
  readonly className?: string;
}

export type WidgetFrameProps = FrameBase &
  (
    | {
        readonly status: 'loading';
        /** Read out while loading, for example "Loading progress". */
        readonly loadingLabel: string;
      }
    | {
        readonly status: 'empty';
        readonly emptyTitle: string;
        readonly emptyDescription?: string;
        readonly emptyAction?: ReactNode;
        /** For an empty answer that could not be refreshed: "nothing" may no longer be true. */
        readonly freshness?: WidgetFreshness;
        readonly onRetry?: () => void;
      }
    | {
        readonly status: 'error';
        /** An `ApiError` shows its problem title and request id. Nothing else is rendered from it. */
        readonly error?: unknown;
        readonly correlationId?: string;
        readonly errorTitle?: string;
        readonly errorDescription?: string;
        readonly onRetry?: () => void;
      }
    | {
        readonly status: 'ready';
        readonly freshness?: WidgetFreshness;
        /** What is listed waits for the reader. */
        readonly isWaiting?: boolean;
        /** Retry for the failed-recompute state, where the last good value stays on screen. */
        readonly onRetry?: () => void;
        readonly children: ReactNode;
      }
  );

const DEFAULT_MIN_BODY_REM = 10;

/** Stale and failed are always words plus an icon, never colour alone (design dashboards §4.4). */
function Freshness({
  freshness,
  onRetry,
}: {
  readonly freshness: WidgetFreshness;
  readonly onRetry: (() => void) | undefined;
}) {
  const problem = freshness.staleness !== 'fresh';
  return (
    <div className="mt-3 flex flex-col gap-2 text-sm">
      <p className="text-text-muted">{freshness.updatedLabel}</p>
      {/* One live region that always exists, so a change of state is announced politely once. */}
      <div role="status" aria-live="polite">
        {problem && freshness.warning && (
          <p className="flex items-center gap-2 text-attention">
            <AlertIcon className="size-4 shrink-0" />
            <span>{freshness.warning}</span>
            {freshness.errorCode && <span className="text-text-muted">{freshness.errorCode}</span>}
          </p>
        )}
      </div>
      {freshness.staleness === 'failed' && onRetry && freshness.retryLabel && (
        <div>
          <Button variant="secondary" onClick={onRetry}>
            {freshness.retryLabel}
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * The frame every dashboard widget sits in: a titled card with one body that is loading, empty,
 * failed or ready. The error state shows a retry and the correlation id and never internals; the
 * loading state is announced and holds the body's height.
 */
export function WidgetFrame(props: WidgetFrameProps) {
  const headingLevel = props.headingLevel ?? SECTION_HEADING_LEVEL;
  const minHeight = `${String(props.minBodyRem ?? DEFAULT_MIN_BODY_REM)}rem`;
  return (
    <Card
      title={props.title}
      headingLevel={headingLevel}
      actions={props.actions}
      isWaiting={props.status === 'ready' && props.isWaiting === true}
      className={cx('flex flex-col', props.className)}
    >
      <div style={{ minBlockSize: minHeight }} aria-busy={props.status === 'loading'}>
        {props.status === 'loading' && (
          <div role="status" className="flex flex-col gap-3">
            <span className="sr-only">{props.loadingLabel}</span>
            <Skeleton className="h-6 w-1/3" />
            <Skeleton className="h-32 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        )}
        {props.status === 'empty' && (
          <EmptyState
            title={props.emptyTitle}
            headingLevel={Math.min(headingLevel + 1, 4) as HeadingLevel}
            {...(props.emptyDescription === undefined
              ? {}
              : { description: props.emptyDescription })}
            {...(props.emptyAction === undefined ? {} : { action: props.emptyAction })}
          />
        )}
        {props.status === 'error' && (
          <ErrorState
            headingLevel={Math.min(headingLevel + 1, 4) as HeadingLevel}
            {...(props.error === undefined ? {} : { error: props.error })}
            {...(props.correlationId === undefined ? {} : { correlationId: props.correlationId })}
            {...(props.errorTitle === undefined ? {} : { title: props.errorTitle })}
            {...(props.errorDescription === undefined
              ? {}
              : { description: props.errorDescription })}
            {...(props.onRetry === undefined ? {} : { onRetry: props.onRetry })}
          />
        )}
        {props.status === 'ready' && props.children}
      </div>
      {(props.status === 'ready' || props.status === 'empty') && props.freshness && (
        <Freshness freshness={props.freshness} onRetry={props.onRetry} />
      )}
    </Card>
  );
}
