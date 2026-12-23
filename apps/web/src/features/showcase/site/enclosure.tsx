/** Why the building enclosure is late, who holds it and the way back, on the progress page. */
import { Card } from '../../../components/ui/card';
import { uaeToday } from '../seed';
import { workingDayFrom } from '../working-days';
import type { Site } from './page';

export function Enclosure({ site }: { readonly site: Site }) {
  const { t, data, date, nameOf, format } = site;
  const milestone = data.project.milestones.find((m) => m.id === 'ms-enclosure');
  const delivery = data.deliveries.find((d) => d.id === 'dl-003');
  const task = data.tasks.find((x) => x.id === 'tsk-011');
  if (!milestone || !delivery || !task) return null;
  const late = milestone.forecast_day - milestone.baseline_day;
  const on = (day: number) => date(workingDayFrom(day, uaeToday(), true));
  const rows = [
    ['cause', t('enclosure.causeText', { date: on(delivery.expected_day) })],
    ['days', t('enclosure.daysText', { count: late, days: format.number(late) })],
    ['owner', nameOf(delivery.holder_company)],
    ['back', t('enclosure.backText', { date: on(task.due_day) })],
  ] as const;
  return (
    <Card title={t('enclosure.title')}>
      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[max-content_minmax(0,1fr)]">
        {rows.map(([key, value]) => (
          <div key={key} className="contents">
            <dt className="text-text-muted">{t(`enclosure.${key}`)}</dt>
            <dd>
              <bdi className={key === 'owner' ? 'font-medium' : undefined}>{value}</bdi>
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
