import type { BoqBillDetail, BoqItem } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Card, DataTable, ErrorState, type DataTableColumn } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useComparison } from './review-queries';

type Change = 'added' | 'changed' | 'removed';
interface Row {
  readonly change: Change;
  readonly before: BoqItem | null;
  readonly after: BoqItem | null;
}

/** What changed since the revision before, for a bill that has one the caller reads. */
export function ChangesSection({
  projectId,
  bill,
}: {
  readonly projectId: string;
  readonly bill: BoqBillDetail;
}) {
  const { t, i18n } = useTranslation('boq');
  const user = useSignedInUser();
  const { data, error, refetch } = useComparison(user, projectId, bill.id);
  const isArabic = i18n.language.startsWith('ar');

  if (error) {
    return (
      <ErrorState title={t('changes.errorTitle')} error={error} onRetry={() => void refetch()} />
    );
  }
  if (data?.fromRevisionNo == null) return null;

  const words = (item: BoqItem | null) => {
    if (item === null) return <span className="text-text-muted">{t('changes.absent')}</span>;
    const text = isArabic
      ? item.descriptionAr || item.descriptionEn
      : item.descriptionEn || item.descriptionAr;
    return (
      <span className="block">
        <bdi>{item.itemNo}</bdi>{' '}
        <span dir="auto" className="whitespace-pre-line">
          {text}
        </span>
        <span className="block text-text-muted">
          <span className="numbers">{item.quantity}</span> <bdi>{item.unit}</bdi> ·{' '}
          {t(`kind.${item.kind}`)}
        </span>
      </span>
    );
  };
  const columns: DataTableColumn<Row>[] = [
    { key: 'change', header: t('changes.change'), cell: (row) => t(`changes.kind.${row.change}`) },
    {
      key: 'before',
      header: t('comments.revision', { number: data.fromRevisionNo }),
      cell: (row) => words(row.before),
    },
    {
      key: 'after',
      header: t('comments.revision', { number: data.toRevisionNo }),
      cell: (row) => words(row.after),
    },
  ];

  return (
    <Card className="mt-6" title={t('changes.title')}>
      {data.changes.length === 0 ? (
        <p className="text-sm text-text-muted">{t('changes.none')}</p>
      ) : (
        <DataTable
          caption={t('changes.title')}
          columns={columns}
          rows={data.changes}
          getRowId={(row) => (row.after ?? row.before)?.id ?? row.change}
          isCaptionHidden
        />
      )}
    </Card>
  );
}
