import { useMemo } from 'react';
import { Badge, PageHeader } from '../../../components/ui';
import { withNamespace } from '../../../i18n/lazy-namespace';
import { useDocumentTitle } from '../../../shell/use-document-title';
import { type AreaContext, MaterialsContext, useArea } from './context';
import { Gallery } from './gallery';
import { LongLeadBoard } from './long-lead';
import ar from './locales/ar.json';
import en from './locales/en.json';
import { AreaLink, useAreaSearch, type View } from './parts';
import { visibleMaterials } from './rules';
import { SamplePage } from './sample';
import { Deliveries, Register, Stock } from './tables';

const SCREENS: Record<View, () => React.JSX.Element> = {
  samples: Gallery,
  register: Register,
  deliveries: Deliveries,
  stock: Stock,
  longlead: LongLeadBoard,
};

function Screens() {
  const { t, data, viewer } = useArea();
  useDocumentTitle(t('title'));
  const [search] = useAreaSearch();
  const view: View = search.view !== undefined && search.view in SCREENS ? search.view : 'samples';
  // A sample the viewer may not see is as if it were not there.
  const opened = visibleMaterials(data.materials, viewer).find((m) => m.id === search.item);
  const Screen = SCREENS[view];
  return (
    <>
      <PageHeader title={t('title')} actions={<Badge tone="neutral">{t('preview')}</Badge>} />
      <nav
        aria-label={t('views.label')}
        className="mb-4 flex flex-wrap gap-1 border-b border-divider"
      >
        {(Object.keys(SCREENS) as View[]).map((key) => (
          <AreaLink
            key={key}
            isCurrent={key === view}
            to={{ view: key }}
            className={`inline-flex min-h-11 items-center border-b-2 px-3 text-sm font-medium ${
              key === view ? 'border-accent-text text-text' : 'border-transparent text-text-muted'
            }`}
          >
            {t(`views.${key}`)}
          </AreaLink>
        ))}
      </nav>
      {view === 'samples' && opened ? <SamplePage material={opened} /> : <Screen />}
    </>
  );
}

function Area(props: AreaContext) {
  const { data, viewer, nameOf, today } = props;
  const value = useMemo(() => ({ data, viewer, nameOf, today }), [data, viewer, nameOf, today]);
  return (
    <MaterialsContext value={value}>
      <Screens />
    </MaterialsContext>
  );
}

/** The materials area of the showcase. Give it the records, the viewer and names for ids. */
export const MaterialsArea = withNamespace('showcase-materials', { en, ar }, Area);
