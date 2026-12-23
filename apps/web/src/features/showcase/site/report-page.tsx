/** One daily report, laid out as the printed sheet. */
import type { ReactNode } from 'react';
import { Button } from '../../../components/ui/button';
import { RecordLink, ShowcaseHeader, StatusPill } from '../ui';
import { SitePictures } from '../site-pictures';
import type { Report } from './data';
import { weatherDays } from './model/weather';
import type { Site } from './page';
import './print.css';
import { peopleOn, REPORT_TONE, weatherWords } from './reports-page';
import { Sketch } from './sketch';
import { Materials } from './materials';

const cell = 'border-b border-divider px-2 py-1 text-start align-top';
const headCell = `${cell} border-divider-strong text-xs font-medium text-text-muted`;
const figure = `${cell} text-end`;

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="flex break-inside-avoid flex-col gap-1">
      <h2 className="border-b border-ink pb-1 text-sm font-medium">{title}</h2>
      {children}
    </section>
  );
}

function Manpower({ site, report }: { readonly site: Site; readonly report: Report }) {
  const { t, format, nameOf } = site;
  const companies = [...new Set(report.manpower.map((m) => m.company))];
  return (
    <table className="w-full border-collapse text-sm">
      <thead>
        <tr>
          <th scope="col" className={headCell}>
            {t('report.company')}
          </th>
          <th scope="col" className={headCell}>
            {t('report.trade')}
          </th>
          <th scope="col" className={`${headCell} text-end`}>
            {t('report.count')}
          </th>
        </tr>
      </thead>
      <tbody>
        {companies.map((company) => {
          const rows = report.manpower.filter((m) => m.company === company && m.count > 0);
          return rows.map((row, index) => (
            <tr key={`${company}-${row.trade}`}>
              {index === 0 && (
                <th scope="rowgroup" rowSpan={rows.length} className={`${cell} font-medium`}>
                  <bdi>{nameOf(company)}</bdi>
                </th>
              )}
              <td className={cell}>{t(`worker.${row.trade}` as never)}</td>
              <td className={figure}>{format.number(row.count)}</td>
            </tr>
          ));
        })}
        <tr>
          <th scope="row" colSpan={2} className={`${cell} font-medium`}>
            {t('report.total')}
          </th>
          <td className={`${figure} font-medium`}>{format.number(peopleOn(report))}</td>
        </tr>
      </tbody>
    </table>
  );
}

