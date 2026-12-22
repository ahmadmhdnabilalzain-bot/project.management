/** Closed value sets shared by the generated files and the engine. */
import type { PartyClassId, Permission } from './generated/catalogue.js';

/** A party class (generated from spec 01 3.4.1) or one of the parties that are not classes. */
export type RoleParty = PartyClassId | 'any' | 'host_tenant' | 'third_party' | 'platform_staff';

/** Spec 01 section 3.2 condition codes. */
export type AbacCode = 'A1' | 'A2' | 'A3' | 'A4' | 'A5' | 'A6' | 'A7' | 'A8';

/**
 * Per-permission conditions from spec 01 3.2 (the Foreman note and the ABAC column):
 * A2 own organisation, A5 own records, A9 own crew (fails closed until crews exist, R2), PRESENTER
 * (`presenter_id = me`, toolbox-talk attendance), A2_OUTSIDE_MAIN (own organisation for every
 * contractor on the project but the main contractor, which answers for the whole project).
 */
export type PermissionCondition = 'A2' | 'A2_OUTSIDE_MAIN' | 'A5' | 'A9' | 'PRESENTER';

export interface RoleDefinition {
  readonly id: string;
  readonly name: string;
  readonly parties: readonly RoleParty[];
  /** Default ABAC codes from the role template's ABAC column. */
  readonly abac: readonly AbacCode[];
  readonly permissions: readonly Permission[];
  /** Conditions that apply to one permission string only. */
  readonly conditions: Readonly<Partial<Record<Permission, readonly PermissionCondition[]>>>;
}
