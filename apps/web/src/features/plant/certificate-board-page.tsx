import type { PlantBoardEntry, PlantCertificateState } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Badge, EmptyState, ErrorState, Heading, PageHeader, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { ASSET_PATH, REGISTER_PATH } from './paths';
import { useCertificateBoard } from './queries';
import { CERTIFICATE_TONES } from './text';

/** What needs attention first: a machine that may not be worked stops a day. */
const GROUPS = ['expired', 'pending_verification', 'expiring', 'verified'] as const;

/** The certificates of the machines on a project, by what has to be done about them. */
export function CertificateBoardPage() {
  const { t } = useTranslation('plant');
  useDocumentTitle(t('board.title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const board = useCertificateBoard(user, projectId);
  const { error } = board;
  if (error instanceof ApiError && (error.status === 403 || error.status === 404)) {
    return <NotFoundPage />;
  }
  const items = board.data?.items ?? [];

  return (
    <>
      <PageHeader title={t('board.title')} description={t('board.description')} />
      <p className="mb-4">
        <Link
          to={REGISTER_PATH}
          params={{ projectId }}
          className="inline-flex min-h-6 items-center text-accent-text underline-offset-4 hover:underline max-md:min-h-11 max-md:underline"
        >
          {t('detail.back')}
        </Link>
      </p>
      {error ? (
        <ErrorState
          title={t('board.errorTitle')}
          error={error}
          onRetry={() => void board.refetch()}
          className="mb-4"
        />
      ) : null}
      {board.isPending && <Skeleton />}
      {board.data && items.length === 0 && (
        <EmptyState
          headingLevel={2}
          title={t('board.emptyTitle')}
          description={t('board.emptyBody')}
        />
      )}
      {board.data?.truncated === true && (
        <p className="mb-3 text-sm text-text-muted">{t('board.truncated')}</p>
      )}
      <div className="flex flex-col gap-6">
        {GROUPS.map((state) => (
          <Group
            key={state}
            state={state}
            projectId={projectId}
            entries={items.filter((one) => one.certificate.state === state)}
          />
        ))}
      </div>
    </>
  );
}

function Group({
  state,
  projectId,
  entries,
}: {
  readonly state: PlantCertificateState;
  readonly projectId: string;
  readonly entries: readonly PlantBoardEntry[];
}) {
  const { t } = useTranslation('plant');
  const titleId = useId();
  if (entries.length === 0) return null;
  return (
    <section aria-labelledby={titleId}>
      <div className="mb-2 flex items-center gap-2">
        <Heading level={2} id={titleId} className="text-lg">
          {t(`certificateState.${state}`)}
        </Heading>
        <Badge tone={CERTIFICATE_TONES[state]}>{entries.length}</Badge>
      </div>
      <ul className="overflow-hidden rounded-card border border-card-line bg-surface">
        {entries.map((entry) => (
          <Row key={entry.certificate.id} projectId={projectId} entry={entry} />
        ))}
      </ul>
    </section>
  );
}

function Row({
  projectId,
  entry,
}: {
  readonly projectId: string;
  readonly entry: PlantBoardEntry;
}) {
  const { t } = useTranslation('plant');
  const format = useFormatters();
  const { certificate, daysLeft } = entry;
  return (
    <li className="grid gap-1 border-b border-divider p-3 last:border-b-0 md:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_minmax(0,1fr)] md:items-center md:gap-4">
      <div className="min-w-0">
        <Link
          to={ASSET_PATH}
          params={{ projectId, assetId: entry.assetId }}
          className="inline-flex min-h-6 items-center font-medium text-accent-text hover:underline max-md:min-h-11 max-md:underline"
        >
          <bdi>{entry.assetRef}</bdi>
        </Link>
        <p className="text-sm text-text-muted">
          <bdi>{entry.makeModel}</bdi> · {t(`category.${entry.category}`)}
        </p>
      </div>
      <div className="min-w-0">
        <p>{t(`certificateType.${certificate.certificateType}`)}</p>
        <p className="text-sm wrap-anywhere text-text-muted">
          <bdi>{certificate.certificateNo}</bdi> · <bdi>{certificate.issuingBody}</bdi>
        </p>
      </div>
      <div className="md:text-end">
        <p className={daysLeft < 0 ? 'font-medium text-critical' : 'font-medium'}>
          {daysLeft < 0
            ? t('board.ranOut', { count: -daysLeft })
            : daysLeft === 0
              ? t('board.lastDay')
              : t('board.left', { count: daysLeft })}
        </p>
        <p className="text-sm text-text-muted">
          {t('register.validTo', { date: format.date(new Date(certificate.validTo)) })}
        </p>
      </div>
    </li>
  );
}
