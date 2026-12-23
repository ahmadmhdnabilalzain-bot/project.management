import { Register, RecordLink, ShowcaseHeader, StatusPill, type BadgeTone } from '../ui';
import type { Report } from './data';
import { conditions, weatherDays, type WeatherDay } from './model/weather';
import { sitePage, useSite, type Site } from './page';
import { ReportPage } from './report-page';

export const REPORT_TONE: Record<Report['status'], BadgeTone> = {
  drafting: 'neutral',
  approved: 'success',
  submitted: 'info',
  returned: 'warning',
};

export const peopleOn = (report: Report) => report.manpower.reduce((sum, m) => sum + m.count, 0);

export function weatherWords(site: Site, day: WeatherDay | undefined): string {
  if (!day) return '';
  const events = conditions(day)
    .map((e) => site.t(`weather.${e}`))
    .join(site.t('reports.separator'));
  return `${site.t('weather.celsius', { value: site.format.number(day.temperature) })} · ${events || site.t('weather.fair')}`;
}

function Reports({ site }: { readonly site: Site }) {
  const { t, data, date, format } = site;
  const weather = new Map(weatherDays(data.weather).map((d) => [d.day, d]));
  const rows = [...data.daily.reports].reverse();
  const statuses = ['drafting', 'submitted', 'returned', 'approved'] as const;
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('reports.title')} description={t('reports.description')} />
      <Register
        caption={t('reports.title')}
        rows={rows}
        getRowId={(r) => r.id}
        searchText={(r) =>
          `${r.number} ${r.date} ${r.work.map((w) => `${w.note} ${w.note_ar}`).join(' ')} ${r.delays.map((d) => `${d.note} ${d.note_ar}`).join(' ')}`
        }
        filters={[
          {
            key: 'status',
            label: t('reports.status'),
            options: statuses.map((value) => ({ value, label: t(`reports.status_${value}`) })),
            valueOf: (r) => r.status,
          },
          {
            key: 'cause',
            label: t('reports.delays'),
            options: (['weather', 'material', 'inspection', 'design', 'access'] as const).map(
              (value) => ({ value, label: t(`cause.${value}`) }),
            ),
            // The first cause a filter asks about; a report with several shows under each.
            valueOf: (r) => r.delays[0]?.cause ?? '',
          },
        ]}
        columns={[
          {
            key: 'number',
            header: t('reports.number'),
            cell: (r) =>
              r.status === 'drafting' ? (
                <bdi>{r.number}</bdi>
              ) : (
                <RecordLink to={`site/reports/${r.id}`}>
                  <bdi>{r.number}</bdi>
                </RecordLink>
              ),
            sortBy: (r) => r.number,
          },
          {
            key: 'date',
            header: t('reports.date'),
            cell: (r) => date(r.day),
            sortBy: (r) => r.day,
          },
          {
            key: 'status',
            header: t('reports.status'),
            cell: (r) => (
              <StatusPill tone={REPORT_TONE[r.status]}>
                {t(`reports.status_${r.status}`)}
              </StatusPill>
            ),
          },
          {
            key: 'people',
            header: t('reports.people'),
            align: 'end',
            cell: (r) => (r.status === 'drafting' ? '' : format.number(peopleOn(r))),
            sortBy: peopleOn,
          },
          {
            key: 'weather',
            header: t('reports.weather'),
            cell: (r) => weatherWords(site, weather.get(r.day)),
          },
          {
            key: 'delays',
            header: t('reports.delays'),
            cell: (r) =>
              r.status === 'drafting'
                ? ''
                : r.delays.length === 0
                  ? t('reports.noDelay')
                  : [...new Set(r.delays.map((d) => t(`cause.${d.cause}`)))].join(
                      t('reports.separator'),
                    ),
          },
        ]}
      />
    </div>
  );
}

export const ReportsPage = sitePage(({ recordId }) => {
  const site = useSite();
  const report = site.data.daily.reports.find((r) => r.id === recordId && r.status !== 'drafting');
  return report ? <ReportPage site={site} report={report} /> : <Reports site={site} />;
});
