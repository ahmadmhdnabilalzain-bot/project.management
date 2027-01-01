import type { DecisionDetail } from '@pm/contracts';
import { Link, useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Badge, Card, ErrorState, Heading, PageHeader, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { DecisionActions } from './decision-actions';
import { DecisionFiles } from './decision-files';
import { DecisionOptions } from './decision-options';
import { DecisionStateBadge, LateBadge, useBilingual } from './decision-text';
import { useDecision, useDecisionHistory } from './queries';
import { RECORD_PATH } from './register-page';

const REGISTER_PATH = '/projects/$projectId/client-decisions';

/** One decision: who has to decide by when, the choices, what lateness costs, and what happened. */
export function DecisionPage() {
  const projectId = useProjectId() ?? '';
  const { decisionId = '' }: { decisionId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const { data, error, refetch } = useDecision(user, projectId, decisionId);
  const { t } = useTranslation('decisions');

  if (data) return <Decision key={data.id} projectId={projectId} decision={data} />;
  // Hidden and missing look the same: the server does not say which.
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <NotFoundPage />;
  }
  if (error) {
    return <ErrorState title={t('errorTitle')} error={error} onRetry={() => void refetch()} />;
  }
  return <Skeleton />;
}

function Decision({
  projectId,
  decision,
}: {
  readonly projectId: string;
  readonly decision: DecisionDetail;
}) {
  const { t } = useTranslation(['decisions', 'document-control']);
  const format = useFormatters();
  const pick = useBilingual();
  const title = pick(decision.titleEn, decision.titleAr);
  useDocumentTitle(title);
  const date = (iso: string) => format.date(new Date(iso));

  const details: readonly (readonly [string, string])[] = [
    [t('field.reference'), decision.reference ?? t('noRef')],
    [t('field.raisedBy'), decision.raisedByOrganisationName],
    [t('field.addressed'), decision.addressedOrganisationName],
    [t('field.affected'), decision.affectedOrganisationName],
    [t('field.category'), t(`category.${decision.category}`)],
    ...(decision.dueReasonCode === null
      ? []
      : ([[t('field.dueReason'), t(`dueReason.${decision.dueReasonCode}`)]] as const)),
  ];
  const note =
    decision.decisionNote === null
      ? null
      : {
          title: t(
            decision.status === 'returned'
              ? 'whyReturned'
              : decision.status === 'withdrawn'
                ? 'whyWithdrawn'
                : 'answerTitle',
          ),
          body: decision.decisionNote,
        };

  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: t('title'), to: REGISTER_PATH.replace('$projectId', projectId) },
          { label: decision.reference ?? t('noRef') },
        ]}
        mark={<DecisionStateBadge status={decision.status} />}
        actions={<DecisionActions projectId={projectId} decision={decision} />}
      />
      {/* Whose turn it is and by when, before anything else. */}
      <p className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1">
        {decision.status === 'open' && (
          <span className="font-medium">
            {t('with', { company: decision.addressedOrganisationName })}
          </span>
        )}
        {(decision.status === 'draft' || decision.status === 'returned') && (
          <span className="font-medium">
            {t('with', { company: decision.raisedByOrganisationName })}
          </span>
        )}
        <span>{t('dueOn', { date: date(decision.dueDate) })}</span>
        <LateBadge decision={decision} />
        {decision.criticalToHandover && <Badge tone="warning">{t('critical')}</Badge>}
        {decision.supersededByDecisionId !== null && (
          <Link
            to={RECORD_PATH}
            params={{ projectId, decisionId: decision.supersededByDecisionId }}
            className="inline-flex min-h-11 items-center text-accent-text underline underline-offset-4"
          >
            {t('replacedBy')}
          </Link>
        )}
        {decision.supersedesDecisionId !== null && (
          <Link
            to={RECORD_PATH}
            params={{ projectId, decisionId: decision.supersedesDecisionId }}
            className="inline-flex min-h-11 items-center text-accent-text underline underline-offset-4"
          >
            {t('replaces')}
          </Link>
        )}
      </p>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="flex min-w-0 flex-col gap-4">
          {note !== null && (
            <Card className="flex flex-col gap-2">
              <Heading level={2} className="text-lg">
                {note.title}
              </Heading>
              <p dir="auto" className="whitespace-pre-wrap">
                {note.body}
              </p>
            </Card>
          )}
          <Card className="flex flex-col gap-2">
            <Heading level={2} className="text-lg">
              {t('field.description')}
            </Heading>
            {decision.description === null ? (
              <p className="text-text-muted">{t('notWritten')}</p>
            ) : (
              <p dir="auto" lang={decision.lang} className="whitespace-pre-wrap">
                {decision.description}
              </p>
            )}
          </Card>
          {decision.responseKind === 'choice' && (
            <DecisionOptions projectId={projectId} decision={decision} />
          )}
          <Card className="flex flex-col gap-2">
            <Heading level={2} className="text-lg">
              {t('ifLate')}
            </Heading>
            {decision.effectAreas.length > 0 && (
              <ul className="flex flex-wrap gap-2">
                {decision.effectAreas.map((area) => (
                  <li key={area}>
                    <Badge tone="neutral">{t(`effect.${area}`)}</Badge>
                  </li>
                ))}
              </ul>
            )}
            {decision.lateEffectText === null ? (
              <p className="text-text-muted">{t('notWritten')}</p>
            ) : (
              <p
                dir="auto"
                lang={decision.lateEffectLang ?? undefined}
                className="whitespace-pre-wrap"
              >
                {decision.lateEffectText}
              </p>
            )}
            {decision.hasCostIfLate && <p className="text-sm">{t('costIfLate')}</p>}
            <p className="text-sm text-text-muted">{t('declared')}</p>
          </Card>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <DecisionFiles projectId={projectId} decision={decision} />
          <Card>
            <Heading level={2} className="mb-3 text-lg">
              {t('details')}
            </Heading>
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]">
              {details.map(([term, value]) => (
                <div key={term} className="contents">
                  <dt className="text-sm text-text-muted">{term}</dt>
                  <dd>
                    <bdi>{value}</bdi>
                  </dd>
                </div>
              ))}
            </dl>
          </Card>
          <History projectId={projectId} decision={decision} />
        </div>
      </div>
    </>
  );
}

