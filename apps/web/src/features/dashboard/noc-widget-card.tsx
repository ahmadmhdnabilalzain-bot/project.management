import { nocWidgetSchema, type DashboardWidget, type NocWidget } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { WidgetFrame } from '../../components/widgets/widget-frame';
import { BriefFooter, BriefRow, useEitherLanguage } from './brief-row';
import { emptyFrame, unreadFrame, useCardData } from './widget-state';

export interface NocWidgetCardProps {
  readonly widget: DashboardWidget;
  readonly projectId: string;
}

/** The NOCs, permits and approvals that still wait for somebody, the worst first. */
export function NocWidgetCard({ widget, projectId }: NocWidgetCardProps) {
  const { t } = useTranslation('dashboard');
  const words = useEitherLanguage();
  const card = useCardData<NocWidget>(widget, projectId, nocWidgetSchema);
  const { data, title } = card;

  if (!data) return <WidgetFrame {...unreadFrame(card, t)} />;
  if (data.outstanding === 0) {
    return <WidgetFrame {...emptyFrame(card, t('nocCard.empty'))} />;
  }

  return (
    <WidgetFrame title={title} status="ready" {...card.freshness} onRetry={card.retry}>
      <p className="mb-2 flex flex-wrap gap-x-3 text-sm">
        <span className="font-medium text-ink">
          {t('nocCard.count', { count: data.outstanding })}
        </span>
        <span className="text-text-muted">{t('nocCard.met', { count: data.met })}</span>
      </p>
      <ul>
        {data.items.map((item) => (
          <BriefRow
            key={item.requirementId}
            name={words(item.titleEn, item.titleAr)}
            link={item.link}
            late={item.state === 'failed' || item.state === 'expired'}
            details={
              <>
                <bdi>{item.reference}</bdi>
                {' · '}
                {t(`nocCard.state.${item.state}`)}
              </>
            }
          />
        ))}
      </ul>
      <BriefFooter
        title={title}
        register={`/projects/${projectId}/authority-requirements`}
        shown={data.hasMore ? data.items.length : undefined}
      />
    </WidgetFrame>
  );
}
