/**
 * The programme in the ids of the file it came from, so that the writer finds what changed. The
 * reverse of `import.from-file.ts`.
 */
import type { Programme } from '@pm/contracts';
import type { CalculatedDates, FileProgramme } from '@pm/schedule-files';
import { datesOf, type ImportMapping } from './import.mapping.js';
import { toFileProgramme, type WbsNodeName } from './programme.file.js';

export function toImportedProgramme(
  programme: Programme,
  nodes: readonly WbsNodeName[],
  mapping: ImportMapping,
  original: Pick<FileProgramme, 'wbs'>,
): { programme: FileProgramme; calculated: ReadonlyMap<string, CalculatedDates> } {
  const built = toFileProgramme(programme, nodes);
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
