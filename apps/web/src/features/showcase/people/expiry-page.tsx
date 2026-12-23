/** What has expired or expires within 90 days, and the renewals the PRO is working on. */
import { EmptyState } from '../../../components/ui/empty-state';
import { Skeleton } from '../../../components/ui/skeleton';
import { DataTable } from '../../../components/ui/data-table';
import { Figures, RecordLink, Register, ShowcaseHeader, StatusPill } from '../ui';
import { expiryBoard } from './model';
import { Section } from './parts';
import { useDayText, usePeople } from './use-people';
import { useWords } from './words';
import { documentType } from './workers';

const TONE = { expired: 'danger', in30: 'warning', in60: 'info', in90: 'neutral' } as const;

export function ExpiryPage() {
  const { t, number, pick, companyName } = useWords();
  const day = useDayText();
  const people = usePeople();
  if (!people) return <Skeleton />;
  const { facts, register } = people;
  if (!register) return <EmptyState title={t('workers.none')} headingLevel={2} />;
  const byId = new Map(register.workers.map((worker) => [worker.id, worker]));
  const board = expiryBoard(register.workers);
  const rows = board.flatMap(({ band, items }) =>
    items.flatMap((item) => {
      const worker = byId.get(item.workerId);
      if (!worker) return [];
      const type = documentType(facts, worker, item.kind);
      return [{ ...item, band, type, worker, id: `${item.workerId}/${item.kind}` }];
    }),
  );
  const requests = register.proRequests.flatMap((request) => {
    const worker = byId.get(request.worker);
    return worker ? [{ ...request, person: worker }] : [];
  });

  return (
    <div className="flex flex-col gap-6">
      <ShowcaseHeader title={t('expiry.title')} description={t('expiry.about')} />
      <Figures
        tiles={board.map(({ band, items }) => ({
          label: t(`band.${band}`),
          value: number(items.length),
        }))}
      />
      <Section title={t('expiry.pro')}>
        <DataTable
          caption={t('expiry.pro')}
          isCaptionHidden
          rows={requests}
          getRowId={(row) => row.id}
          columns={[
            {
              key: 'name',
              header: t('common.name'),
              cell: (row) => (
                <RecordLink to={`people/workers/${row.person.id}`}>
                  {pick(row.person.name, row.person.nameAr)}
                </RecordLink>
              ),
            },
            {
              key: 'document',
              header: t('common.document'),
              cell: (row) => t(`docType.${documentType(facts, row.person, row.document)}`),
            },
            { key: 'status', header: t('common.state'), cell: (row) => t(`pro.${row.status}`) },
            {
              key: 'shared',
              header: t('expiry.shared'),
              cell: (row) => day(row.shared_day, 'office'),
            },
            {
              key: 'due',
              header: t('expiry.due'),
              cell: (row) => (
                <span className="flex flex-wrap items-center gap-2">
                  {day(row.due_day, 'office')}
                  {row.due_day < 0 && row.status !== 'completed' && (
                    <StatusPill tone="danger">{t('expiry.late')}</StatusPill>
                  )}
                </span>
              ),
            },
            {
              key: 'new',
              header: t('expiry.newDate'),
              cell: (row) => (row.new_day === undefined ? '—' : day(row.new_day)),
            },
          ]}
        />
      </Section>
      <Section title={t('expiry.board')}>
        <Register
          caption={t('expiry.board')}
          rows={rows}
          getRowId={(row) => row.id}
          searchText={(row) =>
            `${row.worker.name} ${row.worker.nameAr} ${t(`docType.${row.type}`)}`
          }
          filters={[
            {
              key: 'band',
              label: t('expiry.when'),
              options: board.map(({ band }) => ({ value: band, label: t(`band.${band}`) })),
              valueOf: (row) => row.band,
            },
            {
              key: 'company',
              label: t('common.company'),
              options: [...new Set(rows.map((row) => row.worker.companyId))].map((value) => ({
                value,
                label: companyName(facts, value),
              })),
              valueOf: (row) => row.worker.companyId,
            },
          ]}
          columns={[
            {
              key: 'name',
              header: t('common.name'),
              cell: (row) => (
                <RecordLink to={`people/workers/${row.workerId}`}>
                  {pick(row.worker.name, row.worker.nameAr)}
                </RecordLink>
              ),
              sortBy: (row) => pick(row.worker.name, row.worker.nameAr),
            },
            {
              key: 'company',
              header: t('common.company'),
              cell: (row) => companyName(facts, row.worker.companyId),
            },
            {
              key: 'document',
              header: t('common.document'),
              cell: (row) => t(`docType.${row.type}`),
            },
            {
              key: 'until',
              header: t('common.validUntil'),
              cell: (row) => day(row.day),
              sortBy: (row) => row.day,
            },
            {
              key: 'band',
              header: t('expiry.when'),
              cell: (row) => <StatusPill tone={TONE[row.band]}>{t(`band.${row.band}`)}</StatusPill>,
            },
          ]}
        />
      </Section>
    </div>
  );
}
