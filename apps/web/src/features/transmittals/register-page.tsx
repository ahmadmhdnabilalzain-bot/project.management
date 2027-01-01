import type { Transmittal } from '@pm/contracts';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  buttonStyles,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  type DataTableColumn,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useCompanyName } from './company-name';
import { LISTS_PATH, RECORD_PATH } from './paths';
import { TRANSMITTAL_PERMISSIONS } from './permissions';
import { useTransmittalRegister } from './queries';
import { SendDialog } from './send-dialog';

/** What the caller's company sent and received, newest first. */
export function RegisterPage() {
  const { t } = useTranslation('document-control');
  useDocumentTitle(t('transmittals.title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const navigate = useNavigate();
  const can = useCan();
  const format = useFormatters();
  const nameOf = useCompanyName();
  const [isSending, setSending] = useState(false);
  const register = useTransmittalRegister(user, projectId);
  const rows = register.data?.pages.flatMap((page) => page.data) ?? [];

  const columns: readonly DataTableColumn<Transmittal>[] = [
    {
      key: 'ref',
      header: t('transmittals.column.ref'),
      cell: (row) => (
        <Link
          to={RECORD_PATH}
          params={{ projectId, transmittalId: row.id }}
          className="inline-flex min-h-11 items-center font-medium whitespace-nowrap text-accent-text underline-offset-4 hover:underline"
        >
          <bdi>{row.ref ?? t('transmittals.noRef')}</bdi>
        </Link>
      ),
    },
    {
      key: 'purpose',
      header: t('transmittals.purposeLabel'),
      cell: (row) => t(`transmittals.purpose.${row.purpose}`),
    },
    {
      key: 'from',
      header: t('transmittals.column.from'),
      cell: (row) => <bdi>{nameOf(row.from)}</bdi>,
    },
    {
      key: 'to',
      header: t('transmittals.column.to'),
      cell: (row) => (
        <bdi>
          {row.recipients
            .filter((recipient) => recipient.kind === 'to')
            .map(nameOf)
            .join(' · ')}
        </bdi>
      ),
    },
    {
      key: 'issued',
      header: t('transmittals.column.issued'),
      cell: (row) => (row.issuedAt === null ? '–' : format.date(new Date(row.issuedAt))),
    },
    {
      key: 'receipt',
      header: t('transmittals.column.receipt'),
      cell: (row) =>
        t(
          row.recipients.every((recipient) => recipient.acknowledgedAt !== null)
            ? 'transmittals.acknowledged'
            : 'transmittals.waiting',
        ),
    },
  ];

  return (
    <>
      <PageHeader
        title={t('transmittals.title')}
        actions={
          <>
            {can(TRANSMITTAL_PERMISSIONS.create) && (
              <Link to={LISTS_PATH} params={{ projectId }} className={buttonStyles('secondary')}>
                {t('transmittals.lists')}
              </Link>
            )}
            {can(TRANSMITTAL_PERMISSIONS.send) && (
              <Button
                onClick={() => {
                  setSending(true);
                }}
              >
                {t('transmittals.send')}
              </Button>
            )}
          </>
        }
      />
      {register.error && (
        <ErrorState
          title={t('transmittals.errorTitle')}
          error={register.error}
          onRetry={() => void register.refetch()}
          className="mb-4"
        />
      )}
      {(!register.error || rows.length > 0) && (
        <DataTable
          caption={t('transmittals.title')}
          isCaptionHidden
          columns={columns}
          rows={rows}
          getRowId={(row) => row.id}
          isLoading={register.isPending}
          emptyState={
            <EmptyState
              headingLevel={2}
              title={t('transmittals.emptyTitle')}
              description={t('transmittals.emptyBody')}
            />
          }
          footer={
            register.hasNextPage && (
              <Button
                variant="secondary"
                size="sm"
                isLoading={register.isFetchingNextPage}
                onClick={() => void register.fetchNextPage()}
              >
                {t('transmittals.loadMore')}
              </Button>
            )
          }
        />
      )}
      {isSending && (
        <SendDialog
          projectId={projectId}
          onClose={() => {
            setSending(false);
          }}
          onSent={(sent) => {
            void navigate({ to: RECORD_PATH, params: { projectId, transmittalId: sent.id } });
          }}
        />
      )}
    </>
  );
}
