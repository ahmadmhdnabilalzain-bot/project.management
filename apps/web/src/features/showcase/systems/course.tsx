/** Every date of every turn of the review, and how long each took. */
import { DataTable, type DataTableColumn } from '../../../components/ui/data-table';
import { useMediaQuery } from '../../../components/ui/use-media-query';
import { earlierOf, type Round } from './model';
import { NARROW_QUERY, useWords } from './words';

/** Every date of every turn, and how many days each took. */
export function Course({ rounds }: { readonly rounds: readonly Round[] }) {
  const words = useWords();
  const { t, number, date } = words;
  const isNarrow = useMediaQuery(NARROW_QUERY);
  const rows = rounds.map((round, index) => ({
    round,
    before: earlierOf(rounds, index),
    isOtherProduct: index > 0 && earlierOf(rounds, index) === undefined,
  }));
  type Row = (typeof rows)[number];
  const none = <span className="text-text-muted">-</span>;
  const label = (text: string) => <span className="text-text-muted">{text}: </span>;
  const wide: readonly DataTableColumn<Row>[] = [
    {
      key: 'revision',
      header: t('course.revision'),
      cell: ({ round, isOtherProduct }) => (
        <>
          <bdi dir="ltr">
            {round.submission.number} rev {round.revision.revision}
          </bdi>
          {isOtherProduct && (
            <div className="text-xs text-text-muted">{t('anotherProductShort')}</div>
          )}
        </>
      ),
    },
    {
      key: 'submitted',
      header: t('course.submitted'),
      cell: ({ round, before }) => {
        const due = before?.revision.resubmission_due_day;
        const late = due === null || due === undefined ? 0 : round.revision.submitted_day - due;
        return (
          <>
            {date(round.revision.submitted_date)}
            {late > 0 && (
              <div className="text-xs text-critical">
                {t('course.resubmitted', { number: number(late) })}
              </div>
            )}
          </>
        );
      },
    },
    {
      key: 'due',
      header: t('course.due'),
      cell: ({ round }) => date(round.revision.review_due_date),
    },
    {
      key: 'reviewed',
      header: t('course.reviewed'),
      cell: ({ round: { revision } }) => {
        const late = (revision.reviewed_day ?? 0) - revision.review_due_day;
        return (
          <>
            {revision.reviewed_date ? date(revision.reviewed_date) : t('course.open')}
            <div className={late > 0 ? 'text-xs text-critical' : 'text-xs text-text-muted'}>
              {late > 0 ? t('course.lateBy', { number: number(late) }) : t('course.inTime')}
            </div>
          </>
        );
      },
    },
    {
      key: 'took',
      header: t('course.took'),
      align: 'end',
      cell: ({ round: { revision } }) =>
        number((revision.reviewed_day ?? 0) - revision.submitted_day),
    },
    {
      key: 'stamped',
      header: t('course.stamped'),
      cell: ({ round: { revision } }) =>
        revision.stamped_date ? date(revision.stamped_date) : none,
    },
    {
      key: 'code',
      header: t('course.code'),
      cell: ({ round: { revision } }) => revision.review_code ?? none,
    },
    {
      key: 'resubmit',
      header: t('course.resubmit'),
      cell: ({ round: { revision } }) =>
        revision.resubmission_due_date ? date(revision.resubmission_due_date) : none,
    },
  ];
  const cellOf = (key: string, row: Row) => wide.find((column) => column.key === key)?.cell(row);
  /** The same facts in four columns, each with what belongs to it underneath. */
  const stacked = (
    key: 'revision' | 'submitted' | 'reviewed' | 'resubmit',
    under: readonly (readonly [string, string])[],
  ): DataTableColumn<Row> => ({
    key,
    header: t(`course.${key}`),
    cell: (row) => (
      <div className="flex flex-col gap-1">
        <div>{cellOf(key, row)}</div>
        {under.map(([other, name]) => (
          <div key={other} className="text-xs">
            {label(name)}
            {cellOf(other, row)}
          </div>
        ))}
      </div>
    ),
  });
  const narrow = [
    stacked('revision', [['code', t('course.code')]]),
    stacked('submitted', [['due', t('course.due')]]),
    stacked('reviewed', [
      ['took', t('course.took')],
      ['stamped', t('course.stamped')],
    ]),
    stacked('resubmit', []),
  ];
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-medium">{t('course.title')}</h2>
      <div className={isNarrow ? '[&_td]:align-top' : '[&_td]:align-top [&_td]:whitespace-nowrap'}>
        <DataTable<Row>
          caption={t('course.title')}
          isCaptionHidden
          rows={rows}
          getRowId={(row) => row.round.key}
          columns={isNarrow ? narrow : wide}
        />
      </div>
    </section>
  );
}
