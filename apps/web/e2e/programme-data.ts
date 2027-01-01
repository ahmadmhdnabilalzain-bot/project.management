/** A synthetic programme of three activities, served at the network edge. */
import type { Page, Route } from '@playwright/test';
import { PROJECT } from './support';

const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;
const NODE = { id: id('0d001'), parentId: null, code: 'SUB', nameEn: 'Substructure' };
const CALENDAR = id('0c001');

const activity = (
  code: string,
  nameEn: string,
  nameAr: string,
  from: string,
  to: string,
  float: number,
) => ({
  id: id(`0a${code.padStart(3, '0')}`),
  wbsNodeId: NODE.id,
  code,
  nameEn,
  nameAr,
  kind: 'task',
  durationDays: 10,
  calendarId: CALENDAR,
  startNoEarlierThan: null,
  startNoLaterThan: null,
  finishNoEarlierThan: null,
  finishNoLaterThan: null,
  actualStart: null,
  actualFinish: null,
  remainingDays: null,
  responsibleOrgId: null,
  status: 'planned',
  earlyStart: from,
  earlyFinish: to,
  lateStart: from,
  lateFinish: to,
  totalFloatDays: float,
  freeFloatDays: float,
  critical: float === 0,
});

const ACTIVITIES = [
  activity('A10', 'Piling', 'أعمال الخوازيق', '2027-01-04', '2027-02-12', 0),
  activity('A20', 'Pile caps and ground beams', 'قبعات الخوازيق', '2027-02-15', '2027-03-26', 0),
  activity('A30', 'Underground drainage', 'الصرف تحت الأرض', '2027-02-15', '2027-03-05', 15),
];

const [first, second, third] = ACTIVITIES;

const PROGRAMME = {
  projectId: PROJECT.projectId,
  rowVersion: 4,
  projectStart: '2027-01-04',
  dataDate: null,
  mustFinishBy: null,
  lagCalendar: 'predecessor',
  projectFinish: '2027-03-26',
  calendars: [
    {
      id: CALENDAR,
      name: 'Site week',
      weekdaysOff: [6, 7],
      holidays: [],
      extraWorkingDays: [],
      hoursPerDay: 8,
    },
  ],
  activities: ACTIVITIES,
  links: [second, third].map((next) => ({
    predecessorId: first?.id,
    successorId: next?.id,
    type: 'FS',
    lagDays: 0,
  })),
};

export async function programmeServer(page: Page) {
  const state = { changes: [] as unknown[] };
  const base = `/api/v1/projects/${PROJECT.projectId}/programme`;
  await page.route(
    (url) => url.pathname.startsWith(base),
    async (route: Route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.slice(base.length);
      if (request.method() !== 'GET') {
        state.changes.push(request.postDataJSON());
        return route.fulfill({
          json: { projectId: PROJECT.projectId, rowVersion: 5, projectFinish: null },
        });
      }
      if (path === '/nodes') {
        return route.fulfill({ json: { nodes: [{ ...NODE, nameAr: 'الأساسات' }] } });
      }
      if (path === '/imports') return route.fulfill({ json: { imports: [] } });
      return route.fulfill({ json: PROGRAMME });
    },
  );
  return state;
}
