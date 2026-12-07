/** Closed value sets shared by the generated files and the engine. */
import type { Permission } from './generated/catalogue.js';

export type RoleParty =
  | 'developer'
  | 'consultant'
  | 'contractor'
  | 'subcontractor'
  | 'any'
  | 'host_tenant'
  | 'third_party'
  | 'platform_staff';

/** Spec 01 section 3.2 condition codes. */
export type AbacCode = 'A1' | 'A2' | 'A3' | 'A4' | 'A5' | 'A6' | 'A7' | 'A8';

export interface RoleDefinition {
  readonly id: string;
  readonly name: string;
  readonly parties: readonly RoleParty[];
  /** Default ABAC codes from the role template's ABAC column. */
  readonly abac: readonly AbacCode[];
  readonly permissions: readonly Permission[];
}