export function ReportPage({ site, report }: { readonly site: Site; readonly report: Report }) {
  const { t, data, date, nameOf, format, language, noteIn, nameIn } = site;
  const weather = weatherDays(data.weather).find((d) => d.day === report.day);
  const reports = data.daily.reports.filter((r) => r.status !== 'drafting');
  const index = reports.indexOf(report);
  const plant = new Map(data.daily.equipment.map((e) => [e.id, e]));
  const activities = new Map(site.activities.map((a) => [a.id, a]));
  const ar = language === 'ar';
  const list = <T,>(items: readonly T[], key: (item: T) => string, line: (item: T) => ReactNode) =>
    items.length === 0 ? (
      <p className="text-sm text-text-muted">{t('report.none')}</p>
    ) : (
      <ul className="flex flex-col text-sm">
        {items.map((item) => (
          <li key={key(item)} className="border-b border-divider py-1">
            {line(item)}
          </li>
        ))}
      </ul>
    );
  const step = (other: Report | undefined, label: string) =>
    other && <RecordLink to={`site/reports/${other.id}`}>{label}</RecordLink>;

  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader
        title={t('report.title', { number: report.number })}
        breadcrumbs={[{ label: t('reports.title') }, { label: report.number }]}
      />
      <div className="flex flex-wrap items-center gap-4 text-sm print:hidden">
        {step(reports[index - 1], t('report.previous'))}
        {step(reports[index + 1], t('report.next'))}
        <Button
          variant="secondary"
          className="ms-auto"
          onClick={() => {
            window.print();
          }}
        >
          {t('report.print')}
        </Button>
      </div>
      <article className="site-sheet mx-auto flex w-full max-w-4xl flex-col gap-5 rounded-card border border-card-line bg-surface p-5 shadow-elev-2 md:p-8">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b-2 border-ink pb-3">
          <div>
            <p className="text-lg font-medium">{t('report.project')}</p>
            <p className="text-sm text-text-muted">
              {t('report.hours', {
                start: data.daily.site_hours.start,
                end: data.daily.site_hours.end,
              })}
            </p>
          </div>
          <div className="flex flex-col items-end gap-1">
            <p className="font-medium">
              <bdi>{report.number}</bdi> · {date(report.day)}
            </p>
            <StatusPill tone={REPORT_TONE[report.status]}>
              {t(`reports.status_${report.status}`)}
            </StatusPill>
          </div>
        </header>
        <dl className="grid gap-3 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-text-muted">{t('reports.weather')}</dt>
            <dd className="font-medium">{weatherWords(site, weather)}</dd>
          </div>
          <div>
            <dt className="text-text-muted">{t('weather.maxWind')}</dt>
            <dd className="font-medium">
              {weather && t('weather.kmh', { value: format.number(weather.wind) })}
            </dd>
          </div>
          <div>
            <dt className="text-text-muted">{t('report.preparedBy')}</dt>
            <dd className="font-medium">
              <bdi>{nameOf(report.prepared_by)}</bdi>
            </dd>
          </div>
          <div>
            <dt className="text-text-muted">{t('report.decidedBy')}</dt>
            <dd className="font-medium">
              {report.decided_by ? <bdi>{nameOf(report.decided_by)}</bdi> : t('report.pending')}
            </dd>
          </div>
        </dl>
        {report.return_note !== null && (
          <p className="rounded-control border border-attention-line bg-attention-tint px-3 py-2 text-sm text-attention">
            <span className="font-medium">{t('report.returnNote')}: </span>
            {ar ? report.return_note_ar : report.return_note}
          </p>
        )}
        <Section title={t('report.delaysTitle')}>
          {list(
            report.delays,
            (d) => d.note,
            (d) => (
              <>
                <span className="font-medium">{t(`cause.${d.cause}`)}</span>. {noteIn(d)}
                {d.hours !== null && (
                  <span className="text-text-muted">
                    {' '}
                    {t('report.hoursLost', { hours: format.number(d.hours) })}
                  </span>
                )}
              </>
            ),
          )}
        </Section>
        <Section title={t('report.work')}>
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr>
                <th scope="col" className={headCell}>
                  {t('report.location')}
                </th>
                <th scope="col" className={headCell}>
                  {t('report.done')}
                </th>
                <th scope="col" className={headCell}>
                  {t('programme.activity')}
                </th>
              </tr>
            </thead>
            <tbody>
              {report.work.map((row) => {
                const activity = activities.get(row.activity);
                return (
                  <tr key={row.activity}>
                    <th scope="row" className={`${cell} whitespace-nowrap font-medium`}>
                      {t(`floor.${row.floor}` as never)}
                    </th>
                    <td className={cell}>{noteIn(row)}</td>
                    <td className={cell}>
                      {activity && (
                        <RecordLink to={`site/programme/${activity.id}`} isWrapping>
                          {nameIn(activity)}
                        </RecordLink>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Section>
        <div className="grid gap-5 lg:grid-cols-2 print:grid-cols-2">
          <Section title={t('report.manpower')}>
            <Manpower site={site} report={report} />
          </Section>
          <Section title={t('report.plant')}>
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr>
                  <th scope="col" className={headCell}>
                    {t('plant.name')}
                  </th>
                  <th scope="col" className={headCell}>
                    {t('reports.status')}
                  </th>
                  <th scope="col" className={`${headCell} text-end`}>
                    {t('report.hoursWorked')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {report.equipment.map((row) => {
                  const item = plant.get(row.equipment);
                  return (
                    <tr key={row.equipment}>
                      <th scope="row" className={`${cell} font-normal`}>
                        {item && (
                          <RecordLink to={`site/plant/${item.id}`}>{nameIn(item)}</RecordLink>
                        )}
                      </th>
                      <td className={cell}>
                        {row.state === 'worked' ? t('report.worked') : t('report.stoodDown')}
                      </td>
                      <td className={figure}>{format.number(row.hours)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Section>
        </div>
        <div className="grid gap-5 lg:grid-cols-2 print:grid-cols-2">
          <Section title={t('report.deliveries')}>
            {list(report.deliveries, (d) => d.note, noteIn)}
          </Section>
          <Section title={t('report.visitors')}>
            {list(
              report.visitors,
              (v) => v.company,
              (v) => (
                <>
                  <span className="font-medium">{ar ? v.role_ar : v.role}</span>,{' '}
                  <bdi>{nameOf(v.company)}</bdi>. {ar ? v.purpose_ar : v.purpose}
                </>
              ),
            )}
          </Section>
        </div>
        <Section title={t('report.safety')}>
          <p className="text-sm">{ar ? report.safety_note_ar : report.safety_note}</p>
        </Section>
        <Materials site={site} report={report} />
        <SitePictures record={report.number} date={date(report.day)} />
        <figure className="flex break-inside-avoid flex-col gap-1">
          <Sketch kind={report.sketch} label={t('report.sketch')} />
          <figcaption className="text-xs text-text-muted">{t('report.sketch')}</figcaption>
        </figure>
      </article>
    </div>
  );
}
