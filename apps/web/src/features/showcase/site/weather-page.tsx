import { Card } from '../../../components/ui/card';
import { DataTable } from '../../../components/ui/data-table';
import { ChartSuspense, LazyLineChart } from '../../../components/widgets/lazy-charts';
import { Figures, RecordLink, ShowcaseHeader } from '../ui';
import { useChartSetup } from './chart-setup';
import { conditions, weatherDays } from './model/weather';
import { sitePage, useSite } from './page';

export const WeatherPage = sitePage(() => {
  const site = useSite();
  const { t, data, date, format, noteIn } = site;
  const chart = useChartSetup(site);
  const days = weatherDays(data.weather);
  const reports = new Map(data.daily.reports.map((r) => [r.day, r]));
  const effects = (day: number) =>
    reports.get(day)?.delays.filter((d) => d.cause === 'weather') ?? [];
  const lost = data.daily.reports
    .filter((r) => r.status !== 'drafting')
    .flatMap((r) => r.delays)
    .filter((d) => d.cause === 'weather')
    .reduce((sum, d) => sum + (d.hours ?? 0), 0);
  const value = (key: 'celsius' | 'kmh' | 'metres', n: number) =>
    t(`weather.${key}`, { value: format.number(n) });
  return (
    <div className="flex flex-col gap-5">
      <ShowcaseHeader title={t('weather.title')} description={t('weather.description')} />
      <Figures
        tiles={[
          {
            label: t('weather.windDays'),
            value: format.number(days.filter((d) => d.wind >= 40).length),
          },
          {
            label: t('weather.rainDays'),
            value: format.number(days.filter((d) => d.events.includes('rain')).length),
          },
          { label: t('weather.hoursLost'), value: format.number(lost) },
          {
            label: t('weather.maxTemp'),
            value: value('celsius', Math.max(...days.map((d) => d.temperature))),
          },
        ]}
      />
      <Card>
        <ChartSuspense loadingLabel={t('progress.loading')} aspectRatio={3.2}>
          <LazyLineChart
            {...chart}
            labels={{ ...chart.labels, xAxis: t('weather.date') }}
            // Day and month as figures: a month of daily labels would otherwise run together.
            formatters={{
              ...chart.formatters,
              axisDate: (at: number) =>
                new Intl.DateTimeFormat(format.locale, {
                  day: 'numeric',
                  month: 'numeric',
                  timeZone: 'UTC',
                }).format(at),
            }}
            aspectRatio={3.2}
            caption={t('weather.chart')}
            yLabel={t('weather.temperature')}
            yDomain={[0, 35]}
            series={[
              {
                id: 'temperature',
                label: t('weather.dailyHigh'),
                points: days.map((d) => ({ x: site.isoDay(d.day), y: d.temperature })),
              },
            ]}
          />
        </ChartSuspense>
      </Card>
      <DataTable
        caption={t('weather.title')}
        isCaptionHidden
        rows={[...days].reverse()}
        getRowId={(d) => String(d.day)}
        columns={[
          {
            key: 'date',
            header: t('reports.date'),
            cell: (d) => {
              const report = reports.get(d.day);
              return report && report.status !== 'drafting' ? (
                <RecordLink to={`site/reports/${report.id}`}>{date(d.day)}</RecordLink>
              ) : (
                date(d.day)
              );
            },
          },
          {
            key: 'temp',
            header: t('weather.maxTemp'),
            align: 'end',
            cell: (d) => value('celsius', d.temperature),
          },
          {
            key: 'wind',
            header: t('weather.maxWind'),
            align: 'end',
            cell: (d) => value('kmh', d.wind),
          },
          {
            key: 'sight',
            header: t('weather.visibility'),
            align: 'end',
            cell: (d) => value('metres', d.visibility),
          },
          {
            key: 'events',
            header: t('weather.events'),
            cell: (d) =>
              conditions(d)
                .map((e) => t(`weather.${e}`))
                .join(t('reports.separator')) || t('weather.fair'),
          },
          {
            key: 'effect',
            header: t('weather.effect'),
            cell: (d) => effects(d.day).map(noteIn).join(' ') || t('weather.noEffect'),
          },
        ]}
      />
    </div>
  );
});
