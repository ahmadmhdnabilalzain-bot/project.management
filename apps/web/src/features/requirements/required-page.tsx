import { bookQuerySchema, type RequiredSubmittal } from '@pm/contracts';
import { useSearch } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  type DataTableColumn,
} from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from '../submittals/command-error';
import { BookLines } from './book-lines';
import { REQUIREMENT_PERMISSIONS } from './permissions';
import { useRequiredSubmittals, useWithdrawLine } from './queries';

/** What the specification asks to be submitted, and, from a record's book, what it proposes. */
export function RequiredPage() {
  const { t, i18n } = useTranslation('document-control');
  useDocumentTitle(t('required.title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const can = useCan();
  const mayManage = can(REQUIREMENT_PERMISSIONS.manage);
  // An address that names no record of a book shows the list alone.
  const book = bookQuerySchema.safeParse(useSearch({ strict: false }));
  const list = useRequiredSubmittals(user, projectId);
  const withdraw = useWithdrawLine(user, projectId);
  const rows = (list.data?.data ?? []).filter((row) => row.state === 'accepted');
  const titleOf = (row: RequiredSubmittal) =>
    i18n.language.startsWith('ar') ? (row.titleAr ?? row.titleEn) : row.titleEn;

  const columns: readonly DataTableColumn<RequiredSubmittal>[] = [
    {
      key: 'section',
      header: t('required.section'),
      cell: (row) => (
        <bdi className="whitespace-nowrap">
          {row.sectionNo} · {row.clause}
        </bdi>
      ),
    },
    { key: 'title', header: t('required.what'), cell: (row) => <bdi>{titleOf(row)}</bdi> },
    { key: 'kind', header: t('required.kind'), cell: (row) => t(`submittals.kind.${row.kind}`) },
    {
      key: 'discipline',
      header: t('rfi.field.discipline'),
      cell: (row) => <bdi>{row.disciplineCode}</bdi>,
    },
    ...(mayManage
      ? [
          {
            key: 'actions',
            header: t('required.actions'),
            cell: (row: RequiredSubmittal) => (
              <Button
                variant="ghost"
                size="sm"
                aria-label={t('required.withdrawLine', { title: titleOf(row) })}
                isLoading={withdraw.isPending && withdraw.variables === row.id}
                onClick={() => {
                  withdraw.mutate(row.id);
                }}
              >
                {t('required.withdraw')}
              </Button>
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <PageHeader title={t('required.title')} />
      {mayManage && book.success && <BookLines projectId={projectId} book={book.data} />}
      {withdraw.error && <CommandError error={withdraw.error} />}
      {list.error ? (
        <ErrorState
          title={t('required.errorTitle')}
          error={list.error}
          onRetry={() => void list.refetch()}
        />
      ) : (
        <DataTable
          caption={t('required.title')}
          isCaptionHidden
          columns={columns}
          rows={rows}
          getRowId={(row) => row.id}
          isLoading={list.isPending}
          emptyState={
            <EmptyState
              headingLevel={2}
              title={t('required.emptyTitle')}
              description={t(mayManage ? 'required.emptyBodyWriter' : 'required.emptyBody')}
            />
          }
        />
      )}
    </>
  );
}
