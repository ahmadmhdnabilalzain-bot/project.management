/** Today on site, for the company that holds the people: counts and the names to follow up. */
import { EmptyState } from '../../../components/ui/empty-state';
import { Skeleton } from '../../../components/ui/skeleton';
import { Figures, RecordLink, Register, ShowcaseHeader, StatusPill } from '../ui';
import { uaeToday } from '../seed';
import { isWorkingDay } from './calendar';
import { attendanceOn } from './model';
import { Section } from './parts';
import { usePeople } from './use-people';
import { useWords } from './words';

const FOLLOW_UP = { L: 'late', A: 'absent', X: 'blocked' } as const;
const TONE = { late: 'warning', absent: 'danger', blocked: 'danger' } as const;

export function AttendancePage() {
  const { t, number, pick, trade, companyName } = useWords();
  const people = usePeople();
  if (!people) return <Skeleton />;
  const { facts, register } = people;
  if (!register) return <EmptyState title={t('workers.none')} headingLevel={2} />;
  const now = attendanceOn(register.workers, 0);

  const groups = new Map<string, (typeof register.workers)[number][]>();
  for (const worker of register.workers) {
    const key = `${worker.companyId}|${worker.trade}`;
    groups.set(key, [...(groups.get(key) ?? []), worker]);
  }
  const headcount = [...groups].map(([id, members]) => ({
    id,
    companyId: members[0]?.companyId ?? '',
    trade: members[0]?.trade ?? '',
    total: members.length,
    ...attendanceOn(members, 0),
  }));
  const companies = [...new Set(headcount.map((row) => row.companyId))];
  const followUp = register.workers.flatMap((worker) => {
    const letter = worker.attendance.at(-1);
    return letter === 'L' || letter === 'A' || letter === 'X'
      ? [{ ...worker, what: FOLLOW_UP[letter], label: pick(worker.name, worker.nameAr) }]
      : [];
  });

  return (
    <div className="flex flex-col gap-6">
      <ShowcaseHeader
        title={t('attendance.title')}
        description={t(
          isWorkingDay(uaeToday(), 'site') ? 'attendance.about' : 'attendance.aboutOffDay',
        )}
      />
      <Figures
        tiles={(['present', 'late', 'absent', 'blocked'] as const).map((key) => ({
          label: t(`attendance.${key}`),
          value: number(now[key]),
        }))}
      />
      <Section title={t('attendance.followUp')}>
        {followUp.length === 0 ? (
          <EmptyState title={t('attendance.everyone')} headingLevel={3} />
        ) : (
          <Register
            caption={t('attendance.followUp')}
            rows={followUp}
            getRowId={(row) => row.id}
            searchText={(row) => `${row.name} ${row.nameAr}`}
            filters={[
              {
                key: 'what',
                label: t('common.state'),
                options: (['late', 'absent', 'blocked'] as const).map((value) => ({
                  value,
                  label: t(`attendance.${value}`),
                })),
                valueOf: (row) => row.what,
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
              },
              { key: 'trade', header: t('common.trade'), cell: (row) => trade(facts, row.trade) },
              {
                key: 'what',
                header: t('common.state'),
                cell: (row) => (
                  <StatusPill tone={TONE[row.what]}>{t(`attendance.${row.what}`)}</StatusPill>
                ),
              },
            ]}
          />
        )}
      </Section>
      <Section title={t('attendance.headcount')}>
        <Register
          caption={t('attendance.headcount')}
          rows={headcount.sort((a, b) => b.total - a.total)}
          getRowId={(row) => row.id}
          searchText={(row) => `${companyName(facts, row.companyId)} ${trade(facts, row.trade)}`}
          filters={[
            {
              key: 'hc',
              label: t('common.company'),
              options: companies.map((value) => ({ value, label: companyName(facts, value) })),
              valueOf: (row) => row.companyId,
            },
          ]}
          columns={[
            {
              key: 'company',
              header: t('common.company'),
              cell: (row) => companyName(facts, row.companyId),
              sortBy: (row) => companyName(facts, row.companyId),
            },
            { key: 'trade', header: t('common.trade'), cell: (row) => trade(facts, row.trade) },
            {
              key: 'total',
              header: t('workforce.onProject'),
              align: 'end',
              cell: (row) => number(row.total),
              sortBy: (row) => row.total,
            },
            ...(['present', 'late', 'absent', 'blocked'] as const).map((key) => ({
              key,
              header: t(`attendance.${key}`),
              align: 'end' as const,
              cell: (row: (typeof headcount)[number]) => number(row[key]),
            })),
          ]}
        />
      </Section>
    </div>
  );
}
