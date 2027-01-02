import type { PayRunLine } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge, DataTable } from '../../components/ui';

/** Fils as dirhams. `format` reads the digits exactly, so no amount passes through a float. */
export function formatDirhams(fils: number, locale: string): string {
  const digits = String(Math.abs(fils)).padStart(3, '0');
  const amount = `${fils < 0 ? '-' : ''}${digits.slice(0, -2)}.${digits.slice(-2)}`;
  return new Intl.NumberFormat(locale, { style: 'currency', currency: 'AED' }).format(
    amount as `${number}`,
  );
}

export function PayLines({ lines }: { readonly lines: readonly PayRunLine[] }) {
  const { t, i18n } = useTranslation('pay-runs');
  const money = (fils: number | null | undefined) =>
    fils === null || fils === undefined ? '—' : <bdi>{formatDirhams(fils, i18n.language)}</bdi>;
  return (
    <DataTable
      caption={t('lines.caption')}
      rows={lines}
      getRowId={(line) => line.workerId}
      columns={[
        { key: 'name', header: t('lines.name'), cell: (line) => <bdi>{line.fullName}</bdi> },
        { key: 'gross', header: t('lines.gross'), cell: (line) => money(line.figures?.grossFils) },
        {
          key: 'deductions',
          header: t('lines.deductions'),
          cell: (line) => money(line.figures?.deductionFils),
        },
        { key: 'net', header: t('lines.net'), cell: (line) => money(line.figures?.netFils) },
        { key: 'notes', header: t('lines.notes'), cell: (line) => <Notes line={line} /> },
      ]}
    />
  );
}

/** What holds a line back, and what to look at. Both come as codes of the calculation. */
function Notes({ line }: { readonly line: PayRunLine }) {
  const { t } = useTranslation('pay-runs');
  if (line.figures === null) return <Badge tone="info">{t('lines.unreadable')}</Badge>;
  const { blockers, warnings } = line.figures;
  return (
    <span className="flex flex-wrap gap-1">
      {[...new Set(blockers)].map((code) => (
        <Badge key={code} tone="danger">
          {t(`blocker.${code as 'day_missing'}`, { defaultValue: code })}
        </Badge>
      ))}
      {[...new Set(warnings)].map((code) => (
        <Badge key={code} tone="warning">
          {t(`warning.${code as 'daily_overtime'}`, { defaultValue: code })}
        </Badge>
      ))}
    </span>
  );
}
