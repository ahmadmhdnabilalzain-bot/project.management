import { DataTable } from '../../../components/ui/data-table';
import { Facts, RecordLink, Register, ShowcaseHeader, StatusPill, type BadgeTone } from '../ui';
import type { Equipment } from './data';
import { sitePage, useSite, type Site } from './page';

type CertState = 'valid' | 'expiring' | 'expired';
const TONE: Record<CertState, BadgeTone> = {
  valid: 'success',
  expiring: 'warning',
  expired: 'danger',
};
export const certState = (expiryDay: number): CertState =>
  expiryDay < 0 ? 'expired' : expiryDay <= 30 ? 'expiring' : 'valid';

const hoursOf = (site: Site, id: string) =>
  site.data.daily.reports
    .filter((r) => r.status !== 'drafting')
    .reduce((sum, r) => sum + (r.equipment.find((e) => e.equipment === id)?.hours ?? 0), 0);

function Certificate({ site, item }: { readonly site: Site; readonly item: Equipment }) {
  const state = certState(item.certificate_expiry_day);
  return <StatusPill tone={TONE[state]}>{site.t(`plant.${state}`)}</StatusPill>;
}

function Plant({ site }: { readonly site: Site }) {
  const { t, data, nameIn, nameOf, date, format } = site;
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('plant.title')} description={t('plant.description')} />
      <Register
        caption={t('plant.title')}
        rows={data.daily.equipment}
        getRowId={(e) => e.id}
        searchText={(e) => `${e.tag} ${e.name} ${e.name_ar} ${nameOf(e.owner_company)}`}
        filters={[
          {
            key: 'certificate',
            label: t('plant.certState'),
            options: (['expired', 'expiring', 'valid'] as const).map((value) => ({
              value,
              label: t(`plant.${value}`),
            })),
            valueOf: (e) => certState(e.certificate_expiry_day),
          },
        ]}
        columns={[
          {
            key: 'name',
            header: t('plant.name'),
            cell: (e) => <RecordLink to={`site/plant/${e.id}`}>{nameIn(e)}</RecordLink>,
            sortBy: nameIn,
          },
          {
            key: 'tag',
            header: t('plant.tag'),
            cell: (e) => <bdi>{e.tag}</bdi>,
            sortBy: (e) => e.tag,
          },
          {
            key: 'owner',
            header: t('plant.owner'),
            cell: (e) => <bdi>{nameOf(e.owner_company)}</bdi>,
          },
          {
            key: 'number',
            header: t('plant.certificate'),
            cell: (e) => <bdi>{e.certificate_number}</bdi>,
          },
          {
            key: 'expires',
            header: t('plant.expires'),
            cell: (e) => date(e.certificate_expiry_day),
            sortBy: (e) => e.certificate_expiry_day,
          },
          {
            key: 'certificate',
            header: t('plant.certState'),
            cell: (e) => <Certificate site={site} item={e} />,
          },
          { key: 'state', header: t('plant.state'), cell: (e) => t(`plant.${e.state}`) },
          {
            key: 'hours',
            header: t('plant.usage'),
            align: 'end',
            cell: (e) => format.number(hoursOf(site, e.id)),
            sortBy: (e) => hoursOf(site, e.id),
          },
        ]}
      />
      <p className="text-sm text-text-muted">{t('plant.note')}</p>
    </div>
  );
}

function Item({ site, item }: { readonly site: Site; readonly item: Equipment }) {
  const { t, data, nameIn, nameOf, date, format } = site;
  const days = [...data.daily.reports.filter((r) => r.status !== 'drafting')]
    .reverse()
    .map((report) => ({
      report,
      use: report.equipment.find((e) => e.equipment === item.id),
    }));
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader
        title={nameIn(item)}
        subtitle={<Certificate site={site} item={item} />}
        breadcrumbs={[{ label: t('plant.title') }, { label: item.tag }]}
      />
      <Facts
        facts={[
          { label: t('plant.tag'), value: <bdi>{item.tag}</bdi> },
          { label: t('plant.owner'), value: <bdi>{nameOf(item.owner_company)}</bdi> },
          { label: t('plant.certificate'), value: <bdi>{item.certificate_number}</bdi> },
          { label: t('plant.inspected'), value: date(item.inspected_day) },
          { label: t('plant.expires'), value: date(item.certificate_expiry_day) },
          { label: t('plant.state'), value: t(`plant.${item.state}`) },
        ]}
      />
      <h2 className="text-lg font-medium">{t('plant.usage')}</h2>
      <DataTable
        caption={t('plant.usage')}
        isCaptionHidden
        rows={days}
        getRowId={(d) => d.report.id}
        columns={[
          {
            key: 'report',
            header: t('reports.number'),
            cell: (d) => (
              <RecordLink to={`site/reports/${d.report.id}`}>
                <bdi>{d.report.number}</bdi>
              </RecordLink>
            ),
          },
          { key: 'date', header: t('reports.date'), cell: (d) => date(d.report.day) },
          {
            key: 'state',
            header: t('reports.status'),
            cell: (d) => (d.use?.state === 'worked' ? t('report.worked') : t('report.stoodDown')),
          },
          {
            key: 'hours',
            header: t('report.hoursWorked'),
            align: 'end',
            cell: (d) => format.number(d.use?.hours ?? 0),
          },
        ]}
      />
      <p className="text-sm text-text-muted">{t('plant.note')}</p>
    </div>
  );
}

export const PlantPage = sitePage(({ recordId }) => {
  const site = useSite();
  const item = site.data.daily.equipment.find((e) => e.id === recordId);
  return item ? <Item site={site} item={item} /> : <Plant site={site} />;
});
