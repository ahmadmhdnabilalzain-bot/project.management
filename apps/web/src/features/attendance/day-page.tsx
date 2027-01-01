import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, ErrorState, PageHeader, Skeleton, TextField } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useNames } from './names';
import { TODAY_PATH } from './paths';
import { PersonList, type PersonRow } from './person-list';
import { useAbsent, useHeadcount, useLate } from './queries';

/** Late and absent of the reader's own company on one day. Empty field: today. */
export function DayPage() {
  const { t } = useTranslation('attendance');
  useDocumentTitle(t('day.title'));
  const format = useFormatters();
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const [day, setDay] = useState('');
  const names = useNames(useHeadcount(user, projectId).data);
  const late = useLate(user, projectId, day);
  const absent = useAbsent(user, projectId, day);

  const lateRows: PersonRow[] =
    late.data?.data.map((line) => ({
      key: line.person.workerId,
      name: line.person.fullName,
      unnamed: t('names.unnamed'),
      details: [
        names.company(line.employerOrganisationId),
        t('names.arrived', { time: format.time(new Date(line.arrivedAt)) }),
      ],
    })) ?? [];
  const absentRows: PersonRow[] =
    absent.data?.data.map((line) => ({
      key: line.person.workerId,
      name: line.person.fullName,
      unnamed: t('names.unnamed'),
      details: [
        names.company(line.employerOrganisationId),
        names.trade(line.tradeCode),
        ...(line.pendingConfirmation ? [t('day.pending')] : []),
      ],
    })) ?? [];
  const error = late.error ?? absent.error;

  return (
    <>
      <PageHeader
        title={t('day.title')}
        breadcrumbs={[
          { label: t('title'), to: TODAY_PATH.replace('$projectId', projectId) },
          { label: t('day.title') },
        ]}
      />
      <TextField
        type="date"
        label={t('day.choose')}
        value={day === '' ? (late.data?.day ?? '') : day}
        onChange={(event) => {
          setDay(event.target.value);
        }}
        className="mb-4 max-w-60"
      />
      {error && (
        <ErrorState
          title={t('errorTitle')}
          error={error}
          onRetry={() => {
            void late.refetch();
            void absent.refetch();
          }}
          className="mb-4"
        />
      )}
      {(late.isPending || absent.isPending) && <Skeleton />}
      {late.data?.workingDay === false && <p className="mb-3">{t('day.notWorking')}</p>}
      {[late.data, absent.data].some((answer) => answer?.complete === false) && (
        <p role="alert" className="mb-3 font-medium">
          {t('incompleteList')}
        </p>
      )}
      {late.data && (
        <Card title={t('day.late')}>
          {lateRows.length === 0 ? (
            <p className="text-text-muted">{t('day.noneLate')}</p>
          ) : (
            <PersonList label={t('day.late')} rows={lateRows} />
          )}
        </Card>
      )}
      {absent.data && (
        <Card title={t('day.absent')}>
          {!absent.data.due ? (
            <p className="text-text-muted">
              {t('day.notYet', { time: format.time(new Date(absent.data.absentAt)) })}
            </p>
          ) : absentRows.length === 0 ? (
            <p className="text-text-muted">{t('day.noneAbsent')}</p>
          ) : (
            <PersonList label={t('day.absent')} rows={absentRows} />
          )}
        </Card>
      )}
    </>
  );
}
