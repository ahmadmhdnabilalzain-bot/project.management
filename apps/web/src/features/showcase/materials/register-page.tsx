import { Register, ShowcaseHeader } from '../ui';
import { CATEGORIES, MATERIAL_STATUSES } from './model';
import { MaterialName, MaterialPill, SubmittalLink } from './parts';
import { mayOpenSubmittal, visibleMaterials } from './rules';
import { useMaterials } from './use-materials';

export function RegisterPage() {
  const records = useMaterials();
  const { t, viewer, materials, nameOf, nameIn, date, pick } = records;
  if (!viewer) return null;
  const rows = visibleMaterials(materials, viewer);
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('pages.register')} />
      <Register
        caption={t('pages.register')}
        rows={rows}
        getRowId={(m) => m.id}
        searchText={(m) =>
          `${m.ref} ${nameIn(m)} ${m.maker} ${m.spec_section} ${m.record?.number ?? ''}`
        }
        filters={[
          {
            key: 'category',
            label: t('filter.category'),
            options: CATEGORIES.map((value) => ({ value, label: t(`category.${value}`) })),
            valueOf: (m) => m.category,
          },
          {
            key: 'status',
            label: t('filter.status'),
            options: MATERIAL_STATUSES.filter((s) => rows.some((m) => m.status === s)).map(
              (value) => ({ value, label: t(`status.${value}`) }),
            ),
            valueOf: (m) => m.status,
          },
        ]}
        columns={[
          {
            key: 'ref',
            header: t('field.ref'),
            cell: (m) => <bdi className="whitespace-nowrap">{m.ref}</bdi>,
            sortBy: (m) => m.ref,
          },
          {
            key: 'name',
            header: t('field.material'),
            cell: (m) => (
              <div className="min-w-40">
                <MaterialName id={m.id} records={records} />
              </div>
            ),
            sortBy: (m) => nameIn(m),
          },
          { key: 'maker', header: t('field.maker'), cell: (m) => <bdi>{m.maker}</bdi> },
          {
            key: 'spec',
            header: t('field.spec'),
            cell: (m) => <bdi className="whitespace-nowrap">{m.spec_section}</bdi>,
            sortBy: (m) => m.spec_section,
          },
          {
            key: 'status',
            header: t('field.status'),
            cell: (m) => (
              <span className="flex flex-col items-start gap-1">
                <MaterialPill status={m.status} t={t} />
                {m.open_choice && (
                  <span className="text-xs text-text-muted">
                    {pick(m.open_choice, m.open_choice_ar ?? m.open_choice)}
                  </span>
                )}
              </span>
            ),
          },
          {
            key: 'by',
            header: t('field.responsible'),
            cell: (m) => <bdi>{nameOf(m.responsible_company)}</bdi>,
          },
          {
            key: 'submittal',
            header: t('field.submittal'),
            cell: (m) =>
              m.record ? (
                <SubmittalLink record={m.record} isOpen={mayOpenSubmittal(m, m.record, viewer)} />
              ) : (
                '–'
              ),
            sortBy: (m) => m.record?.number ?? '',
          },
          {
            key: 'decided',
            header: t('field.decided'),
            cell: (m) =>
              m.record?.answered_date === undefined ? (
                '–'
              ) : (
                <span className="whitespace-nowrap">{date(m.record.answered_date)}</span>
              ),
            sortBy: (m) => m.record?.answered_date ?? '',
          },
        ]}
      />
    </div>
  );
}
