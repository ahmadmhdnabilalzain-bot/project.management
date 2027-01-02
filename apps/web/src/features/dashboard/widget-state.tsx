import type { DashboardWidget } from '@pm/contracts';
import type { TFunction } from 'i18next';
import { useEffect } from 'react';
import type { WidgetFrameProps } from '../../components/widgets/widget-frame';
import { useLanguage } from '../../i18n/use-language';
import { logger } from '../../observability/logger';
import { useSignedInUser } from '../auth/session-context';
import { useWidgetFreshness } from './widget-freshness';
import { useWidgetData } from './widget-queries';

/** The shape a card reads its answer with: a schema of `@pm/contracts`. */
interface DataSchema<T> {
  readonly safeParse: (data: unknown) => { readonly data?: T | undefined };
}

/** One widget's answer, and what its frame says about how old it is. */
export function useCardData<T>(widget: DashboardWidget, projectId: string, schema: DataSchema<T>) {
  const language = useLanguage();
  const read = useWidgetData(useSignedInUser(), projectId, widget.id, language);
  const freshness = useWidgetFreshness(read);
  // The server held the answer against this schema; the type is all that is taken from it here.
  const parsed = read.data?.status === 'ready' ? schema.safeParse(read.data.data) : undefined;
  const mismatch = parsed !== undefined && parsed.data === undefined;
  useEffect(() => {
    if (mismatch) logger.error('A widget answer does not match its schema.', { widget: widget.id });
  }, [mismatch, widget.id]);
  return {
    title: widget.title[language],
    data: parsed?.data,
    freshness: freshness === undefined ? {} : { freshness },
    /** For a card with nothing to list: only a refresh that failed has anything to say there. */
    failedRefresh: read.isError && freshness !== undefined ? { freshness } : {},
    isPending: read.isPending,
    error: read.error,
    retry: () => void read.retry(),
  };
}

/**
 * What the frame says while there is nothing to show: still loading, or failed with another try.
 * Props, not a component of its own, so that the card stays the same element when data arrives.
 */
export function unreadFrame(
  card: ReturnType<typeof useCardData>,
  t: TFunction<'dashboard'>,
): WidgetFrameProps {
  const { title } = card;
  if (card.isPending) {
    return { title, status: 'loading', loadingLabel: t('board.loading', { title }) };
  }
  return {
    title,
    status: 'error',
    errorTitle: t('board.widgetFailed'),
    ...(card.error ? { error: card.error } : {}),
    onRetry: card.retry,
  };
}

/** What the frame says when there is nothing to list, which a failed refresh can put in doubt. */
export function emptyFrame(
  card: ReturnType<typeof useCardData>,
  emptyTitle: string,
): WidgetFrameProps {
  const { title, retry: onRetry, failedRefresh } = card;
  return { title, status: 'empty', emptyTitle, onRetry, ...failedRefresh };
}
