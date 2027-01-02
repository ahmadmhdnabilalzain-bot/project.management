/**
 * A file's content as a programme (design programme.md §7). Every value passes the same contract
 * schema as a typed one, the money guard among them, and a refused one is named by its place.
 */
import {
  type ProgrammeActivityInput,
  programmeActivityInputSchema,
  type ProgrammeCalendar,
  programmeCalendarSchema,
  type ProgrammeImportReport,
  type ProgrammeLink,
  programmeLinkSchema,
  slotsOf,
} from '@pm/contracts';
import type { FileActivity, FileProgramme } from '@pm/schedule-files';
import type { Keeping } from './import.kept.js';
import type { ImportMapping } from './import.mapping.js';
import type { Settings } from './programme.state.js';

export const REPORT_LIMITS = { faults: 100, warnings: 200 } as const;

/** What of the file the programme will not hold. Never cut: a planner decides on these. */
const SKIPPED_CODES: ReadonlySet<string> = new Set(['LINK_SKIPPED', 'ACTIVITY_SKIPPED']);

/** A file's own id, kept to write the file back: plain, short, never free text. */
const FILE_KEY = /^[A-Za-z0-9_-]{1,40}$/;

export interface ProjectNode {
  readonly id: string;
  readonly code: string;
}

export interface Imported {
  readonly settings: Settings;
  readonly calendars: ProgrammeCalendar[];
  readonly activities: ProgrammeActivityInput[];
  readonly links: ProgrammeLink[];
  readonly mapping: Omit<ImportMapping, 'dates'>;
  readonly faults: ProgrammeImportReport['faults'];
  /** Every link and activity of the file that is not taken, each named once. */
  readonly skipped: ProgrammeImportReport['warnings'];
  /** The other notes, as many as a report lists. */
  readonly warnings: ProgrammeImportReport['warnings'];
  readonly warningsLeftOut: number;
}

/** An id or code that may be shown again; anything else of the file is not repeated. */
export const shownRef = (ref: string): string =>
  programmeActivityInputSchema.shape.code.safeParse(ref).success ? ref : '';

interface Issue {
  readonly path: readonly PropertyKey[];
}

export function fromFileProgramme(
  file: FileProgramme,
  nodes: readonly ProjectNode[],
  defaultNodeId: string,
  newId: () => string,
  kept: Keeping = () => undefined,
): Imported {
  const faults: ProgrammeImportReport['faults'] = [];
  const warnings: ProgrammeImportReport['warnings'] = file.warnings.map(({ code, ref }) => ({
    code,
    ref: shownRef(ref),
  }));
  const refuse = (table: string, ref: string, issues: readonly Issue[]): void => {
    for (const issue of issues) {
      faults.push({ table, ref: shownRef(ref), field: String(issue.path[0] ?? '') });
    }
  };
  const keyed = (table: string, key: string): void => {
    if (!FILE_KEY.test(key)) faults.push({ table, ref: '', field: 'id' });
  };

  const calendarIds = new Map<string, string>();
  const calendars = file.calendars.flatMap(({ key, ...calendar }) => {
    keyed('calendar', key);
    const id = newId();
    calendarIds.set(key, id);
    const parsed = programmeCalendarSchema.safeParse({ id, ...calendar });
    if (!parsed.success) refuse('calendar', key, parsed.error.issues);
    return parsed.success ? [parsed.data] : [];
  });

  const nodeOf = matcher(file, nodes);
  const activityIds = new Map<string, string>();
  const placed: ImportMapping['activities'] extends Readonly<Record<string, infer P>>
    ? Record<string, P>
    : never = {};
  const unmatched = new Set<string>();
  const codesSeen = new Set<string>();
  const activities = file.activities.flatMap((activity) => {
    keyed('activity', activity.key);
    // A code names one activity, here and in the database.
    if (codesSeen.has(activity.code)) {
      faults.push({ table: 'activity', ref: shownRef(activity.code), field: 'code' });
    }
    codesSeen.add(activity.code);
    // The same id for the same activity: what points at it stays attached.
    const before = kept(activity);
    const id = before?.id ?? newId();
    activityIds.set(activity.key, id);
    const matched = nodeOf(activity);
    if (matched === undefined) unmatched.add(activity.wbsKey ?? '');
    const nodeId = matched ?? defaultNodeId;
    placed[id] = { key: activity.key, wbsKey: activity.wbsKey, nodeId };
    const { slots, dropped } = slotsOf(activity);
    if (dropped) warnings.push({ code: 'CONSTRAINT_UNSUPPORTED', ref: shownRef(activity.code) });
    const parsed = programmeActivityInputSchema.safeParse({
      ...activityOf(id, nodeId, calendarIds.get(activity.calendarKey), activity),
      ...slots,
      nameAr: before?.nameAr ?? null,
      responsibleOrgId: before?.responsibleOrgId ?? null,
    });
    if (!parsed.success) refuse('activity', activity.key, parsed.error.issues);
    return parsed.success ? [parsed.data] : [];
  });
  const codes = new Map(file.wbs.map((node) => [node.key, node.code]));
  for (const key of unmatched) {
    warnings.push({ code: 'WBS_NOT_MATCHED', ref: shownRef(codes.get(key) ?? '') });
  }

  const links = file.links.flatMap((link) => {
    const parsed = programmeLinkSchema.safeParse({
      predecessorId: activityIds.get(link.predecessorKey),
      successorId: activityIds.get(link.successorKey),
      type: link.type,
      lagDays: link.lagDays,
    });
    if (!parsed.success) refuse('link', link.successorKey, parsed.error.issues);
    return parsed.success ? [parsed.data] : [];
  });

  return {
    settings: {
      projectStart: file.projectStart,
      dataDate: file.dataDate,
      mustFinishBy: file.mustFinishBy,
      lagCalendar: 'predecessor',
    },
    calendars,
    activities,
    links,
    mapping: {
      activities: placed,
      calendars: Object.fromEntries([...calendarIds].map(([key, id]) => [id, key])),
    },
    faults: faults.slice(0, REPORT_LIMITS.faults),
    ...sorted(warnings),
  };
}

