/** The links: one row of TASKPRED for each pair of ends and type. */
import type { FileLink, FileProgramme } from '../model.js';
import { hoursText } from './write-format.js';
import { FIELDS } from './write-empty.js';
import { hoursOf, idOf, project, type Ids, type Writing } from './write-rows.js';

const linkId = (predecessor: string, successor: string, type: string): string =>
  `${predecessor}\t${successor}\t${type}`;

export function writeLinks(writing: Writing, tasks: Ids): void {
  const { document, was, now } = writing;
  const rows = new Map(
    document
      .rows('TASKPRED')
      .map((row) => [
        linkId(
          document.get(row, 'pred_task_id'),
          document.get(row, 'task_id'),
          document.get(row, 'pred_type').replace(/^PR_/, ''),
        ),
        row,
      ]),
  );
  const before = new Map(was.links.map((link) => [keyOf(link), link]));
  let next = Math.max(
    0,
    ...document
      .rows('TASKPRED')
      .map((row) => Number(document.get(row, 'task_pred_id')))
      .filter(Number.isSafeInteger),
  );
  const hours = hoursOf(now);
  const oldHours = hoursOf(was);
  const calendarOf = (programme: FileProgramme, key: string): string =>
    programme.activities.find((activity) => activity.key === key)?.calendarKey ?? '';
  const projectId = document.get(project(writing), 'proj_id');
  const kept = new Set<string>();
  for (const link of now.links) {
    const key = keyOf(link);
    kept.add(key);
    // A lag counts in the hours of the predecessor's calendar, as the reader takes it.
    const perDay = hours.get(calendarOf(now, link.predecessorKey)) ?? 0;
    const row = rows.get(key);
    const old = before.get(key);
    if (row === undefined || old === undefined) {
      document.append('TASKPRED', FIELDS.TASKPRED, {
        task_pred_id: String((next += 1)),
        task_id: idOf(tasks, link.successorKey),
        pred_task_id: idOf(tasks, link.predecessorKey),
        proj_id: projectId,
        pred_proj_id: projectId,
        pred_type: `PR_${link.type}`,
        lag_hr_cnt: hoursText(link.lagDays, perDay),
      });
    } else if (
      link.lagDays !== old.lagDays ||
      perDay !== oldHours.get(calendarOf(was, old.predecessorKey))
    ) {
      document.set(row, 'lag_hr_cnt', hoursText(link.lagDays, perDay));
    }
  }
  for (const key of before.keys()) {
    const row = rows.get(key);
    if (!kept.has(key) && row !== undefined) row.removed = true;
  }
}

const keyOf = (link: FileLink): string => linkId(link.predecessorKey, link.successorKey, link.type);
