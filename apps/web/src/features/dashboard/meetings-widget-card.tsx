import { meetingsWidgetSchema, type DashboardWidget, type MeetingsWidget } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui';
import { WidgetFrame } from '../../components/widgets/widget-frame';
import { useFormatters } from '../../i18n/use-formatters';
import { BriefFooter, BriefRow, useEitherLanguage } from './brief-row';
import { unreadFrame, useCardData } from './widget-state';

export interface MeetingsWidgetCardProps {
  readonly widget: DashboardWidget;
  readonly projectId: string;
}

/** The meetings that name the reader, then the actions their company has not finished. */
export function MeetingsWidgetCard({ widget, projectId }: MeetingsWidgetCardProps) {
  const { t } = useTranslation('dashboard');
  const format = useFormatters();
  const words = useEitherLanguage();
  const card = useCardData<MeetingsWidget>(widget, projectId, meetingsWidgetSchema);
  const { data, title } = card;

  if (!data) return <WidgetFrame {...unreadFrame(card, t)} />;
  const { meetings, actions } = data;
  if (meetings.length === 0 && actions.length === 0) {
    return <WidgetFrame title={title} status="empty" emptyTitle={t('meetingsCard.empty')} />;
  }

  return (
    <WidgetFrame title={title} status="ready" {...card.freshness} onRetry={card.retry}>
      {meetings.length > 0 && (
        <>
          <h3 className="text-sm font-medium text-text-muted">{t('meetingsCard.coming')}</h3>
          <ul className="mb-3">
            {meetings.map((meeting) => (
              <BriefRow
                key={meeting.meetingId}
                name={words(meeting.titleEn, meeting.titleAr) || t('meetingsCard.untitled')}
                link={meeting.link}
                details={
                  <>
                    {format.dateTime(new Date(meeting.scheduledAt))}
                    {meeting.venue !== null && (
                      <>
                        {' · '}
                        <bdi>{meeting.venue}</bdi>
                      </>
                    )}
                  </>
                }
              />
            ))}
          </ul>
        </>
      )}
      {actions.length > 0 && (
        <>
          <h3 className="text-sm font-medium text-text-muted">{t('meetingsCard.actions')}</h3>
          <ul>
            {actions.map((action) => {
              const due = format.date(new Date(action.dueOn));
              return (
                <BriefRow
                  key={action.actionId}
                  name={words(action.textEn, action.textAr)}
                  link={action.link}
                  late={action.overdue}
                  details={
                    <>
                      <bdi>{action.reference}</bdi>
                      {' · '}
                      <bdi>{words(action.companyName, action.companyNameAr)}</bdi>
                    </>
                  }
                  note={
                    action.overdue ? (
                      <Badge tone="danger">{t('work.overdue', { date: due })}</Badge>
                    ) : (
                      t('updates.due', { date: due })
                    )
                  }
                />
              );
            })}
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
