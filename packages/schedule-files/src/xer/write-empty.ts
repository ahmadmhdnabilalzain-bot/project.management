/** A file with its tables and one project, for a programme that was not imported. */
import type { IsoDate } from '@pm/progress';

export const FIELDS = {
  CALENDAR: ['clndr_id', 'clndr_name', 'day_hr_cnt', 'clndr_data'],
  PROJECT: [
    'proj_id',
    'export_flag',
    'proj_short_name',
    'plan_start_date',
    'last_recalc_date',
    'plan_end_date',
  ],
  PROJWBS: ['wbs_id', 'proj_id', 'parent_wbs_id', 'proj_node_flag', 'wbs_short_name', 'wbs_name'],
  TASK: [
    'task_id',
    'proj_id',
    'wbs_id',
    'clndr_id',
    'task_code',
    'task_name',
    'task_type',
    'status_code',
    'target_drtn_hr_cnt',
    'remain_drtn_hr_cnt',
    'act_start_date',
    'act_end_date',
    'cstr_type',
    'cstr_date',
    'cstr_type2',
    'cstr_date2',
    'early_start_date',
    'early_end_date',
    'late_start_date',
    'late_end_date',
    'total_float_hr_cnt',
  ],
  TASKPRED: [
    'task_pred_id',
    'task_id',
    'pred_task_id',
    'proj_id',
    'pred_proj_id',
    'pred_type',
    'lag_hr_cnt',
  ],
} as const;

const PROJECT_ID = '1';

export function emptyFile(projectStart: IsoDate): Uint8Array {
  const lines = [
    `ERMHDR\t19.12\t${projectStart}`,
    ...Object.entries(FIELDS).flatMap(([name, fields]) => [
      `%T\t${name}`,
      `%F\t${fields.join('\t')}`,
      ...(name === 'PROJECT' ? [`%R\t${PROJECT_ID}\tY\tPROJECT\t${projectStart} 08:00\t\t`] : []),
    ]),
    '%E',
    '',
  ];
  return new TextEncoder().encode(lines.join('\r\n'));
}
