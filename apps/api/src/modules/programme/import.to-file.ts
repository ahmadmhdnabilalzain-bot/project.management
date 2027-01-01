/**
 * The programme in the ids of the file it came from, so that the writer finds what changed. The
 * reverse of `import.from-file.ts`.
 */
import { type DateLimits, type Programme, slotsOf } from '@pm/contracts';
import type { CalculatedDates, FileProgramme } from '@pm/schedule-files';
import { datesOf, type ImportMapping } from './import.mapping.js';
import { type ProgrammeFileFormat, toFileProgramme, type WbsNodeName } from './programme.file.js';

export function toImportedProgramme(
  programme: Programme,
  nodes: readonly WbsNodeName[],
  mapping: ImportMapping,
  original: Pick<FileProgramme, 'wbs' | 'activities'>,
  format: ProgrammeFileFormat,
): { programme: FileProgramme; calculated: ReadonlyMap<string, CalculatedDates> } {
  const built = toFileProgramme(programme, nodes, format);
  const constraintsOf = unchangedConstraints(programme, original.activities);
  const activityKey = (id: string): string => mapping.activities[id]?.key ?? id;
  const calendarKey = (id: string): string => mapping.calendars[id] ?? id;

  // A node the activity had at the import stays the file's own; a moved or new one is added.
  const moved = new Set<string>();
  const wbsKey = (id: string, nodeId: string): string | null => {
    const was = mapping.activities[id];
    if (was?.nodeId === nodeId) return was.wbsKey;
    moved.add(nodeId);
    return nodeId;
  };
  const activities = built.activities.map((activity) => ({
    ...activity,
    ...constraintsOf(activityKey(activity.key), activity.key),
    key: activityKey(activity.key),
    wbsKey: wbsKey(activity.key, activity.wbsKey ?? ''),
    calendarKey: calendarKey(activity.calendarKey),
  }));

  return {
    programme: {
      ...built,
      calendars: built.calendars.map((calendar) => ({
        ...calendar,
        key: calendarKey(calendar.key),
      })),
      wbs: [...original.wbs, ...branchesOf(built.wbs, moved)],
      activities,
      links: built.links.map((link) => ({
        ...link,
        predecessorKey: activityKey(link.predecessorKey),
        successorKey: activityKey(link.successorKey),
      })),
    },
    calculated: new Map(
      programme.activities
        .filter((activity) => mapping.dates[activity.id] !== datesOf(activity))
        .map((activity) => [activityKey(activity.id), activity]),
    ),
  };
}

/**
 * The file's own limits for an activity whose constraints are still what the import made of them:
 * the import may have dropped one, and writing that back would take it out of the file.
 */
function unchangedConstraints(
  programme: Programme,
  original: FileProgramme['activities'],
): (key: string, id: string) => Partial<DateLimits> {
  const was = new Map(original.map((activity) => [activity.key, activity]));
  const now = new Map(programme.activities.map((activity) => [activity.id, activity]));
  return (key, id) => {
    const before = was.get(key);
    const after = now.get(id);
    if (before === undefined || after === undefined) return {};
    const imported = slotsOf(before).slots;
    const same = (Object.keys(imported) as (keyof typeof imported)[]).every(
      (slot) => imported[slot] === after[slot],
    );
    if (!same) return {};
    const { startNoEarlierThan, startNoLaterThan, finishNoEarlierThan, finishNoLaterThan } = before;
    return { startNoEarlierThan, startNoLaterThan, finishNoEarlierThan, finishNoLaterThan };
  };
}

/** The wanted nodes with the nodes above them. */
function branchesOf(wbs: FileProgramme['wbs'], wanted: ReadonlySet<string>): FileProgramme['wbs'] {
  const byKey = new Map(wbs.map((node) => [node.key, node]));
  const kept = new Set<string>();
  for (const key of wanted) {
    let node = byKey.get(key);
    while (node !== undefined && !kept.has(node.key)) {
      kept.add(node.key);
      node = node.parentKey === null ? undefined : byKey.get(node.parentKey);
    }
  }
  return wbs.filter((node) => kept.has(node.key));
}
