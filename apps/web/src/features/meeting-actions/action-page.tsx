import type { MeetingActionDetailResponse } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NotFoundPage } from '../../routes/not-found-page';
import { ApiError } from '../../api/errors';
import { Button, Card, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { ActionBadges, useActionText } from './action-text';
import { CheckDialog } from './check-dialog';
import { ACTIONS_PATH } from './paths';
import { useAction } from './queries';

export function ActionPage() {
  const projectId = useProjectId() ?? '';
  const { actionId = '' }: { actionId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const { data, error, refetch } = useAction(user, projectId, actionId);
  const { t } = useTranslation('meeting-actions');

  if (data) return <Action projectId={projectId} action={data} />;
  // Hidden and missing look the same: the server does not say which.
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <NotFoundPage />;
  }
  if (error) {
    return <ErrorState title={t('errorTitle')} error={error} onRetry={() => void refetch()} />;
  }
  return <Skeleton />;
}

/** The steps offered on the page; what is accepted, returned or flagged is recorded as a check. */
const STEPS = ['reportDone', 'check'] as const;

function Action({
  projectId,
  action,
}: {
  readonly projectId: string;
  readonly action: MeetingActionDetailResponse;
}) {
  const { t } = useTranslation('meeting-actions');
  const format = useFormatters();
  const { text, company } = useActionText();
  const [asking, setAsking] = useState<(typeof STEPS)[number]>();
  const day = (iso: string) => format.date(new Date(iso));
  useDocumentTitle(action.ref);

  const facts: readonly (readonly [string, string | null])[] = [
    [t('column.company'), company(action.organisationName)],
    [t('field.for'), action.forOrganisationName && company(action.forOrganisationName)],
    [t('field.person'), action.personName],
    [t('column.due'), day(action.dueOn)],
    [t('field.checkedBy'), company(action.checkOrganisationName)],
    [t('field.checker'), action.checker?.name ?? null],
    [t('column.check'), day(action.checkOn)],
  ];

  return (
    <>
      <PageHeader
        title={action.ref}
        breadcrumbs={[
          { label: t('title'), to: ACTIONS_PATH.replace('$projectId', projectId) },
          { label: action.ref },
        ]}
        mark={<ActionBadges action={action} />}
        actions={STEPS.filter((step) => action.actions.includes(step)).map((step) => (
          <Button
            key={step}
            variant={
              step === 'reportDone' && action.actions.includes('check') ? 'secondary' : 'primary'
            }
            onClick={() => {
              setAsking(step);
            }}
          >
            {t(`step.${step}`)}
          </Button>
        ))}
      />
      <div className="flex flex-col gap-4">
        <Card>
          <p className="mb-3">
            <bdi>{text(action)}</bdi>
          </p>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            {facts.map(([label, value]) =>
              value === null ? null : (
                <div key={label}>
                  <dt className="text-text-muted">{label}</dt>
                  <dd>
                    <bdi>{value}</bdi>
                  </dd>
                </div>
              ),
            )}
          </dl>
        </Card>
        <Card title={t('checks')}>
          {action.checks.length === 0 ? (
            <p className="text-sm text-text-muted">{t('noChecks')}</p>
          ) : (
            <ol className="flex flex-col gap-3 text-sm">
              {action.checks.map((check) => (
                <li key={check.at}>
                  <p className="font-medium">
                    {t(`result.${check.result}`)}
                    {' · '}
                    {day(check.checkDate)}
                    {' · '}
                    <bdi>{company(check.organisationName)}</bdi>
                  </p>
                  {check.note !== null && (
                    <p>
                      <bdi>{check.note}</bdi>
                    </p>
                  )}
                  {check.nextCheckOn !== null && (
                    <p className="text-text-muted">
                      {t('nextOn', { date: day(check.nextCheckOn) })}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          )}
        </Card>
        <Card title={t('history')}>
          {action.history.length === 0 ? (
            <p className="text-sm text-text-muted">{t('noHistory')}</p>
          ) : (
            <ol className="flex flex-col gap-3 text-sm">
              {action.history.map((entry) => (
                <li key={entry.at}>
                  <p className="font-medium">
                    {t(`event.${entry.kind}`)}
                    {' · '}
                    {format.dateTime(new Date(entry.at))}
                    {' · '}
                    <bdi>{company(entry.organisationName)}</bdi>
                  </p>
                  {entry.changes !== null && <Changes changes={entry.changes} />}
                  {entry.note !== null && (
                    <p>
                      <bdi>{entry.note}</bdi>
                    </p>
                  )}
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>
      {asking !== undefined && (
        <CheckDialog
          projectId={projectId}
          action={action}
          step={asking}
          onClose={() => {
            setAsking(undefined);
          }}
        />
      )}
    </>
  );
}

/** What the issued minutes changed, each field with what it said before. */
function Changes({
  changes,
}: {
  readonly changes: NonNullable<MeetingActionDetailResponse['history'][number]['changes']>;
}) {
  const { t } = useTranslation('meeting-actions');
  const format = useFormatters();
  return (
    <ul>
      {changes.map(({ field, from, to }) => {
        const isDay = field === 'dueOn' || field === 'checkOn';
        const shown = (value: string | null) =>
          value === null ? t('change.none') : isDay ? format.date(new Date(value)) : value;
        return (
          <li key={field}>
            <bdi>
              {t('change.line', {
                field: t(`change.field.${field}`),
                from: shown(from),
                to: shown(to),
              })}
            </bdi>
          </li>
        );
      })}
    </ul>
  );
}
