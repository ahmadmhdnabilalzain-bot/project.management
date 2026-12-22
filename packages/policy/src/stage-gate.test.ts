/** Tender design sections 2.2 and 2.3: which record families a project stage lets you write. */
import { describe, expect, it } from 'vitest';
import { PERMISSIONS, type Permission } from './generated/catalogue.js';
import {
  isExemptFromStageGate,
  isStageGated,
  PROJECT_STAGES,
  type ProjectStage,
  STAGE_FAMILY_RESOURCES,
  stageAllows,
} from './stage-gate.js';

/** `W` = writes allowed, `-` = blocked. Columns are the stages in order. */
const MATRIX: readonly (readonly [string, Permission, string])[] = [
  ['project set-up', 'participant:invite', 'WWWWWW'],
  ['design drawings', 'drawing:create', '-WWWWW'],
  ['design-stage authority approvals', 'noc:create', 'WWWWWW'],
  ['tendering', 'tender_bid:create', '-WWWW-'],
  // The register itself; it refuses every kind but consultancy before award (contracts module).
  ['contract register', 'contract:create', 'WWWWWW'],
  ['subcontracts', 'subcontract:create', '---WWW'],
  ['contractor submittals', 'submittal:create', '---WWW'],
  ['contractor RFIs', 'rfi:create', '---WWW'],
  ['baseline programme', 'schedule:baseline', '---WW-'],
  ['site records', 'dsr:create', '----WW'],
  ['inspection requests', 'wir:create', '----WW'],
  ['non-conformances', 'ncr:create', '----WW'],
  ['deliveries', 'delivery:create', '----WW'],
  ['snagging and handover', 'snag:create', '----WW'],
  ['variations and deviations', 'variation:create', '----WW'],
  ['payment certificates', 'ipc:create', '----WW'],
  ['subcontractor payments', 'subcontract_payment:create', '----WW'],
  ['consultant fees', 'payment:create', 'WWWWWW'],
  ['meeting actions', 'meeting_action:create', 'WWWWWW'],
  ['handover dossier', 'closeout:create', '----WW'],
];

describe('the stage matrix', () => {
  it.each(MATRIX)('%s (%s): %s', (_family, permission, row) => {
    const actual = PROJECT_STAGES.map((stage) => (stageAllows(permission, stage) ? 'W' : '-'));
    expect(actual.join('')).toBe(row);
  });

  // An accident does not wait for a stage.
  it.each([
    'incident:create',
    'incident_action:create',
    'incident_cost:edit',
    'hse_observation:create',
    'ptw:create',
    'tbt:create',
    'heat_log:create',
    'midday_schedule:create',
    'man_hours:create',
    'weather_observation:create',
    'weather_hold:create',
    'lift_plan:create',
    'attendance_event:create',
    'attendance_day:edit',
    'timesheet:create',
    'plant_timesheet:create',
  ] as Permission[])('never refuses %s, a record about safety or people on site', (permission) => {
    expect(isStageGated(permission)).toBe(false);
  });

  it.each([
    ['site records', 'dsr:create', '-WWWWW'],
    ['variations', 'variation:create', '-WWWWW'],
    ['payment certificates', 'ipc:create', '-WWWWW'],
    ['contracts', 'subcontract:create', '-WWWWW'],
    ['submittals', 'submittal:create', '-WWWWW'],
    ['programme', 'schedule:baseline', '-WWWW-'],
    ['snagging', 'snag:create', '----WW'],
    ['handover dossier', 'closeout:create', '----WW'],
  ] as const)('with early works marked, %s (%s): %s', (_family, permission, row) => {
    const actual = PROJECT_STAGES.map((stage) =>
      stageAllows(permission, stage, true) ? 'W' : '-',
    );
    expect(actual.join('')).toBe(row);
  });

  it('leaves numbering set-up open before design starts', () => {
    expect(stageAllows('drawing:manage_register', 'appointment')).toBe(true);
  });

  it('never gates a read', () => {
    const reads: Permission[] = ['dsr:view', 'drawing:download', 'ncr:view_cost', 'closeout:view'];

    expect(reads.filter(isStageGated)).toEqual([]);
    expect(reads.every((permission) => stageAllows(permission, 'appointment'))).toBe(true);
  });

  it('gives every resource of the catalogue exactly one family', () => {
    const listed = Object.values(STAGE_FAMILY_RESOURCES).flat();
    const catalogue = [...new Set(PERMISSIONS.map((permission) => permission.split(':')[0]))];

    expect([...listed].sort()).toEqual(catalogue.sort());
  });

  it('closes a write on a resource it does not know', () => {
    const unknown = 'nothing:create' as Permission;

    expect(isStageGated(unknown)).toBe(true);
    expect(PROJECT_STAGES.some((stage) => stageAllows(unknown, stage))).toBe(false);
  });

  it('closes a gated write when the stage is not one of the six', () => {
    expect(stageAllows('dsr:create', 'mobilisation' as ProjectStage)).toBe(false);
  });
});

describe('record types the stage never refuses (tender design section 2.2)', () => {
  it('lets typed weather through although it is written under the daily report permission', () => {
    expect(isStageGated('dsr:edit')).toBe(true);
    expect(isExemptFromStageGate('dsr:edit', 'weather_entry')).toBe(true);
  });

  it('keeps the daily report itself, and a record with no type, gated', () => {
    expect(isExemptFromStageGate('dsr:edit')).toBe(false);
    expect(isExemptFromStageGate('dsr:edit', 'dsr')).toBe(false);
  });

  it('exempts the listed permission only', () => {
    expect(isExemptFromStageGate('dsr:create', 'weather_entry')).toBe(false);
  });
});
