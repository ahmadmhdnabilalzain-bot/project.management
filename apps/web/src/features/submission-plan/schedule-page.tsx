import type { SubmissionPlanItem, SubmissionProgress } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  type BadgeTone,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  type DataTableColumn,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { ImportDialog } from './import-dialog';
import { ItemDialog } from './item-dialog';
import { useSubmissionPlan } from './queries';
import { WithdrawDialog } from './withdraw-dialog';

const TONES: Readonly<Record<SubmissionProgress, BadgeTone>> = {
  submitted: 'success',
  due_soon: 'warning',
  late: 'danger',
};

type Open =
  | { readonly dialog: 'add' | 'import' }
  | { readonly dialog: 'change' | 'withdraw'; readonly item: SubmissionPlanItem };

/** The other rows that the submittal of a row also carries out. */
function coveredTogether(rows: readonly SubmissionPlanItem[]) {
  const planned = rows.filter((row) => row.status === 'planned');
  return (row: SubmissionPlanItem) =>
    row.submittalId === null || row.status === 'withdrawn'
      ? []
      : planned.filter((other) => other.id !== row.id && other.submittalId === row.submittalId);
}

/** What will be submitted and by when: a contractor sees its own rows, the others all. */
export function SchedulePage() {
  const { t, i18n } = useTranslation('document-control');
  useDocumentTitle(t('submissionPlan.title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const format = useFormatters();
  const plan = useSubmissionPlan(user, projectId);
  const [open, setOpen] = useState<Open>();
  const rows = plan.data?.data ?? [];
  const mayAdd = plan.data?.mayAdd ?? false;
  const close = () => {
    setOpen(undefined);
  };
  const date = (value: string | null) => (value === null ? '–' : format.date(new Date(value)));
  const titleOf = (row: SubmissionPlanItem) => (i18n.language === 'ar' ? row.titleAr : row.titleEn);
  const coveredBy = coveredTogether(rows);

  const columns: readonly DataTableColumn<SubmissionPlanItem>[] = [
    {
      key: 'title',
      header: t('submissionPlan.column.title'),
      cell: (row) => (
        <span className="flex flex-col">
          <bdi className="font-medium">{titleOf(row)}</bdi>
          <span className="text-sm text-text-muted">
            {t(`submittals.kind.${row.kind}`)}
            {row.systemCode !== null && (
              <>
                {' · '}
                <bdi>{row.systemCode}</bdi>
              </>
            )}
          </span>
          {coveredBy(row).length > 0 && (
            <span className="text-sm text-text-muted">
              {t('submissionPlan.alsoCovers', {
                titles: new Intl.ListFormat(i18n.language).format(coveredBy(row).map(titleOf)),
              })}
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'company',
      header: t('submissionPlan.column.company'),
      cell: (row) => (
        <span className="flex flex-col">
          <bdi>{row.responsibleName}</bdi>
          {row.subcontractorName !== null && (
            <bdi className="text-sm text-text-muted">{row.subcontractorName}</bdi>
          )}
        </span>
      ),
    },
    {
      key: 'planned',
      header: t('submissionPlan.column.planned'),
      cell: (row) => date(row.plannedSubmitDate),
    },
    {
      key: 'latest',
      header: t('submissionPlan.column.latest'),
      cell: (row) => (
        <span className="flex flex-col">
          {date(row.latestSubmitDate)}
          {row.plannedTooLate && (
            <span className="text-sm text-critical">{t('submissionPlan.tooLate')}</span>
          )}
        </span>
      ),
    },
    {
      key: 'status',
      header: t('submissionPlan.column.status'),
      cell: (row) => {
        if (row.status === 'withdrawn') return <Badge>{t('submissionPlan.withdrawn')}</Badge>;
        if (row.progress === null) return '–';
        return (
          <Badge tone={TONES[row.progress]}>{t(`submissionPlan.progress.${row.progress}`)}</Badge>
        );
      },
    },
  ];

  const actions: DataTableColumn<SubmissionPlanItem> = {
    key: 'actions',
    header: t('submissionPlan.column.actions'),
    cell: (row) =>
      row.mayEdit && (
        <span className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setOpen({ dialog: 'change', item: row });
            }}
          >
            {t('submissionPlan.change')}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setOpen({ dialog: 'withdraw', item: row });
            }}
          >
            {t('submissionPlan.withdraw')}
          </Button>
        </span>
      ),
  };

  return (
    <>
      <PageHeader
        title={t('submissionPlan.title')}
        actions={
          mayAdd && (
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  setOpen({ dialog: 'import' });
                }}
              >
                {t('submissionPlan.import.open')}
              </Button>
              <Button
                onClick={() => {
                  setOpen({ dialog: 'add' });
                }}
              >
                {t('submissionPlan.add')}
              </Button>
            </>
          )
        }
      />
      {plan.error && (
        <ErrorState
          title={t('submissionPlan.errorTitle')}
          error={plan.error}
          onRetry={() => void plan.refetch()}
          className="mb-4"
        />
      )}
      {(!plan.error || rows.length > 0) && (
        <DataTable
          caption={t('submissionPlan.title')}
          isCaptionHidden
          columns={mayAdd ? [...columns, actions] : columns}
          rows={rows}
          getRowId={(row) => row.id}
          isLoading={plan.isPending}
          emptyState={
            <EmptyState
              headingLevel={2}
              title={t('submissionPlan.emptyTitle')}
              description={t('submissionPlan.emptyBody')}
            />
          }
        />
      )}
      {open?.dialog === 'add' && <ItemDialog projectId={projectId} onClose={close} />}
      {open?.dialog === 'change' && (
        <ItemDialog projectId={projectId} item={open.item} onClose={close} />
      )}
      {open?.dialog === 'withdraw' && (
        <WithdrawDialog projectId={projectId} item={open.item} onClose={close} />
      )}
      {open?.dialog === 'import' && <ImportDialog projectId={projectId} onClose={close} />}
    </>
  );
}
