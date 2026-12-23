import { Button, EmptyState, Select, TextField } from '../../../components/ui';
import type { PageProps } from '../define-area';
import { RecordLink, ShowcaseHeader } from '../ui';
import { useUrlState } from '../ui/url-state';
import { CATEGORIES, MATERIAL_STATUSES } from './model';
import { MaterialPill, Picture } from './parts';
import { visibleMaterials } from './rules';
import { SamplePage } from './sample-page';
import { type Records, useMaterials } from './use-materials';

/** The gallery of samples, or one of them when the address names it. */
export function SamplesPage({ recordId }: PageProps) {
  const records = useMaterials();
  const { viewer, materials } = records;
  if (!viewer) return null;
  // A sample the viewer may not see is as if it were not there.
  const opened = visibleMaterials(materials, viewer).find((m) => m.id === recordId);
  if (opened) return <SamplePage material={opened} records={records} />;
  return <Gallery records={records} />;
}

function Gallery({ records }: { readonly records: Records }) {
  const { t, nameIn, viewer, materials } = records;
  const [state, change] = useUrlState();
  const visible = viewer ? visibleMaterials(materials, viewer) : [];
  const { q = '', category = '', status = '' } = state;
  const needle = q.trim().toLocaleLowerCase();
  const rows = visible.filter(
    (m) =>
      (category === '' || m.category === category) &&
      (status === '' || m.status === status) &&
      [m.ref, m.maker, m.record?.number, nameIn(m)].join(' ').toLocaleLowerCase().includes(needle),
  );
  const present = new Set(visible.map((m) => m.status));
  const all = { value: '', label: t('filter.all') };
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('pages.samples')} />
      <div className="flex flex-wrap items-end gap-3">
        <TextField
          type="search"
          label={t('filter.search')}
          value={q}
          onChange={(event) => {
            change({ q: event.target.value });
          }}
          className="w-full sm:w-64"
        />
        <Select
          label={t('filter.category')}
          value={category}
          onChange={(event) => {
            change({ category: event.target.value });
          }}
          className="w-full sm:w-52"
          options={[all, ...CATEGORIES.map((v) => ({ value: v, label: t(`category.${v}`) }))]}
        />
        <Select
          label={t('filter.status')}
          value={status}
          onChange={(event) => {
            change({ status: event.target.value });
          }}
          className="w-full sm:w-52"
          options={[
            all,
            ...MATERIAL_STATUSES.filter((v) => present.has(v)).map((v) => ({
              value: v,
              label: t(`status.${v}`),
            })),
          ]}
        />
      </div>
      {rows.length === 0 ? (
        <EmptyState
          headingLevel={2}
          title={t('filter.none')}
          action={
            <Button
              variant="secondary"
              onClick={() => {
                change({ q: '', category: '', status: '' });
              }}
            >
              {t('filter.clear')}
            </Button>
          }
        />
      ) : (
        <>
          <p role="status" className="text-sm text-text-muted">
            {t('count', { count: rows.length })}
          </p>
          <ul className="grid gap-x-4 gap-y-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {rows.map((m) => (
              <li key={m.id} className="flex flex-col items-start gap-1.5">
                <Picture name={m.picture} alt="" />
                <RecordLink to={`materials/samples/${m.id}`}>
                  <bdi>{nameIn(m)}</bdi>
                </RecordLink>
                <p className="text-sm text-text-muted">
                  <bdi>{m.ref}</bdi> · <bdi>{m.maker}</bdi>
                </p>
                <MaterialPill status={m.status} t={t} />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
