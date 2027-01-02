import {
  latestMinutesWidgetSchema,
  type DashboardWidget,
  type LatestMinutesWidget,
} from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { WidgetFrame } from '../../components/widgets/widget-frame';
import { useFormatters } from '../../i18n/use-formatters';
import { ActionRow } from './action-row';
import { BriefFooter, BriefRow, useEitherLanguage } from './brief-row';
import { emptyFrame, unreadFrame, useCardData } from './widget-state';

export interface LatestMinutesWidgetCardProps {
  readonly widget: DashboardWidget;
  readonly projectId: string;
}

/** The minutes of the meeting held last, then what is still to be done from them. */
export function LatestMinutesWidgetCard({ widget, projectId }: LatestMinutesWidgetCardProps) {
  const { t } = useTranslation('dashboard');
  const format = useFormatters();
  const words = useEitherLanguage();
  const card = useCardData<LatestMinutesWidget>(widget, projectId, latestMinutesWidgetSchema);
  const { data, title } = card;

  if (!data) return <WidgetFrame {...unreadFrame(card, t)} />;
  const { minutes, actions } = data;
  if (minutes === null) {
    return <WidgetFrame {...emptyFrame(card, t('minutesCard.empty'))} />;
  }
  const held = t('minutesCard.meeting', { date: format.date(new Date(minutes.heldOn)) });

  return (
    <WidgetFrame title={title} status="ready" {...card.freshness} onRetry={card.retry}>
      <ul className="mb-3">
        <BriefRow
          name={words(minutes.titleEn, minutes.titleAr) || held}
          link={minutes.link}
          details={
            <>
              <bdi>{minutes.reference}</bdi>
              {' · '}
              {held}
            </>
          }
          note={
            <>
              {t('minutesCard.version', { version: minutes.versionNo })}
              {' · '}
              {t('minutesCard.decisions', { count: minutes.decisions })}
            </>
          }
        />
      </ul>
      {actions.length === 0 ? (
        <p className="text-sm text-text-muted">{t('minutesCard.noActions')}</p>
      ) : (
        <>
          <h3 className="text-sm font-medium text-text-muted">{t('minutesCard.actions')}</h3>
          <ul>
            {actions.map((action) => (
              <ActionRow key={action.actionId} action={action} />
            ))}
          </ul>
        </>
      )}
      <BriefFooter
        title={title}
        register={`/projects/${projectId}/meetings`}
        shown={data.hasMoreActions ? actions.length : undefined}
      />
    </WidgetFrame>
  );
}
