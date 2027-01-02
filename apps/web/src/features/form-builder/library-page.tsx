import type { FormDefinitionListItem } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, DataTable, EmptyState, ErrorState, PageHeader } from '../../components/ui';
import { useCompanyCan } from '../../shell/company-permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useSignedInUser } from '../auth/session-context';
import { useWords } from '../forms/words';
import { NewDialog } from './new-dialog';
import { TEMPLATE_PATH } from './paths';
import { TEMPLATE_PERMISSIONS } from './permissions';
import { useTemplates } from './queries';
import { kindOf } from './words';

/** The templates of the caller's own company, with where each one stands. */
export function LibraryPage() {
  const { t } = useTranslation('formBuilder');
  useDocumentTitle(t('title'));
  const templates = useTemplates(useSignedInUser());
  const may = useCompanyCan();
  const columns = useColumns();
  const [isAdding, setAdding] = useState(false);
  const rows = templates.data?.pages.flatMap((page) => page.data) ?? [];
  const add = may(TEMPLATE_PERMISSIONS.create) && (
    <Button
      onClick={() => {
        setAdding(true);
      }}
    >
      {t('library.new')}
    </Button>
  );

  return (
    <>
      <PageHeader title={t('title')} description={t('library.intro')} actions={add} />
      {templates.error && (
        <ErrorState
          title={t('library.failed')}
          error={templates.error}
          onRetry={() => void templates.refetch()}
          className="mb-4"
        />
      )}
      {(!templates.error || rows.length > 0) && (
        <DataTable
          caption={t('title')}
          columns={columns}
          rows={rows}
          getRowId={(row) => row.id}
          isLoading={templates.isPending}
          emptyState={
            <EmptyState
              headingLevel={2}
              title={t('library.empty')}
              description={t('library.emptyBody')}
            />
          }
          footer={
            templates.hasNextPage && (
              <Button
                variant="secondary"
                size="sm"
                isLoading={templates.isFetchingNextPage}
                onClick={() => void templates.fetchNextPage()}
              >
                {t('library.more')}
              </Button>
            )
          }
        />
      )}
      {isAdding && (
        <NewDialog
          onClose={() => {
            setAdding(false);
          }}
        />
      )}
    </>
  );
}

function useColumns() {
  const { t } = useTranslation('formBuilder');
  const words = useWords();
  return [
    {
      key: 'title',
      header: t('library.name'),
      cell: (row: FormDefinitionListItem) => (
        <Link
          to={TEMPLATE_PATH}
          params={{ definitionId: row.id }}
          className="inline-flex min-h-6 items-center font-medium text-accent-text hover:underline max-md:min-h-11 max-md:underline"
        >
          <bdi>{words(row.title) || t('library.untitled')}</bdi>
        </Link>
      ),
    },
    {
      key: 'kind',
      header: t('library.kind'),
      cell: (row: FormDefinitionListItem) => {
        const kind = kindOf(row.kind);
        return kind === null ? <bdi>{row.kind}</bdi> : t(`kind.${kind}`);
      },
    },
    {
      key: 'status',
      header: t('library.status'),
      cell: (row: FormDefinitionListItem) => {
        const latest = row.latestVersion;
        if (latest === null) return <Badge tone="neutral">{t('library.draft')}</Badge>;
        return (
          <Badge tone={latest.status === 'published' ? 'success' : 'neutral'}>
            {t(`version.${latest.status}`, { number: latest.number })}
          </Badge>
        );
      },
    },
    {
      key: 'origin',
      header: t('library.origin'),
      cell: (row: FormDefinitionListItem) => t(`origin.${row.origin}`),
    },
  ];
}
