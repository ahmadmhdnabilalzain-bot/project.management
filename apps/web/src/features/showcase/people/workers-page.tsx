/** The register of the people this company holds, with their documents and attendance. */
import { EmptyState } from '../../../components/ui/empty-state';
import { Skeleton } from '../../../components/ui/skeleton';
import { DataTable } from '../../../components/ui/data-table';
import type { PageProps } from '../define-area';
import { RecordLink, Register, ShowcaseHeader, StatusPill } from '../ui';
import { isBlockedAtGate } from './model';
import { Section, StatePill } from './parts';
import { PersonDetail } from './person';
import { useDayText, usePeople } from './use-people';
import { useWords } from './words';
import { documentsOf, stateOf } from './workers';

export function WorkersPage({ recordId }: PageProps) {
  const { t, pick, trade, companyName } = useWords();
  const day = useDayText();
  const people = usePeople();
  if (!people) return <Skeleton />;
  const { facts, register, chart } = people;
  if (!register) return <EmptyState title={t('workers.none')} headingLevel={2} />;
  const worker = register.workers.find((w) => w.id === recordId);

  if (worker) {
    const camp = facts.camps.find((c) => c.id === worker.camp);
    const supervisor = chart.find((seat) => seat.id === worker.supervisorId);
    const trainings = register.trainings.filter((tr) => tr.attendees.includes(worker.id));
    return (
      <PersonDetail
        name={pick(worker.name, worker.nameAr)}
        subtitle={`${trade(facts, worker.trade)} · ${companyName(facts, worker.companyId)}`}
        list={{ to: 'people/workers', label: t('workers.title') }}
        nationality={worker.nationality}
        documents={documentsOf(facts, worker)}
        attendance={worker.attendance}
        facts={[
          { label: t('common.company'), value: companyName(facts, worker.companyId) },
          { label: t('common.trade'), value: trade(facts, worker.trade) },
          { label: t('person.camp'), value: camp ? pick(camp.name, camp.name_ar) : '—' },
          {
            label: t('person.supervisor'),
            value: supervisor ? pick(supervisor.name, supervisor.nameAr) : '—',
          },
          { label: t('person.start'), value: day(worker.startDay, 'site') },
          { label: t('person.induction'), value: day(worker.inductionDay, 'site') },
          {
            label: t('person.gate'),
            value: isBlockedAtGate(worker.documents) ? (
              <StatusPill tone="danger">{t('person.stopped')}</StatusPill>
            ) : (
              <StatusPill tone="success">{t('person.admitted')}</StatusPill>
            ),
          },
          {
            label: t('person.firstAider'),
            value: t(worker.firstAider ? 'common.yes' : 'common.no'),
          },
        ]}
      >
        {trainings.length > 0 && (
          <Section title={t('person.trainings')}>
            <DataTable
              caption={t('person.trainings')}
              isCaptionHidden
              rows={trainings}
              getRowId={(row) => row.id}
              columns={[
                {
                  key: 'title',
                  header: t('person.training'),
                  cell: (row) => pick(row.title, row.title_ar),
                },
                { key: 'day', header: t('common.date'), cell: (row) => day(row.day, 'site') },
              ]}
            />
          </Section>
        )}
      </PersonDetail>
    );
  }

  const rows = register.workers.map((w) => ({
    ...w,
    label: pick(w.name, w.nameAr),
    state: stateOf(w),
    stopped: isBlockedAtGate(w.documents),
  }));
  const companies = [...new Set(rows.map((row) => row.companyId))];
  const trades = [...new Set(rows.map((row) => row.trade))].sort();
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('workers.title')} description={t('workers.about')} />
      <Register
        caption={t('workers.title')}
        rows={rows}
        getRowId={(row) => row.id}
        searchText={(row) => `${row.name} ${row.nameAr} ${row.id}`}
        filters={[
          {
            key: 'company',
            label: t('common.company'),
            options: companies.map((value) => ({ value, label: companyName(facts, value) })),
            valueOf: (row) => row.companyId,
          },
          {
            key: 'trade',
            label: t('common.trade'),
            options: trades.map((value) => ({ value, label: trade(facts, value) })),
            valueOf: (row) => row.trade,
          },
          {
            key: 'state',
            label: t('person.documents'),
            options: (['expired', 'expiring', 'valid'] as const).map((value) => ({
              value,
              label: t(`state.${value}`),
            })),
            valueOf: (row) => row.state,
          },
        ]}
        columns={[
          {
            key: 'name',
            header: t('common.name'),
            cell: (row) => <RecordLink to={`people/workers/${row.id}`}>{row.label}</RecordLink>,
            sortBy: (row) => row.label,
          },
          {
            key: 'company',
            header: t('common.company'),
            cell: (row) => companyName(facts, row.companyId),
            sortBy: (row) => companyName(facts, row.companyId),
          },
          { key: 'trade', header: t('common.trade'), cell: (row) => trade(facts, row.trade) },
          {
            key: 'state',
            header: t('person.documents'),
            cell: (row) => <StatePill state={row.state} />,
          },
          {
            key: 'gate',
            header: t('person.gate'),
            cell: (row) => t(row.stopped ? 'person.stopped' : 'person.admitted'),
          },
        ]}
      />
    </div>
  );
}
