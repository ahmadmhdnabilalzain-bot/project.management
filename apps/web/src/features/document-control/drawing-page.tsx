import type { DrawingDetail, DrawingRevision } from '@pm/contracts';
import { Link, useParams, useSearch } from '@tanstack/react-router';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import {
  Badge,
  Button,
  buttonStyles,
  Card,
  ErrorState,
  Heading,
  PageHeader,
  Skeleton,
  type BadgeTone,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { NotFoundPage } from '../../routes/not-found-page';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useDrawing, useDrawingFile } from './drawing-queries';
import { useDrawingText } from './drawing-text';

const DRAWING_PATH = '/projects/$projectId/document-control/drawings/$drawingId';
const DOWNLOAD_PERMISSION = 'drawing:download';

/** One drawing: whether what you see is current, and its revisions. */
export function DrawingPage() {
  const projectId = useProjectId() ?? '';
  const { drawingId = '' }: { drawingId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const { data, error, refetch } = useDrawing(user, projectId, drawingId);
  const { t } = useTranslation('document-control');

  if (data) return <Drawing projectId={projectId} drawing={data} />;
  // Hidden and missing look the same: the server does not say which.
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <NotFoundPage />;
  }
  if (error) {
    return (
      <ErrorState title={t('drawing.errorTitle')} error={error} onRetry={() => void refetch()} />
    );
  }
  return <Skeleton />;
}

/** The one the address asks for, else the published one, else the newest. */
function shownRevision(drawing: DrawingDetail, asked: unknown): DrawingRevision | undefined {
  const byId = (id: unknown) => drawing.revisions.find((revision) => revision.id === id);
  return byId(asked) ?? byId(drawing.currentRevision?.id) ?? drawing.revisions[0];
}

const CURRENCY_TONE: Record<DrawingRevision['container'], BadgeTone> = {
  published: 'success',
  shared: 'info',
  wip: 'neutral',
  archived: 'danger',
};

function Drawing({
  projectId,
  drawing,
}: {
  readonly projectId: string;
  readonly drawing: DrawingDetail;
}) {
  const { t } = useTranslation('document-control');
  const text = useDrawingText();
  const search: { rev?: unknown } = useSearch({ strict: false });
  const revision = shownRevision(drawing, search.rev);
  // The register is open to the whole project; a revision is open only to those it was granted to.
  const current = drawing.currentRevision;
  const isListed = (id: unknown) => drawing.revisions.some((entry) => entry.id === id);
  const canOpenCurrent = current !== null && isListed(current.id);
  const askedIsClosed = search.rev !== undefined && !isListed(search.rev);
  const title = text.title(drawing);
  useDocumentTitle(title);

  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: t('register.title'), to: `/projects/${projectId}/document-control` },
          { label: drawing.ref },
        ]}
        {...(revision === undefined
          ? {}
          : {
              actions: (
                <Download projectId={projectId} drawingId={drawing.id} revision={revision} />
              ),
            })}
      />
      <p className="mb-4 flex flex-wrap items-center gap-2">
        <Badge>
          <bdi>{drawing.ref}</bdi>
        </Badge>
        {revision ? (
          <Badge tone={CURRENCY_TONE[revision.container]}>
            {t(`currency.${revision.container}`, { code: revision.code })}
          </Badge>
        ) : (
          <Badge>
            {current ? t('drawing.currentIs', { code: current.code }) : t('register.notPublished')}
          </Badge>
        )}
      </p>
      {askedIsClosed && <Note>{t('drawing.askedNotOpen')}</Note>}
      {current && !canOpenCurrent && (
        <Note>{t('drawing.currentNotOpen', { code: current.code })}</Note>
      )}
      {revision?.container === 'archived' && (
        <NotCurrentWarning
          projectId={projectId}
          drawing={drawing}
          revision={revision}
          canOpenCurrent={canOpenCurrent}
        />
      )}
      <div className="grid gap-4 lg:grid-cols-[2fr_1fr] lg:items-start">
        <Revisions projectId={projectId} drawing={drawing} shownId={revision?.id} />
        <Details drawing={drawing} />
      </div>
    </>
  );
}

/** A refusal is how the project works, not a failure: it is stated, not alarmed. */
function Note({ children }: { readonly children: string }) {
  return (
    <p role="status" className="mb-4 rounded-card border border-info-line bg-info-tint p-4">
      {children}
    </p>
  );
}

