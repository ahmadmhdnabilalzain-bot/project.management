/** What a checked file would do, or what is wrong with it. */
import type { StructureEntry, StructureFault, StructurePreview } from '@pm/contracts';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, DataTable, type DataTableColumn } from '../../components/ui';

/** The words of each code; i18next reads an underscore in a key as a plural or a context. */
const FAULT_WORDS = {
  UNREADABLE: 'structure.fault.unreadable',
  EMPTY_FILE: 'structure.fault.emptyFile',
  UNKNOWN_COLUMN: 'structure.fault.unknownColumn',
  MISSING_COLUMN: 'structure.fault.missingColumn',
  REPEATED_COLUMN: 'structure.fault.repeatedColumn',
  TOO_MANY_ROWS: 'structure.fault.tooManyRows',
  VALUE_COUNT: 'structure.fault.valueCount',
  NOT_TEXT: 'structure.fault.notText',
  DUPLICATE_ROW: 'structure.fault.duplicateRow',
  BAD_CODE: 'structure.fault.badCode',
  BAD_PARENT: 'structure.fault.badParent',
  TOO_DEEP: 'structure.fault.tooDeep',
  BAD_NODE_TYPE: 'structure.fault.badNodeType',
  NAME_REQUIRED: 'structure.fault.nameRequired',
  NAME_TOO_LONG: 'structure.fault.nameTooLong',
  COMPANY_ON_LOCATION: 'structure.fault.companyOnLocation',
  TYPE_CHANGE: 'structure.fault.typeChange',
  UNKNOWN_PARENT: 'structure.fault.unknownParent',
  BAD_NESTING: 'structure.fault.badNesting',
  UNKNOWN_COMPANY: 'structure.fault.unknownCompany',
  AMBIGUOUS_COMPANY: 'structure.fault.ambiguousCompany',
  NOT_CONTRACTOR: 'structure.fault.notContractor',
  MEASURED_COMPANY: 'structure.fault.measuredCompany',
  MEASURED_PARENT: 'structure.fault.measuredParent',
} as const satisfies Record<StructureFault['code'], string>;

/** Why a whole file cannot be read, where the server knows. */
const REASON_WORDS = {
  notUtf8: 'structure.unreadable.notUtf8',
  notWorkbook: 'structure.unreadable.notWorkbook',
  tooLarge: 'structure.unreadable.tooLarge',
  formulaError: 'structure.unreadable.formulaError',
  cellTooLong: 'structure.unreadable.cellTooLong',
  badQuoting: 'structure.unreadable.badQuoting',
} as const;

const CHANGE_WORDS = {
  added: 'structure.change.added',
  renamed: 'structure.change.renamed',
  company: 'structure.change.company',
  none: 'structure.change.none',
} as const;

const COUNTS = ['added', 'renamed', 'companiesSet', 'leavesWithoutCompany', 'notInFile'] as const;
/** A file holds thousands of rows: a page of them at a time keeps the screen quick. */
const ROWS_AT_A_TIME = 50;

export function FaultList({ found }: { readonly found: StructurePreview }) {
  const { t } = useTranslation('setup');
  const words = ({ code, params }: StructureFault) => {
    const reason = params['reason'];
    if (code === 'UNREADABLE' && reason !== undefined && reason in REASON_WORDS) {
      return t(REASON_WORDS[reason as keyof typeof REASON_WORDS]);
    }
    return t(FAULT_WORDS[code], {
      columns: params['columns'] ?? '',
      node: params['node'] ?? '',
      row: params['row'] ?? '',
      type: params['type'] ?? '',
    });
  };
  const columns: readonly DataTableColumn<StructureFault>[] = [
    { key: 'row', header: t('structure.row'), cell: (one) => String(one.row) },
    {
      key: 'column',
      header: t('structure.column'),
      cell: (one) => <bdi dir="ltr">{one.column ?? '—'}</bdi>,
    },
    { key: 'problem', header: t('structure.problem'), cell: words },
  ];
  return (
    <Card title={t('structure.faults')}>
      {found.faultCount > found.faults.length && (
        <p>{t('structure.more', { shown: found.faults.length, total: found.faultCount })}</p>
      )}
      <DataTable
        caption={t('structure.faultsCaption')}
        isCaptionHidden
        columns={columns}
        rows={found.faults}
        getRowId={(one) => `${String(one.row)}-${one.column ?? ''}-${one.code}`}
      />
    </Card>
  );
}

function Entries({ entries }: { readonly entries: readonly StructureEntry[] }) {
  const { t } = useTranslation('setup');
  const [shown, setShown] = useState(ROWS_AT_A_TIME);
  if (entries.length === 0) return null;
  const columns: readonly DataTableColumn<StructureEntry>[] = [
    { key: 'row', header: t('structure.row'), cell: (one) => String(one.row) },
    { key: 'code', header: t('structure.code'), cell: (one) => <bdi dir="ltr">{one.code}</bdi> },
    { key: 'name', header: t('structure.name'), cell: (one) => <bdi>{one.nameEn}</bdi> },
    {
      key: 'change',
      header: t('structure.whatHappens'),
      cell: (one) => t(CHANGE_WORDS[one.change ?? 'none']),
    },
  ];
  return (
    <div className="mb-4 flex flex-col gap-3">
      <DataTable
        caption={t('structure.entriesCaption')}
        columns={columns}
        rows={entries.slice(0, shown)}
        getRowId={(one) => `${one.kind}:${one.code}`}
      />
      {shown < entries.length && (
        <div>
          <Button
            variant="secondary"
            onClick={() => {
              setShown((now) => now + ROWS_AT_A_TIME);
            }}
          >
            {t('structure.showMore')}
          </Button>
        </div>
      )}
    </div>
  );
}

export function PreviewCard({
  found,
  children,
}: {
  readonly found: StructurePreview;
  /** What the person does next. */
  readonly children: ReactNode;
}) {
  const { t } = useTranslation('setup');
  return (
    <Card title={t('structure.preview')}>
      <dl className="mb-4 grid grid-cols-[1fr_auto] gap-x-6 gap-y-1">
        {COUNTS.map((key) => (
          <div key={key} className="contents">
            <dt>{t(`structure.${key}`)}</dt>
            <dd className="text-end tabular-nums">{found[key]}</dd>
          </div>
        ))}
      </dl>
      {found.exampleRows > 0 && (
        <p className="mb-4">{t('structure.exampleRows', { count: found.exampleRows })}</p>
      )}
      <Entries entries={found.entries} />
      {children}
    </Card>
  );
}
