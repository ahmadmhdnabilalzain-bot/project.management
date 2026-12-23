/** One calendar of the project: what comes in the next weeks, from every area. */
import { withNamespace } from '../../../i18n/lazy-namespace';
import type { PageProps } from '../define-area';
import { Register, RecordLink, ShowcaseHeader, StatusPill } from '../ui';
import { useViewer } from '../viewer';
import { useWords } from './common';
import {
  useCalendarData,
  useDecisions,
  useOperations,
  usePermits,
  useStaffDocuments,
} from './data';
import { communicationStrings } from './locales';
import { seesDecision, seesTender } from './model';

const WINDOW_DAYS = 45;
const KINDS = ['meeting', 'inspection', 'delivery', 'decision', 'expiry', 'tender'] as const;

interface Entry {
  readonly id: string;
  readonly day: number;
  readonly kind: (typeof KINDS)[number];
  readonly title: string;
  readonly to?: string;
}

function useEntries(): readonly Entry[] {
  const { t, pick, companyOfPerson, format } = useWords();
  const viewer = useViewer();
  const { meetings, inspections, deliveries } = useOperations();
  const coordination = useCalendarData();
  const decisions = useDecisions();
  const { permits } = usePermits();
  const { staff_documents: documents } = useStaffDocuments();
  if (!viewer) return [];

  const attends = (attendees: readonly string[]) =>
    attendees.some((id) => companyOfPerson(id) === viewer.companyId);
  // One line a week, counts only: whose document it is stays with the employer.
  const expiring = new Map<number, { day: number; count: number }>();
  for (const { expiry_day: day } of documents) {
    if (day === null || day < 0 || day > WINDOW_DAYS) continue;
    const week = Math.floor(day / 7);
    const known = expiring.get(week);
    expiring.set(week, { day: Math.min(day, known?.day ?? day), count: (known?.count ?? 0) + 1 });
  }

  const entries: Entry[] = [
    ...[...meetings, ...coordination.meetings]
      .filter((m) => m.status === 'scheduled' && attends(m.attendees))
      .map((m) => ({
        id: m.id,
        day: m.scheduled_day,
        kind: 'meeting' as const,
        title: pick(m.title, m.title_ar),
        ...(meetings.some((each) => each.id === m.id)
          ? { to: `communication/minutes/${m.id}` }
          : {}),
      })),
    ...inspections.flatMap((i) =>
      i.status === 'scheduled' && i.scheduled_day !== null
        ? [
            {
              id: i.id,
              day: i.scheduled_day,
              kind: 'inspection' as const,
              title: `${i.number} · ${i.title}`,
              to: `quality-safety/${i.id.startsWith('mir-') ? 'material-inspections' : 'inspections'}/${i.id}`,
            },
          ]
        : [],
    ),
    ...deliveries
      .filter((d) => d.received_day === null)
      .map((d) => ({
        id: d.id,
        day: d.expected_day,
        kind: 'delivery' as const,
        title: d.material,
        to: 'materials/deliveries',
      })),
    ...decisions
      .filter((d) => d.status === 'open' && seesDecision(viewer, d))
      .map((d) => ({
        id: d.id,
        day: d.due_day,
        kind: 'decision' as const,
        title: pick(d.title, d.title_ar),
        to: `communication/decisions/${d.id}`,
      })),
    ...permits.flatMap((p) =>
      p.expiry_day === null
        ? []
        : [
            {
              id: p.id,
              day: p.expiry_day,
              kind: 'expiry' as const,
              title: `${p.number} · ${p.title}`,
            },
          ],
    ),
    ...[...expiring].map(([week, e]) => ({
      id: `staff-${String(week)}`,
      day: e.day,
      kind: 'expiry' as const,
      title: t('staffExpiring', { number: format.number(e.count) }),
    })),
    ...coordination.open_tenders
      .filter((tender) => seesTender(viewer, tender))
      .flatMap((tender) => [
        {
          id: `${tender.id}-q`,
          day: tender.clarification_deadline_day,
          kind: 'tender' as const,
          title: t('clarifications', { title: tender.title }),
        },
        {
          id: `${tender.id}-b`,
          day: tender.bid_deadline_day,
          kind: 'tender' as const,
          title: t('bids', { title: tender.title }),
        },
      ]),
  ];
  // What is late stays in view for two weeks.
  return entries.filter((e) => e.day >= -14 && e.day <= WINDOW_DAYS).sort((a, b) => a.day - b.day);
}

function Page(_props: PageProps) {
  const { t, day, weekday } = useWords();
  const entries = useEntries();
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('calendar')} description={t('calendarHint')} />
      <Register
        caption={t('calendar')}
        rows={entries}
        getRowId={(e) => e.id}
        searchText={(e) => e.title}
        filters={[
          {
            key: 'kind',
            label: t('kind'),
            options: KINDS.map((k) => ({ value: k, label: t(`entry.${k}`) })),
            valueOf: (e) => e.kind,
          },
        ]}
        columns={[
          {
            key: 'day',
            header: t('date'),
            cell: (e) => (
              <span className="flex flex-wrap items-center gap-2 whitespace-nowrap">
                {`${weekday(e.day)} ${day(e.day)}`}
                {e.day === 0 && <StatusPill tone="info">{t('today')}</StatusPill>}
                {e.day < 0 && <StatusPill tone="danger">{t('late')}</StatusPill>}
              </span>
            ),
            sortBy: (e) => e.day,
          },
          { key: 'kind', header: t('kind'), cell: (e) => t(`entry.${e.kind}`) },
          {
            key: 'title',
            header: t('subject'),
            cell: (e) => (e.to ? <RecordLink to={e.to}>{e.title}</RecordLink> : e.title),
          },
        ]}
      />
    </div>
  );
}

export const CalendarPage = withNamespace('showcase-communication', communicationStrings, Page);
