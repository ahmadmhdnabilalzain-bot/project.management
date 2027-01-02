/**
 * The programme in the words of a programme file (design programme.md §7.2). Built from an allow
 * list of modelled values, so a file made from it holds nothing a reader of the programme may not
 * see: no cost, resource or rate exists here to leave out.
 */
import { limitsOf, type Programme, type ProgrammeActivity } from '@pm/contracts';
import {
  type CalculatedDates,
  type FileProgramme,
  type FileWarning,
  ScheduleFileError,
  writeMspXml,
  writeXer,
} from '@pm/schedule-files';
import { ProgrammeError } from './programme.errors.js';

export type ProgrammeFileFormat = 'xer' | 'xml';

export interface WbsNodeName {
  readonly id: string;
  readonly parentId: string | null;
  readonly code: string;
  readonly nameEn: string;
}

/** The nodes that hold activities, with every node above them. */
function breakdown(nodes: readonly WbsNodeName[], used: ReadonlySet<string>): FileProgramme['wbs'] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const wanted = new Set<string>();
  for (const id of used) {
    let node = byId.get(id);
    while (node !== undefined && !wanted.has(node.id)) {
      wanted.add(node.id);
      node = node.parentId === null ? undefined : byId.get(node.parentId);
    }
  }
  return nodes
    .filter((node) => wanted.has(node.id))
    .map((node) => ({
      key: node.id,
      parentKey: node.parentId,
      code: node.code,
      name: node.nameEn,
    }));
}

/** Project XML holds one constraint: the primary one (design §3.6). */
const limitsFor = (format: ProgrammeFileFormat, activity: ProgrammeActivity) =>
  limitsOf(
    format === 'xml' ? { ...activity, constraint2Type: null, constraint2Date: null } : activity,
  );

const CODES_NAMED = 200;

/** The codes of the activities whose secondary constraint a file of this format leaves out. */
export const constraintsNotKept = (
  format: ProgrammeFileFormat,
  programme: Programme,
): readonly string[] =>
  format === 'xml'
    ? programme.activities
        .filter((activity) => activity.constraint2Type !== null)
        .map((activity) => activity.code)
        .slice(0, CODES_NAMED)
    : [];

export function toFileProgramme(
  programme: Programme,
  nodes: readonly WbsNodeName[],
  format: ProgrammeFileFormat,
): FileProgramme {
  const used = new Set(programme.activities.map((activity) => activity.wbsNodeId));
  return {
    projectStart: programme.projectStart,
    dataDate: programme.dataDate,
    mustFinishBy: programme.mustFinishBy,
    calendars: programme.calendars.map(({ id, ...calendar }) => ({ key: id, ...calendar })),
    wbs: breakdown(nodes, used),
    activities: programme.activities.map((activity) => ({
      key: activity.id,
      wbsKey: activity.wbsNodeId,
      code: activity.code,
      name: activity.nameEn,
      kind: activity.kind,
      durationDays: activity.durationDays,
      calendarKey: activity.calendarId,
      actualStart: activity.actualStart,
      actualFinish: activity.actualFinish,
      remainingDays: activity.remainingDays,
      ...limitsFor(format, activity),
    })),
    links: programme.links.map((link) => ({
      predecessorKey: link.predecessorId,
      successorKey: link.successorId,
      type: link.type,
      lagDays: link.lagDays,
    })),
    warnings: [],
  };
}

const calculatedOf = (programme: Programme): ReadonlyMap<string, CalculatedDates> =>
  new Map(programme.activities.map((activity) => [activity.id, activity]));

/** A whole file in one format. A programme the format cannot hold is refused, not trimmed. */
export function buildFile(
  format: ProgrammeFileFormat,
  programme: Programme,
  nodes: readonly WbsNodeName[],
): { bytes: Uint8Array; notKept: readonly FileWarning[] } {
  const source = {
    programme: toFileProgramme(programme, nodes, format),
    calculated: calculatedOf(programme),
  };
  try {
    if (format === 'xer') return { bytes: writeXer(source), notKept: [] };
    const { bytes, warnings } = writeMspXml(source);
    return { bytes, notKept: warnings };
  } catch (error) {
    if (!(error instanceof ScheduleFileError) || error.code !== 'FILE_CANNOT_HOLD') throw error;
    throw new ProgrammeError('fileCannotHold', error.message, { cause: error });
  }
}
