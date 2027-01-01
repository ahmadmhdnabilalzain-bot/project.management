import type { DashboardWidget } from '@pm/contracts';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { WidgetFrameProps, WidgetFreshness } from '../../components/widgets/widget-frame';
import { useFormatters } from '../../i18n/use-formatters';
import { useLanguage } from '../../i18n/use-language';
import { useSignedInUser } from '../auth/session-context';
import { useWidgetData } from './widget-queries';

/** The shape a card reads its answer with: a schema of `@pm/contracts`. */
interface DataSchema<T> {
  readonly safeParse: (data: unknown) => { readonly data?: T | undefined };
}

/** One widget's answer, and what its frame says about how old it is. */
export function useCardData<T>(widget: DashboardWidget, projectId: string, schema: DataSchema<T>) {
  const { t } = useTranslation('dashboard');
  const language = useLanguage();
  const format = useFormatters();
  const read = useWidgetData(useSignedInUser(), projectId, widget.id, language);
  // The server held the answer against this schema; the type is all that is taken from it here.
  const data = read.data?.status === 'ready' ? schema.safeParse(read.data.data).data : undefined;
  const computedAt = read.data?.status === 'ready' ? read.data.meta.computedAt : undefined;
  const freshness: WidgetFreshness | undefined =
    computedAt === undefined
      ? undefined
      : {
          staleness: read.isError ? 'failed' : 'fresh',
          updatedLabel: t('board.updated', { at: format.dateTime(new Date(computedAt)) }),
          warning: t('board.outOfDate'),
          retryLabel: t('board.retry'),
        };
  return {
    title: widget.title[language],
    data,
    freshness: freshness === undefined ? {} : { freshness },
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
