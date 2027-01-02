import { variationsWidgetSchema, type DashboardWidget, type VariationsWidget } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { WidgetFrame } from '../../components/widgets/widget-frame';
import { BriefFooter, BriefRow, useEitherLanguage } from './brief-row';
import { emptyFrame, unreadFrame, useCardData } from './widget-state';

export interface VariationsWidgetCardProps {
  readonly widget: DashboardWidget;
  readonly projectId: string;
}

/** What waits for the owner, then what else is open or decided. No amount is ever shown. */
export function VariationsWidgetCard({ widget, projectId }: VariationsWidgetCardProps) {
  const { t } = useTranslation('dashboard');
  const words = useEitherLanguage();
  const card = useCardData<VariationsWidget>(widget, projectId, variationsWidgetSchema);
  const { data, title } = card;

  if (!data) return <WidgetFrame {...unreadFrame(card, t)} />;
  if (data.items.length === 0) {
    return <WidgetFrame {...emptyFrame(card, t('variationsCard.empty'))} />;
  }

  return (
    <WidgetFrame title={title} status="ready" {...card.freshness} onRetry={card.retry}>
      <ul>
        {data.items.map((item) => {
          const effects = [
            item.daysClaimed === null ? '' : t('variationsCard.days', { count: item.daysClaimed }),
            item.affectsCompletion ? t('variationsCard.affects') : '',
            item.hasCost ? t('variationsCard.hasCost') : '',
          ].filter(Boolean);
          return (
            <BriefRow
              key={item.variationId}
              name={words(item.titleEn, item.titleAr)}
              link={item.link}
              details={
                <>
                  {item.reference !== null && (
                    <>
                      <bdi>{item.reference}</bdi>
                      {' · '}
                    </>
                  )}
                  {/* A draft and a withdrawn variation are not listed. */}
                  {item.status !== 'draft' &&
                    item.status !== 'withdrawn' &&
                    t(`variationsCard.status.${item.status}`)}
                </>
              }
              note={effects.length === 0 ? undefined : effects.join(' · ')}
            />
          );
        })}
      </ul>
      <BriefFooter
        title={title}
        register={`/projects/${projectId}/variations`}
        shown={data.hasMore ? data.items.length : undefined}
      />
    </WidgetFrame>
  );
}
