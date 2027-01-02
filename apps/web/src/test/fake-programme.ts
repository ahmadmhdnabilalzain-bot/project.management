import {
  applyProgrammeImportRoute,
  changeProgrammeRoute,
  compareProgrammeVersionRoute,
  createProgrammeImportRoute,
  createProgrammeRoute,
  getLookAheadRoute,
  getWeeklyPlanRoute,
  commitActivityRoute,
  recordCommitmentResultRoute,
  removeCommitmentRoute,
  type WeeklyPlan,
  getProgrammeRoute,
  type LookAhead,
  listAttachmentsRoute,
  listProgrammeImportsRoute,
  listProgrammeNodesRoute,
  listProgrammeVersionsRoute,
  type Programme,
  type ProgrammeActivity,
  type ProgrammeComparison,
  type ProgrammeImport,
  type ProgrammeVersion,
  type RouteContract,
  saveProgrammeVersionRoute,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { refusal } from './fake-api';
import { TEST_PROJECT } from './fake-api';

/** A synthetic programme only. */
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;

export const NODE = { id: id('0d001'), parentId: null, code: 'SUB', nameEn: 'Substructure' };

export function programmeActivity(
  code: string,
  changes: Partial<ProgrammeActivity> = {},
): ProgrammeActivity {
  return {
    id: id(`0a${code.padStart(3, '0')}`),
    wbsNodeId: NODE.id,
    code,
    nameEn: `Work ${code}`,
    nameAr: `عمل ${code}`,
    kind: 'task',
    durationDays: 5,
    calendarId: id('0c001'),
    constraintType: null,
    constraintDate: null,
    constraint2Type: null,
    constraint2Date: null,
    actualStart: null,
    actualFinish: null,
    remainingDays: null,
    responsibleOrgId: null,
    status: 'planned',
    earlyStart: '2027-01-04',
    earlyFinish: '2027-01-08',
    lateStart: '2027-01-04',
    lateFinish: '2027-01-08',
    totalFloatDays: 0,
    freeFloatDays: 0,
    critical: true,
    ...changes,
  };
}

export function programme(changes: Partial<Programme> = {}): Programme {
  const first = programmeActivity('A10');
  const second = programmeActivity('A20', {
    earlyStart: '2027-01-11',
    earlyFinish: '2027-01-12',
    durationDays: 2,
    totalFloatDays: 3,
    critical: false,
  });
  return {
    projectId: TEST_PROJECT.projectId,
    rowVersion: 4,
    isOwnCompanyView: false,
    projectStart: '2027-01-04',
    dataDate: null,
    mustFinishBy: null,
    lagCalendar: 'predecessor',
    projectFinish: '2027-01-12',
    calendars: [
      {
        id: id('0c001'),
        name: 'Site week',
        weekdaysOff: [6, 7],
        holidays: [],
        extraWorkingDays: [],
        hoursPerDay: 8,
      },
    ],
    activities: [first, second],
    links: [{ predecessorId: first.id, successorId: second.id, type: 'FS', lagDays: 1 }],
    ...changes,
  };
}

export const VERSION: ProgrammeVersion = {
  id: id('0e001'),
  number: 1,
  name: 'Tender programme',
  savedAt: '2027-01-02T08:00:00.000Z',
  dataDate: null,
  projectFinish: '2027-01-08',
};

const compared = (
  code: string,
  changes: Partial<ProgrammeComparison['activities'][number]>,
): ProgrammeComparison['activities'][number] => ({
  activityId: id(`0a${code.padStart(3, '0')}`),
  code,
  nameEn: `Work ${code}`,
  nameAr: `عمل ${code}`,
  movement: 'same',
  savedStart: '2027-01-04',
  savedFinish: '2027-01-08',
  start: '2027-01-04',
  finish: '2027-01-08',
  startMovedDays: 0,
  finishMovedDays: 0,
  ...changes,
});

export const COMPARISON: ProgrammeComparison = {
  version: VERSION,
  projectFinish: '2027-01-12',
  activities: [
    compared('A10', {}),
    compared('A20', { movement: 'moved', finish: '2027-01-12', finishMovedDays: 2 }),
    compared('A30', {
      movement: 'added',
      savedStart: null,
      savedFinish: null,
      startMovedDays: null,
      finishMovedDays: null,
    }),
  ],
};

export const LOOK_AHEAD: LookAhead = {
  from: '2027-01-11',
  to: '2027-02-07',
  activities: [
    {
      activityId: id('0a010'),
      code: 'A10',
      nameEn: 'Excavate',
      nameAr: 'حفر',
      start: '2027-01-04',
      finish: '2027-01-08',
      isStarted: true,
      isOverdue: true,
      isCritical: false,
      waitingOn: [],
      isHeldByOthers: false,
      blockers: [],
    },
    {
      activityId: id('0a020'),
      code: 'A20',
      nameEn: 'Blinding',
      nameAr: 'صب النظافة',
      start: '2027-01-11',
      finish: '2027-01-12',
      isStarted: false,
      isOverdue: false,
      isCritical: true,
      isHeldByOthers: false,
      waitingOn: [
        { activityId: id('0a010'), code: 'A10', nameEn: 'Excavate', nameAr: 'حفر', type: 'FS' },
      ],
      blockers: [
        { id: id('0f001'), ref: 'BLK-7', titleEn: 'No access to the basement', titleAr: null },
      ],
    },
  ],
};

const committed = (
  code: string,
  isDone: boolean | null,
  reason: string | null,
): WeeklyPlan['commitments'][number] => ({
  id: id(`0c${code.padStart(3, '0')}`),
  activityId: id(`0a${code.replace('A', '').padStart(3, '0')}`),
  code,
  nameEn: `Work ${code}`,
  nameAr: `عمل ${code}`,
  company: BUILDER,
  note: null,
  isDone,
  reason,
  isRemovable: true,
});

const BUILDER = { orgId: id('0b001'), nameEn: 'Builder LLC', nameAr: 'شركة البناء' };

export const WEEKLY_PLAN: WeeklyPlan = {
  weekStart: '2027-01-11',
  weekEnd: '2027-01-17',
  isOpenForCommitments: true,
  isOpenForResults: true,
  commitments: [
    committed('A10', true, null),
    committed('A20', false, 'No steel'),
    committed('A30', null, null),
  ],
  total: { committed: 3, done: 1, percent: 33 },
  companies: [{ ...BUILDER, committed: 3, done: 1, percent: 33 }],
  contractors: [BUILDER],
};

export interface FakeProgramme {
  readonly weeklyPlan?: WeeklyPlan;
  readonly refuseWeeklyPlan?: Error;
  /** The weekly plan never answers. */
  readonly isWeeklyPlanSlow?: boolean;
  readonly lookAhead?: LookAhead;
  readonly refuseLookAhead?: Error;
  readonly versions?: readonly ProgrammeVersion[];
  readonly comparison?: ProgrammeComparison;
  /** `null`: not started. */
  readonly programme?: Programme | null;
  readonly imports?: readonly ProgrammeImport[];
  /** What opening and applying an import answer, with a file that passes the scan. */
  readonly importResult?: ProgrammeImport;
  /** Headers of every downloaded file. */
  readonly fileHeaders?: Readonly<Record<string, string>>;
  /** What applying answers once the request accepts the losses. */
  readonly discardResult?: ProgrammeImport;
  /** Makes every change fail; reading still works. */
  readonly refuseChanges?: Error;
}

/** The attachment id of a file uploaded to an import. */
export const UPLOADED = 'uploaded';

export function fakeProgramme(server: FakeProgramme = {}) {
  let current = server.programme === undefined ? programme() : server.programme;
  const call = vi.fn((route: RouteContract, options: CallOptions = {}) => {
    const answer = (status: number, data: unknown) => Promise.resolve({ status, data });
    switch (route.operationId) {
      case getProgrammeRoute.operationId:
        return current === null
          ? Promise.reject(refusal(404, 'NOT_FOUND', route.operationId))
          : answer(200, current);
      case listProgrammeNodesRoute.operationId:
        return answer(200, { nodes: [{ ...NODE, nameAr: 'الأساسات' }] });
      case listProgrammeImportsRoute.operationId:
        return answer(200, { imports: server.imports ?? [] });
      case listAttachmentsRoute.operationId:
        return answer(200, { items: [{ id: UPLOADED, status: 'clean' }], nextCursor: null });
      case createProgrammeImportRoute.operationId:
        return answer(200, server.importResult);
      case getLookAheadRoute.operationId:
        return server.refuseLookAhead
          ? Promise.reject(server.refuseLookAhead)
          : answer(200, server.lookAhead ?? LOOK_AHEAD);
      case getWeeklyPlanRoute.operationId:
        if (server.refuseWeeklyPlan) return Promise.reject(server.refuseWeeklyPlan);
        if (server.isWeeklyPlanSlow) return new Promise<never>(() => undefined);
        return answer(200, server.weeklyPlan ?? WEEKLY_PLAN);
      case commitActivityRoute.operationId:
      case recordCommitmentResultRoute.operationId:
      case removeCommitmentRoute.operationId:
        if (server.refuseChanges) return Promise.reject(server.refuseChanges);
        return answer(200, {});
      case listProgrammeVersionsRoute.operationId:
        return answer(200, { versions: server.versions ?? [] });
      case compareProgrammeVersionRoute.operationId:
        return answer(200, server.comparison ?? COMPARISON);
      case saveProgrammeVersionRoute.operationId:
        if (server.refuseChanges) return Promise.reject(server.refuseChanges);
        return answer(201, VERSION);
      case applyProgrammeImportRoute.operationId: {
        const accepted = (options.body as { discardUnmatched?: boolean }).discardUnmatched;
        return answer(200, accepted === true ? server.discardResult : server.importResult);
      }
      case createProgrammeRoute.operationId:
      case changeProgrammeRoute.operationId:
        if (server.refuseChanges) return Promise.reject(server.refuseChanges);
        return answer(route.operationId === createProgrammeRoute.operationId ? 201 : 200, {
          projectId: TEST_PROJECT.projectId,
          rowVersion: (current?.rowVersion ?? 0) + 1,
          projectFinish: null,
        });
      default:
        return Promise.reject(new Error(`The fake programme has no ${route.operationId}.`));
    }
  });
  const file = vi.fn(() =>
    Promise.resolve({ blob: new Blob(['x']), headers: new Headers(server.fileHeaders) }),
  );
  /** What somebody else saves meanwhile. */
  const change = (next: Programme) => {
    current = next;
  };
  return { client: { call, file } as unknown as ApiClient, call, file, change };
}
