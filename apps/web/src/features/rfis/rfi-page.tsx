import type { RfiDetail } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Heading,
  PageHeader,
  Skeleton,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useDrawingText } from '../document-control/drawing-text';
import './print.css';
import { useRfi } from './queries';
import { RfiActions } from './rfi-actions';
import { AnswerFiles, EntryFiles, RfiFiles } from './rfi-files';
import { DueIn, holderOf, RfiStateBadge } from './rfi-text';

const REGISTER_PATH = '/projects/$projectId/document-control/rfis';

/** One request: whose turn it is, the question, its answer, and what the caller may do. */
export function RfiPage() {
  const projectId = useProjectId() ?? '';
  const { rfiId = '' }: { rfiId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const { data, error, refetch } = useRfi(user, projectId, rfiId);
  const { t } = useTranslation('document-control');

  if (data) return <Rfi projectId={projectId} rfi={data} />;
  // Hidden and missing look the same: the server does not say which.
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <NotFoundPage />;
  }
  if (error) {
    return <ErrorState title={t('rfi.errorTitle')} error={error} onRetry={() => void refetch()} />;
  }
  return <Skeleton />;
}

function Rfi({ projectId, rfi }: { readonly projectId: string; readonly rfi: RfiDetail }) {
  const { t } = useTranslation('document-control');
  const format = useFormatters();
  const { discipline } = useDrawingText();
  const date = (iso: string) => format.date(new Date(iso));
  useDocumentTitle(rfi.subject);
  const holder = holderOf(rfi);
  const companyOf = (organisationId: string) =>
    organisationId === rfi.ownerOrganisationId
      ? rfi.ownerOrganisationName
      : rfi.addressedOrganisationName;
  // Each answer stands with the reason it was sent back, when it was.
  const isAboutAnswer = (kind: string) => kind === 'answer' || kind === 'rejection';
  const answers = rfi.entries.filter((entry) => isAboutAnswer(entry.kind));
  const asked = rfi.entries.filter((entry) => !isAboutAnswer(entry.kind));
  const effect =
    rfi.timeImpact === null || rfi.costImpact === null
      ? null
      : rfi.timeImpact && rfi.costImpact
        ? t('rfi.effectBoth')
        : rfi.timeImpact
          ? t('rfi.effectTime')
          : rfi.costImpact
            ? t('rfi.effectCost')
            : t('rfi.effectNone');

  const rows: readonly (readonly [string, string | null])[] = [
    [t('rfi.field.reference'), rfi.reference],
    [t('rfi.field.askedBy'), rfi.ownerOrganisationName],
    [t('rfi.field.subcontractor'), rfi.subcontractorOrganisationName],
    [t('rfi.field.addressed'), rfi.addressedOrganisationName],
    [t('rfi.field.discipline'), discipline(rfi.disciplineCode)],
    [t('rfi.field.place'), rfi.place],
    [t('rfi.field.drawing'), rfi.drawingRef],
    [t('rfi.field.spec'), rfi.specSection],
    [t('rfi.field.sentOn'), rfi.sentAt === null ? null : date(rfi.sentAt)],
  ];
  const details = rows.filter((row): row is readonly [string, string] => row[1] !== null);

  return (
    <>
      <PageHeader
        title={rfi.subject}
        breadcrumbs={[
          { label: t('rfi.title'), to: REGISTER_PATH.replace('$projectId', projectId) },
          { label: rfi.reference ?? t('rfi.noRef') },
        ]}
        mark={<RfiStateBadge state={rfi.state} />}
        actions={
          <>
            <RfiActions projectId={projectId} rfi={rfi} />
            {rfi.state !== 'draft' && (
              <Button
                variant="secondary"
                onClick={() => {
                  window.print();
                }}
              >
                {t('rfi.print')}
              </Button>
            )}
          </>
        }
      />
      {/* Whose turn it is and by when, before anything else. */}
      <p className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 print:hidden">
        {holder !== null && rfi.state !== 'draft' && (
          <span className="font-medium">{t('rfi.with', { company: holder })}</span>
        )}
        {rfi.state === 'open' && rfi.dueDate !== null && (
          <span className="flex flex-wrap items-center gap-x-2">
            {t('rfi.dueOn', { date: date(rfi.dueDate) })}
            <DueIn rfi={rfi} />
          </span>
        )}
        {rfi.state === 'clarification_requested' && <span>{t('rfi.clockStopped')}</span>}
        {rfi.pausedDays > 0 && (
          <span className="text-text-muted">{t('rfi.paused', { count: rfi.pausedDays })}</span>
        )}
        {rfi.criticalPath && <Badge tone="warning">{t('rfi.critical')}</Badge>}
      </p>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="print-sheet flex min-w-0 flex-col gap-4">
          {/* On paper the sheet says which request it is. */}
          <div className="hidden print:block">
            <p className="text-lg font-medium">
              <bdi>{rfi.reference}</bdi> · <bdi>{rfi.subject}</bdi>
            </p>
            <dl>
              {details.map(([term, value]) => (
                <div key={term} className="flex gap-2">
                  <dt>{term}:</dt>
                  <dd>
                    <bdi>{value}</bdi>
                  </dd>
                </div>
              ))}
            </dl>
          </div>
          <Card className="flex flex-col gap-2">
            <Heading level={2} className="text-lg">
              {t('rfi.question')}
            </Heading>
            <p dir="auto" lang={rfi.lang} className="whitespace-pre-wrap">
              {rfi.question}
            </p>
            {rfi.blockedDescription !== null && rfi.blockedFrom !== null && (
              <p className="text-sm text-text-muted">
                {t('rfi.blocked', { what: rfi.blockedDescription, date: date(rfi.blockedFrom) })}
              </p>
            )}
          </Card>
          {asked.length > 0 && (
            <Entries
              projectId={projectId}
              title={t('rfi.conversation')}
              entries={asked}
              companyOf={companyOf}
              date={date}
            />
          )}
          {answers.length > 0 && (
            <Entries
              projectId={projectId}
              title={t('rfi.answer')}
              entries={answers}
              companyOf={companyOf}
              date={date}
            />
          )}
          {effect !== null && (
            <Card className="flex flex-col gap-1">
              <Heading level={2} className="text-lg">
                {t('rfi.effect')}
              </Heading>
              <p>{effect}</p>
            </Card>
          )}
          {rfi.voidReason !== null && (
            <Card className="flex flex-col gap-1">
              <Heading level={2} className="text-lg">
                {t('rfi.voidReason')}
              </Heading>
              <p dir="auto">{rfi.voidReason}</p>
            </Card>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-4 print:hidden">
          <RfiFiles projectId={projectId} rfi={rfi} />
          <AnswerFiles projectId={projectId} rfi={rfi} />
          <Card>
            <Heading level={2} className="mb-3 text-lg">
              {t('rfi.details')}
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

function Entries({
  title,
  entries,
  companyOf,
  date,
  projectId,
}: {
  readonly projectId: string;
  readonly title: string;
  readonly entries: RfiDetail['entries'];
  readonly companyOf: (organisationId: string) => string;
  readonly date: (iso: string) => string;
}) {
  const { t } = useTranslation('document-control');
  return (
    <Card className="flex flex-col gap-3">
      <Heading level={2} className="text-lg">
        {title}
      </Heading>
      <ul className="flex flex-col divide-y divide-divider">
        {entries.map((entry) => (
          <li key={entry.id} className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0">
            <p className="text-sm text-text-muted">
              {/* Each part has its own direction, and the line keeps the reader's order. */}
              {t(`rfi.entry.${entry.kind}`)} · <bdi>{companyOf(entry.organisationId)}</bdi> ·{' '}
              <bdi>{date(entry.createdAt)}</bdi>
            </p>
            <p dir="auto" lang={entry.lang} className="whitespace-pre-wrap">
              {entry.body}
            </p>
            {entry.filesRecordId !== null && (
              <EntryFiles projectId={projectId} recordId={entry.filesRecordId} />
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
