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
  constraintType: null,
  constraintDate: null,
  constraint2Type: null,
  constraint2Date: null,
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
  isOwnCompanyView: false,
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

const VERSION = {
  id: id('0e001'),
  number: 1,
  name: 'Tender programme',
  savedAt: '2027-01-02T08:00:00.000Z',
  dataDate: null,
  projectFinish: '2027-03-19',
};

const COMPARISON = {
  version: VERSION,
  projectFinish: PROGRAMME.projectFinish,
  activities: ACTIVITIES.map((item, index) => ({
    activityId: item.id,
    code: item.code,
    nameEn: item.nameEn,
    nameAr: item.nameAr,
    movement: index === 1 ? 'moved' : 'same',
    savedStart: item.earlyStart,
    savedFinish: index === 1 ? '2027-03-19' : item.earlyFinish,
    start: item.earlyStart,
    finish: item.earlyFinish,
    startMovedDays: 0,
    finishMovedDays: index === 1 ? 5 : 0,
  })),
};

const BUILDER = { orgId: id('0b001'), nameEn: 'Gulf Builders LLC', nameAr: 'شركة بناة الخليج' };

const WEEKLY_PLAN = {
  weekStart: '2027-02-15',
  weekEnd: '2027-02-21',
  isOpenForCommitments: true,
  isOpenForResults: true,
  commitments: ACTIVITIES.slice(0, 3).map((item, index) => ({
    id: id(`0c00${index + 1}`),
    activityId: item.id,
    code: item.code,
    nameEn: item.nameEn,
    nameAr: item.nameAr,
    company: BUILDER,
    note: index === 0 ? 'Grid lines A to C' : null,
    isDone: [true, false, null][index],
    reason: index === 1 ? 'Reinforcement delivery arrived late' : null,
    isRemovable: true,
  })),
  total: { committed: 3, done: 1, percent: 33 },
  companies: [{ ...BUILDER, committed: 3, done: 1, percent: 33 }],
  contractors: [BUILDER],
};

const LOOK_AHEAD = {
  from: '2027-02-15',
  to: '2027-03-14',
  activities: ACTIVITIES.slice(0, 2).map((item, index) => ({
    activityId: item.id,
    code: item.code,
    nameEn: item.nameEn,
    nameAr: item.nameAr,
    start: item.earlyStart,
    finish: item.earlyFinish,
    isStarted: index === 0,
    isOverdue: index === 0,
    isCritical: true,
    isHeldByOthers: false,
    waitingOn:
      index === 1
        ? [
            {
              activityId: ACTIVITIES[0]?.id,
              code: ACTIVITIES[0]?.code,
              nameEn: ACTIVITIES[0]?.nameEn,
              nameAr: ACTIVITIES[0]?.nameAr,
              type: 'FS',
            },
          ]
        : [],
    blockers:
      index === 1
        ? [{ id: id('0f001'), ref: 'BLK-7', titleEn: 'No access to the basement', titleAr: null }]
        : [],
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
      if (path === '/look-ahead') return route.fulfill({ json: LOOK_AHEAD });
      if (path === '/weekly-plan') return route.fulfill({ json: WEEKLY_PLAN });
      if (path === '/versions') return route.fulfill({ json: { versions: [VERSION] } });
      if (path.endsWith('/comparison')) return route.fulfill({ json: COMPARISON });
      return route.fulfill({ json: PROGRAMME });
    },
  );
  return state;
}
