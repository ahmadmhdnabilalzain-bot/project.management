/** The staff of the signed-in company, in full. */
import { EmptyState } from '../../../components/ui/empty-state';
import { Skeleton } from '../../../components/ui/skeleton';
import type { PageProps } from '../define-area';
import { RecordLink, Register, ShowcaseHeader } from '../ui';
import { StatePill } from './parts';
import { PersonDetail } from './person';
import { useDayText, usePeople, worstState } from './use-people';
import { useWords } from './words';

export function TeamPage({ recordId }: PageProps) {
  const { t, pick } = useWords();
  const day = useDayText();
  const people = usePeople();
  if (!people) return <Skeleton />;
  const rows = people.ownStaff.flatMap((member) => {
    const seat = people.chart.find((s) => s.id === member.id);
    return seat
      ? [
          {
            ...member,
            name: pick(seat.name, seat.nameAr),
            search: `${seat.name} ${seat.nameAr} ${seat.title} ${seat.titleAr}`,
            title: pick(seat.title, seat.titleAr),
            department: pick(seat.department, seat.departmentAr),
            state: worstState(member.documents.map((d) => d.day)),
            next: Math.min(...member.documents.map((d) => d.day)),
          },
        ]
      : [];
  });
  const person = rows.find((row) => row.id === recordId);

  if (person) {
    return (
      <PersonDetail
        name={person.name}
        subtitle={person.title}
        list={{ to: 'people/team', label: t('team.title') }}
        nationality={person.nationality}
        documents={person.documents}
        attendance={person.attendance}
        facts={[
          { label: t('person.department'), value: person.department },
          { label: t('person.start'), value: day(person.startDay, 'office') },
          { label: t('person.induction'), value: day(person.inductionDay, 'office') },
        ]}
      />
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('team.title')} description={t('team.about')} />
      {rows.length === 0 ? (
        <EmptyState title={t('team.none')} headingLevel={2} />
      ) : (
        <Register
          caption={t('team.title')}
          rows={rows}
          getRowId={(row) => row.id}
          searchText={(row) => row.search}
          filters={[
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
              cell: (row) => <RecordLink to={`people/team/${row.id}`}>{row.name}</RecordLink>,
              sortBy: (row) => row.name,
            },
            { key: 'title', header: t('person.position'), cell: (row) => row.title },
            { key: 'department', header: t('person.department'), cell: (row) => row.department },
            {
              key: 'state',
              header: t('person.documents'),
              cell: (row) => <StatePill state={row.state} />,
            },
            {
              key: 'next',
              header: t('team.nextExpiry'),
              cell: (row) => (Number.isFinite(row.next) ? day(row.next) : '—'),
              sortBy: (row) => row.next,
            },
          ]}
        />
      )}
    </div>
  );
}