function sorted(
  notes: ProgrammeImportReport['warnings'],
): Pick<Imported, 'skipped' | 'warnings' | 'warningsLeftOut'> {
  const skipped = new Map<string, ProgrammeImportReport['warnings'][number]>();
  const others: ProgrammeImportReport['warnings'] = [];
  for (const note of notes) {
    if (SKIPPED_CODES.has(note.code)) skipped.set(`${note.code} ${note.ref}`, note);
    else others.push(note);
  }
  return {
    skipped: [...skipped.values()],
    warnings: others.slice(0, REPORT_LIMITS.warnings),
    warningsLeftOut: Math.max(0, others.length - REPORT_LIMITS.warnings),
  };
}

const activityOf = (
  id: string,
  wbsNodeId: string,
  calendarId: string | undefined,
  activity: FileActivity,
) => ({
  id,
  wbsNodeId,
  code: activity.code,
  nameEn: activity.name,
  kind: activity.kind,
  durationDays: activity.durationDays,
  calendarId,
  actualStart: activity.actualStart,
  actualFinish: activity.actualFinish,
  remainingDays: activity.remainingDays,
});

/**
 * The project node of an activity: the nearest node of the file's breakdown whose code is the code
 * of exactly one node of the project, whatever the capitals.
 */
function matcher(
  file: FileProgramme,
  nodes: readonly ProjectNode[],
): (activity: FileActivity) => string | undefined {
  const byCode = new Map<string, string | null>();
  for (const node of nodes) {
    const code = node.code.toUpperCase();
    byCode.set(code, byCode.has(code) ? null : node.id);
  }
  const tree = new Map(file.wbs.map((node) => [node.key, node]));
  const found = new Map<string, string | undefined>();
  return (activity) => {
    const passed = new Set<string>();
    let key = activity.wbsKey;
    let match: string | undefined;
    while (key !== null && !passed.has(key)) {
      if (found.has(key)) {
        match = found.get(key);
        break;
      }
      passed.add(key);
      const node = tree.get(key);
      match = byCode.get(node?.code.toUpperCase() ?? '') ?? undefined;
      if (match !== undefined) break;
      key = node?.parentKey ?? null;
    }
    // Remembered for every node passed, so that a deep tree is walked once.
    for (const one of passed) found.set(one, match);
    return match;
  };
}
