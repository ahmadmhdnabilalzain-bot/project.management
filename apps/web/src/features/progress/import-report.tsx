import type { ImportReport } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Card, DataTable, type DataTableColumn } from '../../components/ui';

type Issue = ImportReport['errors'][number] & { readonly key: string };

function Issues({
  caption,
  issues,
}: {
  readonly caption: string;
  readonly issues: ImportReport['errors'];
}) {
  const { t, i18n } = useTranslation('progress');
  // A code this build has no words for is shown as it is, so that it can still be reported.
  const words = (code: string) => {
    const key = `import.issue.${code}` as 'import.issue.REQUIRED';
    return i18n.exists(`progress:${key}`) ? t(key) : code;
  };
  const columns: readonly DataTableColumn<Issue>[] = [
    // Line 0 is the file as a whole.
    { key: 'line', header: t('import.line'), cell: (issue) => issue.line || t('noValue') },
    {
      key: 'column',
      header: t('import.column'),
      cell: (issue) => (issue.column ? <bdi dir="ltr">{issue.column}</bdi> : t('noValue')),
    },
    { key: 'fault', header: t('import.fault'), cell: (issue) => words(issue.code) },
  ];
  if (issues.length === 0) return null;
  return (
    <div className="mt-3">
      <DataTable
        caption={caption}
        columns={columns}
        rows={issues.map((issue, index) => ({ ...issue, key: String(index) }))}
        getRowId={(issue) => issue.key}
      />
    </div>
  );
}

/** What the server read in the file, before anything is written. */
export function Report({ report }: { readonly report: ImportReport }) {
  const { t } = useTranslation('progress');
  return (
    <Card title={t('import.result')} className="mt-6">
      <p>{t('import.rows', { count: report.rowCount })}</p>
      {report.ignoredColumns.length > 0 && (
        <p className="text-text-muted">
          {t('import.ignored', { columns: report.ignoredColumns.join(', ') })}
        </p>
      )}
      <Issues caption={t('import.faults')} issues={report.errors} />
      <Issues caption={t('import.warnings')} issues={report.warnings} />
    </Card>
  );
}
