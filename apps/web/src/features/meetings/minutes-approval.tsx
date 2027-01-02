import type { IssuedMinutesResponse } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button, Card } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from './command-error';
import { useApproveMinutes } from './minutes-queries';

/** Who approved the minutes, or that they wait; the button for whoever may decide now. */
export function MinutesApproval({
  projectId,
  minutes,
}: {
  readonly projectId: string;
  readonly minutes: IssuedMinutesResponse;
}) {
  const { t } = useTranslation('meetings');
  const format = useFormatters();
  const approve = useApproveMinutes(useSignedInUser(), projectId);
  const { approval, openStep } = minutes;

  return (
    <Card title={t('minutes.approval.title')}>
      {approval === null ? (
        <p>{t('minutes.approval.waiting')}</p>
      ) : (
        <p>
          {t('minutes.approval.by')} <bdi>{approval.approvedByName}</bdi>
          {' · '}
          {format.dateTime(new Date(approval.approvedAt))}
        </p>
      )}
      {openStep && (
        <Button
          className="mt-3"
          isLoading={approve.isPending}
          onClick={() => {
            approve.mutate(openStep);
          }}
        >
          {t('minutes.approval.approve')}
        </Button>
      )}
      {approve.error && <CommandError error={approve.error} />}
    </Card>
  );
}
