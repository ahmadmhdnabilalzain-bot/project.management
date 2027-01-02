import type { ResponsibilityRowResponse } from '@pm/contracts';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, DataTable, EmptyState } from '../../components/ui';
import type { Names } from './names';

export interface RowActions {
  readonly onChange: (row: ResponsibilityRowResponse) => void;
  readonly onRetire: (row: ResponsibilityRowResponse) => void;
}

interface Props {
  readonly rows: readonly ResponsibilityRowResponse[];
  readonly names: Names;
  /** Absent for a person who may not change entries. */
  readonly actions: RowActions | undefined;
  readonly footer: ReactNode;
  /** The view of retired entries, where each says why. */
  readonly showsReasons: boolean;
  /** A purpose or the retired entries were asked for, so nothing shown does not mean none exist. */
  readonly isNarrowed: boolean;
}

export function ResponsibilityTable({
  rows,
  names,
  actions,
  footer,
  showsReasons,
  isNarrowed,
}: Props) {
  const { t } = useTranslation('responsibility');
  const text = (
    key: string,
    header: string,
    value: (row: ResponsibilityRowResponse) => string,
  ) => ({
    key,
    header,
    cell: (row: ResponsibilityRowResponse) => <bdi>{value(row)}</bdi>,
  });
  const zone = (row: ResponsibilityRowResponse) => names.zone(row) ?? t('option.anyZone');
  const buttons = (row: ResponsibilityRowResponse, on: RowActions) => {
    if (row.status !== 'active') return t('retired');
    const about = { work: names.work(row), zone: zone(row), kind: t(`kind.${row.kind}`) };
    return (
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          aria-label={t('change.label', about)}
          onClick={() => {
            on.onChange(row);
          }}
        >
          {t('change.action')}
        </Button>
        <Button
          variant="secondary"
          aria-label={t('retire.label', about)}
          onClick={() => {
            on.onRetire(row);
          }}
        >
          {t('retire.action')}
        </Button>
      </div>
    );
  };
  return (
    <DataTable
      caption={t('caption')}
      isCaptionHidden
      rows={rows}
      getRowId={(row) => row.id}
      emptyState={<EmptyState title={t(isNarrowed ? 'noMatch' : 'empty')} />}
      footer={footer}
      columns={[
        text('work', t('field.work'), names.work),
        text('zone', t('field.zone'), zone),
        text('kind', t('field.kind'), (row) => t(`kind.${row.kind}`)),
        text('company', t('field.company'), names.company),
        text('note', t('field.note'), (row) => row.note ?? '—'),
        ...(showsReasons
          ? [text('reason', t('field.reason'), (row) => row.retiredReason ?? '—')]
          : []),
        ...(actions
          ? [
              {
                key: 'actions',
                header: t('actions'),
                cell: (row: ResponsibilityRowResponse) => buttons(row, actions),
              },
            ]
          : []),
      ]}
    />
  );
}
