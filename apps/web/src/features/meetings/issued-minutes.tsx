import type { IssuedMinutesResponse, MeetingActionResponse } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { ActionRow } from './action-row';
import { CommandError } from './command-error';
import { textOf } from './item-text';
import { MinutesApproval } from './minutes-approval';
import { useLanguage } from '../../i18n/use-language';
import { useCompanyName } from './meeting-text';
import { useGiveCopy } from './minutes-queries';

/** What was issued, as this company was given it. */
export function IssuedMinutes({
  projectId,
  minutes,
}: {
  readonly projectId: string;
  readonly minutes: IssuedMinutesResponse;
}) {
  const { t } = useTranslation('meetings');
  const language = useLanguage();
  const companyName = useCompanyName();
  const user = useSignedInUser();
  const give = useGiveCopy(user, projectId);
  const actions = minutes.items.flatMap((item) => (item.action ? [item.action] : []));

  return (
    <div className="flex flex-col gap-4">
      <MinutesApproval projectId={projectId} minutes={minutes} />
      {minutes.withoutCopy.length > 0 && (
        <Card title={t('minutes.withoutCopy')}>
          <ul>
            {minutes.withoutCopy.map((entry) => (
              <li
                key={entry.organisationId}
                className="flex flex-wrap items-center justify-between gap-3 py-1"
              >
                <span>
                  <bdi>{companyName(entry.organisationName)}</bdi>
                  {' · '}
                  {t(`minutes.noCopy.${entry.reason}`)}
                </span>
                {entry.mayGive && (
                  <Button
                    variant="secondary"
                    isLoading={give.isPending}
                    onClick={() => {
                      give.mutate({
                        minutesId: minutes.id,
                        organisationId: entry.organisationId,
                      });
                    }}
                  >
                    {t('minutes.giveCopy')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {give.error && <CommandError error={give.error} />}
        </Card>
      )}
      <Card title={t('minutes.items')}>
        <ol className="flex flex-col">
          {minutes.items.map((item) => (
            <li key={item.itemKey} className="border-b border-divider py-3 last:border-b-0">
              <p className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-text-muted">{item.seq}</span>
                <Badge tone={item.kind === 'decision' ? 'info' : 'neutral'}>
                  {item.kind === 'decision' && item.decidedByPartyClass
                    ? t('minutes.decisionBy', {
                        side: t(`minutes.sides.${item.decidedByPartyClass}`),
                      })
                    : t(`minutes.kind.${item.kind}`)}
                </Badge>
                {item.contractualFlag && <Badge tone="warning">{t('minutes.contractual')}</Badge>}
                {item.visibility === 'restricted' && <Badge>{t('minutes.named')}</Badge>}
              </p>
              <p dir="auto" className="mt-1">
                {textOf(item, language)}
              </p>
            </li>
          ))}
        </ol>
      </Card>
      {actions.length > 0 && <ActionList projectId={projectId} actions={actions} />}
      <Card title={t('minutes.attendance')}>
        <ul>
          {minutes.attendees.map((attendee, at) => (
            <li key={`${attendee.organisationId}-${String(at)}`} className="py-1">
              <bdi>{companyName(attendee.organisationName)}</bdi>
              {attendee.personName && (
                <>
                  {' · '}
                  <bdi>{attendee.personName}</bdi>
                </>
              )}
              <span className="text-text-muted">
                {' · '}
                {t(`attendance.${attendee.attendance}`)}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

export function ActionList({
  projectId,
  actions,
  title,
}: {
  readonly projectId: string;
  readonly actions: readonly MeetingActionResponse[];
  readonly title?: string;
}) {
  const { t } = useTranslation('meetings');
  return (
    <Card title={title ?? t('minutes.actions')}>
      <ul>
        {actions.map((action) => (
          <ActionRow key={action.id} projectId={projectId} action={action} />
        ))}
      </ul>
    </Card>
  );
}
