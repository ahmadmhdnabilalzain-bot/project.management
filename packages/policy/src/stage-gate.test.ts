/** Tender design sections 2.2 and 2.3: which record families a project stage lets you write. */
import { describe, expect, it } from 'vitest';
import { PERMISSIONS, type Permission } from './generated/catalogue.js';
import {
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
  ['contract header and parties', 'contract:create', '---WWW'],
  ['contractor submittals', 'submittal:create', '---WWW'],
  ['contractor RFIs', 'rfi:create', '---WWW'],
  ['baseline programme', 'schedule:baseline', '---WW-'],
  ['site records', 'dsr:create', '----W-'],
  ['inspection requests', 'wir:create', '----W-'],
  ['non-conformances', 'ncr:create', '----W-'],
  ['snagging and handover', 'snag:create', '----WW'],
  ['variations and deviations', 'variation:create', '----WW'],
  ['payment certificates', 'ipc:create', '----WW'],
  ['handover dossier', 'closeout:approve', '-----W'],
];

describe('the stage matrix', () => {
  it.each(MATRIX)('%s (%s): %s', (_family, permission, row) => {
    const actual = PROJECT_STAGES.map((stage) => (stageAllows(permission, stage) ? 'W' : '-'));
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
