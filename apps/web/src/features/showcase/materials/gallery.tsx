import { Button, EmptyState, Select, TextField } from '../../../components/ui';
import { useArea } from './context';
import { CATEGORIES, MATERIAL_STATUSES, type Material } from './model';
import { AreaLink, type AreaSearch, Picture, StatusPill, useAreaSearch } from './parts';
import { visibleMaterials } from './rules';

/** The samples and the register share what is filtered; only the way it is shown differs. */
export function useFiltered(): { rows: Material[]; search: AreaSearch } {
  const { data, viewer, nameIn } = useArea();
  const [search] = useAreaSearch();
  const needle = (search.q ?? '').trim().toLowerCase();
  const rows = visibleMaterials(data.materials, viewer).filter(
    (material) =>
      (search.category === undefined || material.category === search.category) &&
      (search.status === undefined || material.status === search.status) &&
      [material.ref, material.maker, material.submittal_no, nameIn(material)]
        .join(' ')
        .toLowerCase()
        .includes(needle),
  );
  return { rows, search };
}

export function Filters() {
  const { t, data, viewer } = useArea();
  const [search, go] = useAreaSearch();
  const present = new Set(visibleMaterials(data.materials, viewer).map((m) => m.status));
  const set = (key: 'category' | 'status' | 'q', value: string) => {
    const next = Object.entries({ ...search, [key]: value }).filter(([, text]) => text !== '');
    go(Object.fromEntries(next));
  };
  return (
    <div className="mb-4 flex flex-wrap items-end gap-3">
      <TextField
        label={t('filter.search')}
        type="search"
        value={search.q ?? ''}
        onChange={(event) => {
          set('q', event.target.value);
        }}
        className="min-w-56 flex-1"
      />
      <Select
        label={t('filter.category')}
        placeholder={t('filter.all')}
        value={search.category ?? ''}
        onChange={(event) => {
          set('category', event.target.value);
        }}
        options={CATEGORIES.map((value) => ({ value, label: t(`category.${value}`) }))}
      />
      <Select
        label={t('filter.status')}
        placeholder={t('filter.all')}
        value={search.status ?? ''}
        onChange={(event) => {
          set('status', event.target.value);
        }}
        options={MATERIAL_STATUSES.filter((status) => present.has(status)).map((value) => ({
          value,
          label: t(`status.${value}`),
        }))}
      />
    </div>
  );
}

export function NoMatch() {
  const { t } = useArea();
  const [search, go] = useAreaSearch();
  return (
    <EmptyState
      headingLevel={2}
      title={t('filter.none')}
      action={
        <Button
          variant="secondary"
          onClick={() => {
            go(search.view === undefined ? {} : { view: search.view });
          }}
        >
          {t('filter.clear')}
        </Button>
      }
    />
  );
}

export function Gallery() {
  const { t, nameIn } = useArea();
  const { rows } = useFiltered();
  return (
    <>
      <Filters />
      {rows.length === 0 ? (
        <NoMatch />
      ) : (
        <>
          <p role="status" className="mb-3 text-sm text-text-muted">
            {t('count', { count: rows.length })}
          </p>
          <ul className="grid gap-x-4 gap-y-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {rows.map((material) => (
              <li key={material.id} className="flex flex-col gap-2">
                <Picture name={material.picture} alt="" />
                <AreaLink to={{ view: 'samples', item: material.id }}>
                  <bdi>{nameIn(material)}</bdi>
                </AreaLink>
                <p className="text-sm text-text-muted">
                  <bdi>{material.ref}</bdi> · <bdi>{material.maker}</bdi>
                </p>
                <p>
                  <StatusPill status={material.status} />
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