function NotCurrentWarning({
  projectId,
  drawing,
  revision,
  canOpenCurrent,
}: {
  readonly projectId: string;
  readonly drawing: DrawingDetail;
  readonly revision: DrawingRevision;
  readonly canOpenCurrent: boolean;
}) {
  const { t } = useTranslation('document-control');
  const current = drawing.currentRevision;
  return (
    <div
      role="alert"
      className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-card border border-critical-line bg-critical-tint p-4 font-medium text-critical"
    >
      <p>
        {current && revision.archiveReason === 'superseded'
          ? t('drawing.superseded', { code: current.code })
          : t('drawing.notCurrent')}
      </p>
      {current && canOpenCurrent && (
        <Link
          to={DRAWING_PATH}
          params={{ projectId, drawingId: drawing.id }}
          className={buttonStyles('secondary', 'sm')}
        >
          {t('drawing.openCurrent', { code: current.code })}
        </Link>
      )}
    </div>
  );
}

function Download({
  projectId,
  drawingId,
  revision,
}: {
  readonly projectId: string;
  readonly drawingId: string;
  readonly revision: DrawingRevision;
}) {
  const { t } = useTranslation('document-control');
  const can = useCan();
  const file = useDrawingFile(projectId, drawingId);
  if (!can(DOWNLOAD_PERMISSION)) return null;
  const isRefused =
    file.error instanceof ApiError && (file.error.status === 403 || file.error.status === 404);

  const download = () => {
    file.mutate(revision.id, {
      onSuccess: ({ url }) => {
        window.location.assign(url);
      },
    });
  };

  return (
    <>
      <Button variant="secondary" isLoading={file.isPending} onClick={download}>
        {revision.container === 'archived'
          ? t('drawing.downloadMarked')
          : t('drawing.download', { code: revision.code })}
      </Button>
      {isRefused && <Note>{t('drawing.downloadRefused')}</Note>}
      {file.error && !isRefused && (
        <ErrorState title={t('drawing.downloadFailed')} error={file.error} />
      )}
    </>
  );
}

function Revisions({
  projectId,
  drawing,
  shownId,
}: {
  readonly projectId: string;
  readonly drawing: DrawingDetail;
  readonly shownId: string | undefined;
}) {
  const { t } = useTranslation('document-control');
  const format = useFormatters();
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <Heading level={2} id={headingId} className="mb-3 text-lg">
        {t('drawing.revisions')}
      </Heading>
      {drawing.revisions.length === 0 ? (
        <p className="text-text-muted">{t('drawing.noRevisions')}</p>
      ) : (
        <ol className="rounded-card border border-card-line bg-surface">
          {drawing.revisions.map((revision) => {
            const date = revision.publishedAt ?? revision.issuedAt;
            return (
              <li key={revision.id} className="border-b border-divider last:border-b-0">
                <Link
                  to={DRAWING_PATH}
                  params={{ projectId, drawingId: drawing.id }}
                  search={{ rev: revision.id }}
                  aria-current={revision.id === shownId ? 'true' : undefined}
                  className="flex flex-col gap-1 p-3 hover:bg-surface-2 aria-[current=true]:bg-surface-2"
                >
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">
                      <bdi>{revision.code}</bdi>
                    </span>
                    <Badge tone={CURRENCY_TONE[revision.container]}>
                      {t(`container.${revision.container}`)}
                    </Badge>
                  </span>
                  <span>
                    <bdi>{revision.reasonForIssue}</bdi>
                  </span>
                  {(revision.statusCode !== null || date !== null) && (
                    <span className="flex flex-wrap gap-x-2 text-sm text-text-muted">
                      {revision.statusCode !== null && <bdi>{revision.statusCode}</bdi>}
                      {date !== null && <span>{format.date(new Date(date))}</span>}
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function Details({ drawing }: { readonly drawing: DrawingDetail }) {
  const { t } = useTranslation('document-control');
  const text = useDrawingText();
  const format = useFormatters();
  const headingId = useId();
  const rows: readonly (readonly [string, string])[] = [
    [t('column.discipline'), drawing.disciplineCode],
    [t('column.type'), text.type(drawing.drawingType)],
    [t('column.originator'), drawing.originatorName],
    ...(drawing.phase === null ? [] : [[t('drawing.phase'), drawing.phase] as const]),
    [t('column.updated'), format.date(new Date(drawing.updatedAt))],
  ];
  return (
    <section aria-labelledby={headingId}>
      <Heading level={2} id={headingId} className="mb-3 text-lg">
        {t('drawing.details')}
      </Heading>
      <Card>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-text-muted">{label}</dt>
              <dd>
                <bdi>{value}</bdi>
              </dd>
            </div>
          ))}
        </dl>
      </Card>
    </section>
  );
}
