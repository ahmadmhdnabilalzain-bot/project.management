/**
 * What needs somebody now, then every approval under its stage. A stage that is complete shows
 * what was obtained; an open one shows who acts next, what it waits for and what waits for it.
 */
import { useTranslation } from 'react-i18next';
import { DataTable, type DataTableColumn } from '../../../components/ui/data-table';
import { Figures, RecordLink, ShowcaseHeader, StatusPill } from '../ui';
import { STAGES, type Approval } from './model';
import { Section } from './parts';
import { actsNext, blockedBy, isLate, needsAction, stateOf, urgentFirst, waitingOn } from './rules';
import { STATE_TONES, useAuthority } from './use-authority';

export function BoardPage() {
  const { t } = useTranslation('showcase-authority');
  const { approvals, format, title, day, company, authority } = useAuthority();
  const count = (test: (state: ReturnType<typeof stateOf>) => boolean) =>
    format.number(approvals.filter((each) => test(stateOf(each))).length);
  const link = (each: Approval) => (
    <RecordLink key={each.id} to={`authority/register/${each.id}`} isWrapping>
      {title(each)}
    </RecordLink>
  );
  const list = (items: readonly Approval[]) =>
    items.length === 0 ? '—' : <span className="flex flex-col">{items.map(link)}</span>;

  const name: DataTableColumn<Approval> = {
    key: 'title',
    header: t('approval'),
    // Keeps a name to two or three lines on a tablet, where the table scrolls sideways.
    cell: (each) => <span className="inline-block min-w-36 lg:min-w-44">{link(each)}</span>,
  };
  const state: DataTableColumn<Approval> = {
    key: 'state',
    header: t('status'),
    cell: (each) => (
      <StatusPill tone={STATE_TONES[stateOf(each)]}>{t(`state.${stateOf(each)}`)}</StatusPill>
    ),
  };
  const next: DataTableColumn<Approval> = {
    key: 'next',
    header: t('nextBy'),
    cell: (each) => {
      const who = actsNext(each);
      if (who === null) return '—';
      return who === 'authority' ? t('theAuthority') : company(who);
    },
  };
  const due: DataTableColumn<Approval> = {
    key: 'due',
    header: t('dueDate'),
    cell: (each) => {
      if (each.status === 'obtained') {
        return each.valid_until_date ? t('endsOn', { date: day(each.valid_until_date) }) : '—';
      }
      return (
        <span className={isLate(each) ? 'text-critical' : undefined}>
          {t('neededOn', { date: day(each.needed_date) })}
          {isLate(each) && ` · ${t('late')}`}
        </span>
      );
    },
  };
  const until: DataTableColumn<Approval> = {
    key: 'until',
    header: t('validUntil'),
    cell: (each) => day(each.valid_until_date),
  };
  // Status and validity come first, so that a tablet shows them without scrolling.
  const complete: readonly DataTableColumn<Approval>[] = [
    name,
    state,
    until,
    { key: 'given', header: t('given'), cell: (each) => day(each.decided_date) },
    {
      key: 'reference',
      header: t('reference'),
      cell: (each) => <bdi>{each.reference ?? '—'}</bdi>,
    },
    { key: 'authority', header: t('authority'), cell: (each) => authority(each.authority) },
  ];
  const related = (items: readonly Approval[]) => (
    <span className="inline-block min-w-48">{list(items)}</span>
  );
  const open: readonly DataTableColumn<Approval>[] = [
    name,
    state,
    due,
    next,
    { key: 'waits', header: t('waitsFor'), cell: (each) => related(waitingOn(each, approvals)) },
    { key: 'blocks', header: t('holdsBack'), cell: (each) => related(blockedBy(each, approvals)) },
  ];
  /** A column that would hold only dashes is left out, so that the others have the room. */
  const openFor = (rows: readonly Approval[]) =>
    open.filter(
      (column) =>
        (column.key !== 'waits' || rows.some((each) => waitingOn(each, approvals).length > 0)) &&
        (column.key !== 'blocks' || rows.some((each) => blockedBy(each, approvals).length > 0)),
    );
  const table = (
    caption: string,
    rows: readonly Approval[],
    columns: readonly DataTableColumn<Approval>[],
  ) => (
    <DataTable
      caption={caption}
      isCaptionHidden
      hasStickyFirstColumn
      rows={rows}
      getRowId={(each) => each.id}
      columns={columns}
    />
  );
  const urgent = urgentFirst(approvals.filter(needsAction));

  return (
    <div className="flex flex-col gap-5">
      <ShowcaseHeader title={t('board')} description={t('boardHint')} />
      <Figures
        tiles={[
          {
            label: t('held'),
            value: count((value) => value === 'obtained' || value === 'expiring'),
            unit: t('ofTotal', { total: format.number(approvals.length) }),
          },
          { label: t('state.submitted'), value: count((value) => value === 'submitted') },
          {
            label: t('state.returned'),
            value: count((value) => value === 'returned'),
            status: { tone: 'danger', label: t('actionNeeded') },
          },
          {
            label: t('state.expiring'),
            value: count((value) => value === 'expiring' || value === 'expired'),
            status: { tone: 'warning', label: t('renewSoon') },
          },
        ]}
      />
      {urgent.length > 0 && (
        <Section title={t('needsAction')}>
          {table(t('needsAction'), urgent, [name, state, due, next])}
        </Section>
      )}
      {STAGES.map((stage) => {
        const rows = approvals.filter((each) => each.stage === stage);
        const held = rows.filter((each) => each.status === 'obtained').length;
        const heading = t('stageCount', {
          stage: t(`stage.${stage}`),
          held: format.number(held),
          total: format.number(rows.length),
        });
        return (
          <Section key={stage} title={heading}>
            {table(heading, rows, held === rows.length ? complete : openFor(rows))}
          </Section>
        );
      })}
    </div>
  );
}
