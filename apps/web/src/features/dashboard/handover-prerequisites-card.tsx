import {
  handoverPrerequisitesWidgetSchema,
  type DashboardWidget,
  type HandoverPrerequisitesWidget,
} from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { WidgetFrame } from '../../components/widgets/widget-frame';
import { BriefFooter, BriefRow, useEitherLanguage } from './brief-row';
import { emptyFrame, unreadFrame, useCardData } from './widget-state';

export interface HandoverPrerequisitesCardProps {
  readonly widget: DashboardWidget;
  readonly projectId: string;
}

/** The authority certificates and NOCs that handover still waits for. */
export function HandoverPrerequisitesCard({ widget, projectId }: HandoverPrerequisitesCardProps) {
  const { t } = useTranslation('dashboard');
  const words = useEitherLanguage();
  const card = useCardData<HandoverPrerequisitesWidget>(
    widget,
    projectId,
    handoverPrerequisitesWidgetSchema,
  );
  const { data, title } = card;

  if (!data) return <WidgetFrame {...unreadFrame(card, t)} />;
  if (data.coverage === 'none') {
    return <WidgetFrame {...emptyFrame(card, t('handoverCard.none'))} />;
  }

  return (
    <WidgetFrame title={title} status="ready" {...card.freshness} onRetry={card.retry}>
      <p className="mb-2 flex flex-wrap gap-x-3 text-sm">
        <span className="font-medium text-ink">
          {t('handoverCard.count', { count: data.outstanding })}
        </span>
        <span className="text-text-muted">{t('handoverCard.met', { count: data.met })}</span>
      </p>
      {data.coverage === 'partial' && (
        <p className="mb-2 text-sm text-text-muted">{t('handoverCard.partial')}</p>
      )}
      <ul>
        {data.items.map((item) => (
          <BriefRow
            key={item.requirementId}
            name={words(item.titleEn, item.titleAr)}
            link={item.link}
            late={item.state === 'failed' || item.state === 'expired'}
            details={t(`nocCard.state.${item.state}`)}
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
