import type { MeetingActionDetailResponse } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useCompanyName } from './meeting-text';
import { ISSUED_MINUTES_PATH } from './paths';

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-col">
      <dt className="text-xs text-text-faint">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** Who has to do it and by when, who checks it and when, and where it was decided. */
export function ActionDetails({
  projectId,
  action,
}: {
  readonly projectId: string;
  readonly action: MeetingActionDetailResponse;
}) {
  const { t } = useTranslation('meetings');
  const format = useFormatters();
  const companyName = useCompanyName();
  const company = companyName(action.organisationName);

  return (
    <Card title={t('actions.details')}>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3">
        <Fact label={t('minutes.company')}>
          <bdi>
            {action.forOrganisationName
              ? t('actions.forCompany', {
                  company,
                  other: companyName(action.forOrganisationName),
                })
              : company}
          </bdi>
        </Fact>
        <Fact label={t('minutes.person')}>
          <bdi>{action.personName ?? t('minutes.anyone')}</bdi>
        </Fact>
        <Fact label={t('minutes.dueOn')}>{format.date(new Date(action.dueOn))}</Fact>
        <Fact label={t('minutes.checker')}>
          <bdi>{companyName(action.checkOrganisationName)}</bdi>
        </Fact>
        <Fact label={t('minutes.checkOn')}>{format.date(new Date(action.checkOn))}</Fact>
      </dl>
      {action.minutesId && (
        <Link
          to={ISSUED_MINUTES_PATH}
          params={{ projectId, minutesId: action.minutesId }}
          className="mt-3 inline-flex min-h-11 items-center text-accent-text underline"
        >
          {t('actions.fromMinutes')}
        </Link>
      )}
    </Card>
  );
}
