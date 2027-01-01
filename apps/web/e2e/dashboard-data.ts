import { type Page } from '@playwright/test';
import { PROJECT } from './support';

const card = (id: string, en: string, ar: string, status: 'ready' | 'not_built') => ({
  id,
  version: 2,
  class: 'list',
  title: { en, ar },
  status,
});

const WIDGETS = [
  card('W01', 'My Work', 'أعمالي', 'ready'),
  card('W02', 'Ball in court', 'الطرف المسؤول عن الإجراء التالي', 'ready'),
  card('W06', 'Submittals status', 'حالة طلبات الاعتماد', 'ready'),
  card('W05', 'Open RFIs', 'طلبات المعلومات المفتوحة', 'ready'),
  card('W32', 'Waiting for your approval', 'بانتظار اعتمادكم', 'ready'),
  card('W27', 'Drawing register status', 'حالة سجل المخططات', 'ready'),
  card('W22', 'Meetings and actions', 'الاجتماعات والإجراءات', 'not_built'),
];

const row = (number: number, title: string, dueAt: string | null, overdue = false) => ({
  recordId: `0190c7a1-0000-7000-8000-${String(number).padStart(12, '0')}`,
  recordType: 'submittal',
  kind: 'consultantReview',
  typeLabel: 'Submittal',
  reference: `MT1-MAS-${String(number).padStart(4, '0')}`,
  title,
  status: 'in_review',
  dueAt,
  overdue,
  link: `/projects/${PROJECT.projectId}/document-control/submittals/0190c7a1-0000-7000-8000-${String(number).padStart(12, '0')}`,
});

type Row = ReturnType<typeof row> & { holders?: string[]; people?: string[]; since?: string };

const LISTS: Record<string, { items: Row[]; hasMore: boolean }> = {
  W01: {
    items: [
      row(1, 'Lobby floor stone', '2000-01-01T06:00:00.000000Z', true),
      row(2, 'Curtain wall mock-up', '2099-01-01T06:00:00.000000Z'),
    ],
    hasMore: true,
  },
  W02: {
    items: [
      {
        ...row(3, 'Chilled water pipe supports', null),
        holders: ['Gulf Design Consultants'],
        people: [],
        since: '2026-12-10T06:00:00.000000Z',
      },
    ],
    hasMore: false,
  },
};

const figures = (value: number, entries: Record<string, number>) => ({
  value,
  figures: Object.entries(entries).map(([key, each]) => ({ key, value: each })),
});

const ANSWERS: Record<string, unknown> = {
  ...LISTS,
  W05: figures(7, { awaitingAnswer: 4, clarification: 1, answered: 2, overdue: 2 }),
  W06: figures(12, { sentBack: 3, approved: 41, reviewLate: 0 }),
  W27: figures(1284, { published: 1102, inProgress: 96 }),
  W32: LISTS['W01'],
};

/** Answers the dashboard's routes. Call it after `signIn`: the later route wins. */
export async function serveDashboard(page: Page): Promise<void> {
  const base = `/api/v1/projects/${PROJECT.projectId}`;
  await page.route(
    (url) =>
      url.pathname.startsWith(`${base}/dashboards/`) || url.pathname.startsWith(`${base}/widgets/`),
    (route) => {
      const path = new URL(route.request().url()).pathname.slice(base.length);
      if (path === '/dashboards/default') return route.fulfill({ json: { widgets: WIDGETS } });
      const widgetId = path.split('/')[2] ?? '';
      return route.fulfill({
        json: {
          widgetId,
          widgetVersion: 2,
          status: 'ready',
          data: ANSWERS[widgetId],
          meta: { source: 'live', computedAt: '2026-12-22T10:00:00.000Z', durationMs: 4 },
        },
      });
    },
  );
}
