import type { TransmittalDetail } from '@pm/contracts';
import { Link, useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import {
  Button,
  Card,
  DataTable,
  ErrorState,
  Heading,
  PageHeader,
  Skeleton,
  type DataTableColumn,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from '../submittals/command-error';
import { useCompanyName } from './company-name';
import { RECORD_PATH, REGISTER_PATH } from './paths';
import { useAcknowledge, useSaveAttachment, useTransmittal } from './queries';

/** One transmittal: what was passed, to whom, and who has seen it. */
export function TransmittalPage() {
  const projectId = useProjectId() ?? '';
  const { transmittalId = '' }: { transmittalId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const { data, error, refetch } = useTransmittal(user, projectId, transmittalId);
  const { t } = useTranslation('document-control');

  if (data) return <Record projectId={projectId} record={data} />;
  // Hidden and missing look the same: the server does not say which.
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <NotFoundPage />;
  }
  if (error) {
    return (
      <ErrorState
        title={t('transmittals.errorTitle')}
        error={error}
        onRetry={() => void refetch()}
      />
    );
  }
  return <Skeleton />;
}

type Recipient = TransmittalDetail['recipients'][number];

function Record({
  projectId,
  record,
}: {
  readonly projectId: string;
  readonly record: TransmittalDetail;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const format = useFormatters();
  const nameOf = useCompanyName();
  const acknowledge = useAcknowledge(user, projectId);
  const save = useSaveAttachment(projectId);
  const ref = record.ref ?? t('transmittals.noRef');
  useDocumentTitle(ref);
  const moment = (iso: string | null) => (iso === null ? '–' : format.dateTime(new Date(iso)));

  const columns: readonly DataTableColumn<Recipient>[] = [
    {
      key: 'company',
      header: t('transmittals.column.company'),
      cell: (row) => <bdi>{nameOf(row)}</bdi>,
    },
    {
      key: 'kind',
      header: t('transmittals.column.as'),
      cell: (row) => t(`transmittals.kind.${row.kind}`),
    },
    {
      key: 'opened',
      header: t('transmittals.column.opened'),
      cell: (row) => moment(row.firstViewedAt),
    },
    {
      key: 'acknowledged',
      header: t('transmittals.column.acknowledged'),
      cell: (row) => moment(row.acknowledgedAt),
    },
  ];

  return (
    <>
      <PageHeader
        title={ref}
        breadcrumbs={[
          { label: t('transmittals.title'), to: REGISTER_PATH.replace('$projectId', projectId) },
          { label: ref },
        ]}
        actions={
          <>
            {record.sheetAttachmentId !== null && (
              <Button
                variant="secondary"
                onClick={() => {
                  save.mutate(record.sheetAttachmentId ?? '');
                }}
              >
                {t('transmittals.sheet')}
              </Button>
            )}
            {record.canAcknowledge && (
              <Button
                isLoading={acknowledge.isPending}
                onClick={() => {
                  acknowledge.mutate(record.id);
                }}
              >
                {t('transmittals.acknowledge')}
              </Button>
            )}
          </>
        }
      />
      {acknowledge.error && <CommandError error={acknowledge.error} />}
      {save.error && <CommandError error={save.error} />}
      <p className="mb-4 flex flex-wrap gap-x-4 gap-y-1">
        <span className="font-medium">{t(`transmittals.purpose.${record.purpose}`)}</span>
        <span>{t('transmittals.fromCompany', { company: nameOf(record.from) })}</span>
        {record.issuedAt !== null && <span>{moment(record.issuedAt)}</span>}
        {record.responseRequiredBy !== null && (
          <span>
            {t('transmittals.answerBy', {
              date: format.date(new Date(record.responseRequiredBy)),
            })}
          </span>
        )}
        {record.correctsTransmittalId !== null && (
          <Link
            to={RECORD_PATH}
            params={{ projectId, transmittalId: record.correctsTransmittalId }}
            className="text-accent-text underline underline-offset-4"
          >
            {t('transmittals.corrects')}
          </Link>
        )}
      </p>
      <div className="flex flex-col gap-4">
        <Card className="flex flex-col gap-2">
          <Heading level={2} className="text-lg">
            {t('transmittals.files')}
          </Heading>
          <ul className="flex flex-col divide-y divide-border">
            {record.items.map((item) => (
              <li
                key={item.attachmentId}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <span className="min-w-0 break-all">
                  <bdi>{item.fileName ?? t('submittals.files.unavailable')}</bdi>
                  {item.revisionRef !== null && (
                    <span className="ms-2 text-sm text-text-muted">
                      {t('transmittals.revision', { revision: item.revisionRef })}
                    </span>
                  )}
                </span>
                {item.fileName !== null && (
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-label={t('transmittals.saveFile', { name: item.fileName })}
                    onClick={() => {
                      save.mutate(item.attachmentId);
                    }}
                  >
                    {t('submittals.files.save')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          <p className="text-sm text-text-muted">{t('transmittals.asUploaded')}</p>
        </Card>
        <section aria-label={t('transmittals.receipts')} className="flex flex-col gap-2">
          <Heading level={2} className="text-lg">
            {t('transmittals.receipts')}
          </Heading>
          <DataTable
            caption={t('transmittals.receipts')}
            isCaptionHidden
            columns={columns}
            rows={record.recipients}
            getRowId={(row) => row.organisationId}
          />
        </section>
      </div>
    </>
  );
}
