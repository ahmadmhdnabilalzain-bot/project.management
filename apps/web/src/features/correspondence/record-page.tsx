import type { CorrespondenceDetail } from '@pm/contracts';
import { Link, useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Badge, Card, ErrorState, Heading, PageHeader, Skeleton } from '../../components/ui';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useCorrespondence } from './queries';
import { RecordActions } from './record-actions';
import { useRecordFacts } from './record-facts';
import { Files } from './record-files';
import { RECORD_PATH } from './register-page';
import { StateBadge } from './text';

const REGISTER_PATH = '/projects/$projectId/document-control/correspondence';

/** One instruction, letter or memo: what it says, where it stands and what answers it. */
export function RecordPage() {
  const projectId = useProjectId() ?? '';
  const { correspondenceId = '' }: { correspondenceId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const { data, error, refetch } = useCorrespondence(user, projectId, correspondenceId);
  const { t } = useTranslation('document-control');

  if (data) return <Record projectId={projectId} record={data} />;
  // Hidden and missing look the same: the server does not say which.
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <NotFoundPage />;
  }
  if (error) {
    return (
      <ErrorState
        title={t('correspondence.errorTitle')}
        error={error}
        onRetry={() => void refetch()}
      />
    );
  }
  return <Skeleton />;
}

function Record({
  projectId,
  record,
}: {
  readonly projectId: string;
  readonly record: CorrespondenceDetail;
}) {
  const { t } = useTranslation('document-control');
  const { standing, effect, details } = useRecordFacts(record);
  useDocumentTitle(record.subject);

  return (
    <>
      <PageHeader
        title={record.subject}
        breadcrumbs={[
          {
            label: t('correspondence.title'),
            to: REGISTER_PATH.replace('$projectId', projectId),
          },
          { label: record.reference ?? t('correspondence.noRef') },
        ]}
        mark={<StateBadge state={record.state} />}
        actions={<RecordActions projectId={projectId} record={record} />}
      />
      {/* Where it stands, before anything else. */}
      <p className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="font-medium">{t(`correspondence.kind.${record.kind}`)}</span>
        {standing.map((line) => (
          <span key={line.text} className="flex flex-wrap items-center gap-x-2">
            {line.text}
            {line.isLate && <Badge tone="danger">{t('correspondence.lateMark')}</Badge>}
          </span>
        ))}
        {record.contractualNotice && (
          <Badge tone="warning">{t('correspondence.contractualNotice')}</Badge>
        )}
      </p>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <Card>
            <p dir="auto" lang={record.lang} className="whitespace-pre-wrap">
              {record.body}
            </p>
          </Card>
          {effect !== null && (
            <Card className="flex flex-col gap-1">
              <Heading level={2} className="text-lg">
                {t('correspondence.effect')}
              </Heading>
              <p>{effect}</p>
            </Card>
          )}
          {record.voidReason !== null && (
            <Card className="flex flex-col gap-1">
              <Heading level={2} className="text-lg">
                {t('correspondence.field.reason')}
              </Heading>
              <p dir="auto">{record.voidReason}</p>
            </Card>
          )}
          <Thread projectId={projectId} record={record} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Files projectId={projectId} record={record} />
          <Card>
            <Heading level={2} className="mb-3 text-lg">
              {t('correspondence.details')}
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
        </div>
      </div>
    </>
  );
}

/** What this one answers and what answers it, as far as the caller may see them. */
function Thread({
  projectId,
  record,
}: {
  readonly projectId: string;
  readonly record: CorrespondenceDetail;
}) {
  const { t } = useTranslation('document-control');
  const linked = [
    ...(record.repliesTo ? [{ ...record.repliesTo, label: t('correspondence.answers') }] : []),
    ...record.replies.map((reply) => ({ ...reply, label: t('correspondence.answeredBy') })),
  ];
  if (linked.length === 0) return null;
  return (
    <Card className="flex flex-col gap-3">
      <Heading level={2} className="text-lg">
        {t('correspondence.thread')}
      </Heading>
      <ul className="flex flex-col divide-y divide-divider">
        {linked.map((entry) => (
          <li key={entry.id} className="flex flex-col py-2 first:pt-0 last:pb-0">
            <span className="text-sm text-text-muted">
              {entry.label} · <bdi>{entry.fromOrganisationName}</bdi>
            </span>
            <Link
              to={RECORD_PATH}
              params={{ projectId, correspondenceId: entry.id }}
              className="inline-flex min-h-11 items-center gap-2 text-accent-text underline-offset-4 hover:underline"
            >
              <bdi>{entry.reference ?? t('correspondence.noRef')}</bdi>
              <bdi>{entry.subject}</bdi>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
