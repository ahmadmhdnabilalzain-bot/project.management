import type { RequirementDrafts, RequirementSystem } from '@pm/contracts';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  Heading,
  PageHeader,
  SECTION_HEADING_LEVEL,
  type DataTableColumn,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { ImportDialog } from './import-dialog';
import { NewSystemDialog } from './new-system-dialog';
import { DRAFT_PATH, SYSTEM_PATH } from './paths';
import { REQUIREMENT_PERMISSIONS } from './permissions';
import { useDrafts, useSystems } from './queries';
import { usePick } from './requirement-text';

type Draft = RequirementDrafts['data'][number];

const linkStyle =
  'inline-flex min-h-11 items-center font-medium whitespace-nowrap text-accent-text underline-offset-4 hover:underline';

/** The systems of the project: what the company is still writing, and what has been issued. */
export function RegisterPage() {
  const { t } = useTranslation('document-control');
  useDocumentTitle(t('requirements.title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const can = useCan();
  const mayManage = can(REQUIREMENT_PERMISSIONS.manage);
  const navigate = useNavigate();
  const format = useFormatters();
  const pick = usePick();
  const drafts = useDrafts(user, projectId, mayManage);
  const systems = useSystems(user, projectId);
  const [open, setOpen] = useState<'new' | 'import' | null>(null);
  const name = (row: { nameEn: string; nameAr: string }) => (
    <bdi>{pick({ en: row.nameEn, ar: row.nameAr })}</bdi>
  );

  const draftColumns: readonly DataTableColumn<Draft>[] = [
    {
      key: 'code',
      header: t('requirements.column.code'),
      cell: (row) => (
        <Link
          to={DRAFT_PATH}
          params={{ projectId, systemCode: row.systemCode }}
          className={linkStyle}
        >
          <bdi>{row.systemCode}</bdi>
        </Link>
      ),
    },
    { key: 'name', header: t('requirements.column.name'), cell: name },
    {
      key: 'clauses',
      header: t('requirements.column.clauses'),
      cell: (row) => format.number(row.clauses),
      align: 'end',
    },
    {
      key: 'makers',
      header: t('requirements.column.makers'),
      cell: (row) => format.number(row.makers),
      align: 'end',
    },
  ];
  const systemColumns: readonly DataTableColumn<RequirementSystem>[] = [
    {
      key: 'code',
      header: t('requirements.column.code'),
      cell: (row) => (
        <Link to={SYSTEM_PATH} params={{ projectId, systemId: row.id }} className={linkStyle}>
          <bdi>{row.systemCode}</bdi>
        </Link>
      ),
    },
    { key: 'name', header: t('requirements.column.name'), cell: name },
    {
      key: 'revision',
      header: t('requirements.column.revision'),
      cell: (row) => format.number(row.latestRevisionNo),
      align: 'end',
    },
    {
      key: 'issued',
      header: t('requirements.column.issued'),
      cell: (row) => format.date(new Date(row.issuedAt)),
    },
  ];

  return (
    <>
      <PageHeader
        title={t('requirements.title')}
        actions={
          mayManage && (
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  setOpen('import');
                }}
              >
                {t('requirements.import.open')}
              </Button>
              <Button
                onClick={() => {
                  setOpen('new');
                }}
              >
                {t('requirements.new')}
              </Button>
            </>
          )
        }
      />
      {mayManage && (drafts.error !== null || (drafts.data?.data.length ?? 0) > 0) && (
        <section className="mb-6 flex flex-col gap-2">
          <Heading level={SECTION_HEADING_LEVEL}>{t('requirements.drafts')}</Heading>
          {drafts.error ? (
            <ErrorState error={drafts.error} onRetry={() => void drafts.refetch()} />
          ) : (
            <DataTable
              caption={t('requirements.drafts')}
              isCaptionHidden
              columns={draftColumns}
              rows={drafts.data?.data ?? []}
              getRowId={(row) => row.systemCode}
            />
          )}
        </section>
      )}
      <section className="flex flex-col gap-2">
        <Heading level={SECTION_HEADING_LEVEL}>{t('requirements.issued')}</Heading>
        {systems.error ? (
          <ErrorState error={systems.error} onRetry={() => void systems.refetch()} />
        ) : (
          <DataTable
            caption={t('requirements.issued')}
            isCaptionHidden
            columns={systemColumns}
            rows={systems.data?.data ?? []}
            getRowId={(row) => row.id}
            isLoading={systems.isPending}
            emptyState={<EmptyState title={t('requirements.noneIssued')} />}
          />
        )}
      </section>
      {open === 'new' && (
        <NewSystemDialog
          projectId={projectId}
          taken={[...(drafts.data?.data ?? []), ...(systems.data?.data ?? [])].map(
            (row) => row.systemCode,
          )}
          onClose={() => {
            setOpen(null);
          }}
          onCreated={(systemCode) => {
            void navigate({ to: DRAFT_PATH, params: { projectId, systemCode } });
          }}
        />
      )}
      {open === 'import' && (
        <ImportDialog
          projectId={projectId}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
    </>
  );
}
