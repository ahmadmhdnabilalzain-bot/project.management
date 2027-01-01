/** Which of each company's papers are in date. Numbers only for the company that holds them. */
import { Skeleton } from '../../../components/ui/skeleton';
import { Figures, Register, ShowcaseHeader, StatusPill } from '../ui';
import { documentState } from './model';
import { StatePill } from './parts';
import { useDayText, usePeople } from './use-people';
import { useWords } from './words';

const STATES = ['expired', 'expiring', 'valid'] as const;
const FILTERS = [...STATES, 'registered'] as const;

export function CompaniesPage() {
  const { t, number, companyName } = useWords();
  const day = useDayText();
  const people = usePeople();
  if (!people) return <Skeleton />;
  const { facts, companyFlags, ownCompanyDocuments } = people;
  const numbers = new Map(ownCompanyDocuments.map((d) => [`${d.companyId}/${d.type}`, d.number]));
  const rows = [...companyFlags]
    .sort((a, b) => (a.day ?? Infinity) - (b.day ?? Infinity))
    .map((flag) => ({
      ...flag,
      id: `${flag.companyId}/${flag.type}`,
      name: companyName(facts, flag.companyId),
      document: t(`docType.${flag.type}`),
      state: flag.day === undefined ? ('registered' as const) : documentState(flag.day),
      number: flag.number ?? numbers.get(`${flag.companyId}/${flag.type}`),
    }));
  const companies = [...new Set(rows.map((row) => row.companyId))];
  const types = [...new Set(rows.map((row) => row.type))];

  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('companies.title')} description={t('companies.about')} />
      <Figures
        tiles={FILTERS.map((state) => ({
          label: t(`state.${state}`),
          value: number(rows.filter((row) => row.state === state).length),
        }))}
      />
      <Register
        caption={t('companies.title')}
        rows={rows}
        getRowId={(row) => row.id}
        searchText={(row) => `${row.name} ${row.document}`}
        filters={[
          {
            key: 'state',
            label: t('common.state'),
            options: FILTERS.map((value) => ({ value, label: t(`state.${value}`) })),
            valueOf: (row) => row.state,
          },
          {
            key: 'company',
            label: t('common.company'),
            options: companies.map((value) => ({ value, label: companyName(facts, value) })),
            valueOf: (row) => row.companyId,
          },
          {
            key: 'type',
            label: t('common.document'),
            options: types.map((value) => ({ value, label: t(`docType.${value}`) })),
            valueOf: (row) => row.type,
          },
        ]}
        columns={[
          {
            key: 'company',
            header: t('common.company'),
            cell: (row) => row.name,
            sortBy: (row) => row.name,
          },
          { key: 'document', header: t('common.document'), cell: (row) => row.document },
          {
            key: 'until',
            header: t('common.validUntil'),
            cell: (row) => (row.day === undefined ? '—' : day(row.day)),
            sortBy: (row) => row.day ?? Infinity,
          },
          {
            key: 'state',
            header: t('common.state'),
            cell: (row) => (
              <span className="flex flex-col items-start gap-1">
                {row.state === 'registered' ? (
                  <StatusPill tone="neutral">{t('state.registered')}</StatusPill>
                ) : (
                  <StatePill state={row.state} />
                )}
                {row.renewalAskedDay !== undefined && (
                  <span className="text-sm text-text-muted">
                    {t('companies.renewalAsked', { date: day(row.renewalAskedDay, 'office') })}
                  </span>
                )}
              </span>
            ),
          },
          ...(rows.some((row) => row.number !== undefined)
            ? [
                {
                  key: 'number',
                  header: t('common.number'),
                  cell: (row: (typeof rows)[number]) =>
                    row.number ? <span dir="ltr">{row.number}</span> : t('companies.notShared'),
                },
              ]
            : []),
        ]}
      />
    </div>
  );
}
