import type { WidgetData } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import type { WidgetFreshness } from '../../components/widgets/widget-frame';
import { useFormatters } from '../../i18n/use-formatters';

/** What a card says about the age of its answer, after a refresh that failed as well. */
export function useWidgetFreshness(read: {
  readonly data: WidgetData | undefined;
  readonly isError: boolean;
}): WidgetFreshness | undefined {
  const { t } = useTranslation('dashboard');
  const format = useFormatters();
  if (read.data?.status !== 'ready') return undefined;
  const at = format.dateTime(new Date(read.data.meta.computedAt));
  return {
    staleness: read.isError ? 'failed' : 'fresh',
    updatedLabel: t('board.updated', { at }),
    warning: t('board.outOfDate'),
    retryLabel: t('board.retry'),
  };
}
