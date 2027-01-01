import { blockersWidgetSchema, type BlockersWidget, type DashboardWidget } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui';
import { WidgetFrame } from '../../components/widgets/widget-frame';
import { useFormatters } from '../../i18n/use-formatters';
import { BriefFooter, BriefRow, useEitherLanguage } from './brief-row';
import { unreadFrame, useCardData } from './widget-state';

export interface BlockersWidgetCardProps {
  readonly widget: DashboardWidget;
  readonly projectId: string;
}

/** Who is holding up whom, the soonest needed first. */
export function BlockersWidgetCard({ widget, projectId }: BlockersWidgetCardProps) {
  const { t } = useTranslation('dashboard');
  const format = useFormatters();
  const words = useEitherLanguage();
  const card = useCardData<BlockersWidget>(widget, projectId, blockersWidgetSchema);
  const { data, title } = card;

  if (!data) return <WidgetFrame {...unreadFrame(card, t)} />;
  if (data.items.length === 0) {
    return <WidgetFrame title={title} status="empty" emptyTitle={t('blockersCard.empty')} />;
  }

  return (
    <WidgetFrame title={title} status="ready" {...card.freshness} onRetry={card.retry}>
      <ul>
        {data.items.map((item) => {
          const needed = t('blockersCard.neededBy', {
            date: format.date(new Date(item.neededBy)),
          });
          return (
            <BriefRow
              key={item.blockerId}
              name={words(item.titleEn, item.titleAr)}
              link={item.link}
              late={item.late}
              details={
                <>
                  <bdi>{item.reference}</bdi>
                  {' · '}
                  {t('board.since', { date: format.date(new Date(item.since)) })}
                  <span className="block text-ink">
                    {t('blockersCard.holdsUp', {
                      blocking: words(item.blockingName, item.blockingNameAr),
                      blocked: words(item.blockedName, item.blockedNameAr),
                    })}
                  </span>
                </>
              }
              note={item.late ? <Badge tone="danger">{needed}</Badge> : needed}
            />
          );
        })}
      </ul>
      <BriefFooter
        title={title}
        register={`/projects/${projectId}/blockers`}
        shown={data.hasMore ? data.items.length : undefined}
      />
    </WidgetFrame>
  );
}