function History({
  projectId,
  decision,
}: {
  readonly projectId: string;
  readonly decision: DecisionDetail;
}) {
  const { t } = useTranslation('decisions');
  const user = useSignedInUser();
  const format = useFormatters();
  const history = useDecisionHistory(user, projectId, decision.id);
  const names = new Map([
    [decision.raisedByOrganisationId, decision.raisedByOrganisationName],
    [decision.addressedOrganisationId, decision.addressedOrganisationName],
    [decision.affectedOrganisationId, decision.affectedOrganisationName],
  ]);
  return (
    <Card className="flex flex-col gap-2">
      <Heading level={2} className="text-lg">
        {t('history')}
      </Heading>
      {history.error && (
        <ErrorState
          title={t('errorTitle')}
          error={history.error}
          onRetry={() => void history.refetch()}
          headingLevel={3}
        />
      )}
      {history.isPending && <Skeleton />}
      <ol className="flex flex-col divide-y divide-divider">
        {history.data?.data.map((update) => {
          const company =
            update.organisationId === null ? undefined : names.get(update.organisationId);
          return (
            <li key={update.id} className="py-2 first:pt-0 last:pb-0">
              <p>{t(`update.${update.kind}`)}</p>
              <p className="text-sm text-text-muted">
                {company !== undefined && (
                  <>
                    <bdi>{company}</bdi> ·{' '}
                  </>
                )}
                <bdi>{format.dateTime(new Date(update.at))}</bdi>
              </p>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
