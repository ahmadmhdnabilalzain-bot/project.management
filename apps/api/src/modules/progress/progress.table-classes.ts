import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** Progress is site status: project-scoped (WSH). The marker is tenant-wide and holds ids only. */
export const tableClasses: AreaTableClasses = {
  baseline_decision: 'WSH',
  baseline_import: 'WSH',
  baseline_programme: 'WSH',
  baseline_programme_item: 'WSH',
  baseline_week_point: 'WSH',
  planned_curve_override: 'WSH',
  progress_baseline_settings: 'WSH',
  progress_entry: 'WSH',
  progress_leaf_current: 'WSH',
  progress_method_step: 'WSH',
  progress_node_used: 'TEN',
  progress_series_leaf: 'WSH',
  progress_report: 'WSH',
  progress_snapshot: 'WSH',
  progress_snapshot_node: 'WSH',
  progress_snapshot_point: 'WSH',
  progress_snapshot_section: 'WSH',
  milestone: 'WSH',
  milestone_activity: 'WSH',
  progress_alert: 'WSH',
  progress_verification: 'WSH',
  progress_weight: 'WSH',
  progress_weight_set: 'WSH',
  wbs_progress_config: 'WSH',
};
