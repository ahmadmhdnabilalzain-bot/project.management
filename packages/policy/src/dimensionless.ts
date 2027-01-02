import type { Permission } from './generated/catalogue.js';

/**
 * Record types that have no discipline and no location by nature (RULINGS section 15), one by one
 * with a reason. For these, and only for the permissions listed, the discipline (A3) and location
 * (A4) conditions do not apply. Every other condition and limit does: scope, party role and
 * ceiling, organisation, confidentiality, separation of duties and explicit denies.
 *
 * A resolver declares `'none'` for a record with neither, or `'no_discipline'` for one that has a
 * location and no discipline by nature: then only A3 does not apply.
 *
 * A resolver that declares one must also give `ownerOrgId` (for a record of the whole project, the
 * caller's organisation): without it every own-organisation role (site engineer, foreman, quantity
 * surveyor) is refused with `ORG_MISMATCH`.
 *
 * Adding a type is a security decision: `dimensionless.test.ts` pins this list. A record type that
 * has the dimension but no value is not listed here, and stays refused.
 */
export const TYPES_WITHOUT_DIMENSIONS = {
  weather_observation: {
    permissions: ['dsr:view'],
    reason: "A station's reading is for the whole site: it belongs to no trade and no area.",
  },
  project_position: {
    permissions: ['org_chart:view', 'position:create', 'position:edit', 'position:remove'],
    reason: 'A seat on the organisation chart belongs to a company: no trade and no area.',
  },
  meeting: {
    permissions: [
      'meeting:view',
      'meeting:create',
      'meeting:edit',
      'minutes:view',
      'minutes:create',
      'minutes:issue',
      'meeting_action:view',
      'meeting_action:edit',
      'meeting_action:close',
      'meeting_action:assign',
    ],
    reason: 'A meeting is shared by the organisations granted on it, not by a discipline or place.',
  },
  meeting_action_file: {
    permissions: [
      'meeting_action:view',
      'meeting_action:edit',
      'attachment:view',
      'attachment:add',
    ],
    reason: 'The evidence of an action of a meeting: reached by the action grant, not by a trade.',
  },
  weather_entry: {
    permissions: ['dsr:view', 'dsr:edit'],
    reason: 'Weather a reporting organisation types for the whole site: no trade and no area.',
  },
  site_settings: {
    // `project:view` decides whether a refused change answers 403 or 404.
    permissions: ['dsr:view', 'project:view', 'project:edit_site_settings'],
    reason: 'One set of reporting times applies to the whole project.',
  },
  drawing_register: {
    permissions: ['drawing:view', 'drawing_pin:view'],
    reason:
      'The register names every drawing to everyone on the project; a revision needs a grant.',
  },
  drawing_options: {
    permissions: ['drawing:create'],
    reason:
      'The choices of the add-drawing form name no drawing; the trade and area chosen are judged when it is created.',
  },
  authority_requirement: {
    permissions: [
      'noc:view',
      'noc:create',
      'noc:edit',
      'noc:approve',
      'noc:accept',
      'attachment:view',
      'attachment:add',
    ],
    reason:
      'A gate concerns the whole project: a register narrowed to a trade or a place would hide why.',
  },
  form_template: {
    permissions: ['form_template:view'],
    reason: 'A form template is a company library document: it belongs to no trade and no area.',
  },
  form_submission: {
    permissions: [
      'form_submission:view',
      'form_submission:create',
      'form_submission:edit',
      'form_submission:submit',
      'attachment:view',
      'attachment:add',
    ],
    reason:
      'A filled-in form belongs to no trade. It has a place once one is chosen, and only its own company and the viewers named on it read it.',
  },
  responsibility_row: {
    permissions: ['responsibility:view', 'responsibility:edit'],
    reason: 'The matrix is one table for the whole project, kept across every trade and area.',
  },
  tender: {
    permissions: ['tender_package:view', 'tender_package:create', 'tender_package:edit'],
    reason: 'A tender is read by the participants on it, not by a discipline or place.',
  },
  progress_plan: {
    permissions: [
      'wbs:view',
      'wbs:edit',
      'schedule:view',
      'schedule:import',
      'schedule:baseline',
      'baseline:approve',
      'baseline:acknowledge',
    ],
    reason: 'The weights and the baseline programme are of the whole project, across every trade.',
  },
  milestone: {
    permissions: ['milestone:view', 'milestone:edit', 'milestone:certify'],
    reason: 'A milestone is a dated point of the whole project, across every trade and area.',
  },
  closeout_item: {
    permissions: ['closeout:view', 'attachment:view'],
    reason: 'Every party reads the whole handover package, whatever trade or place it works in.',
  },
  toc: {
    permissions: ['toc:view'],
    reason: 'Readiness and taking-over are of the whole project, across every trade and area.',
  },
  dashboard: {
    permissions: ['dashboard:view'],
    reason:
      "A person's own view of the project. Each widget asks its own permission and its source limits the records.",
  },
  attendance_headcount: {
    permissions: ['attendance_headcount:view'],
    reason: 'A count of companies and trades across the whole project names no person or area.',
  },
  code_basis_reference: {
    permissions: ['code_basis:view'],
    reason: 'The reference of rules is published text: it belongs to no trade and no area.',
  },
} as const satisfies Readonly<
  Record<string, { readonly permissions: readonly Permission[]; readonly reason: string }>
>;

export type DimensionlessType = keyof typeof TYPES_WITHOUT_DIMENSIONS;

/** Which of the two conditions (A3 discipline, A4 location) do not apply to this record. */
export interface WaivedDimensions {
  readonly discipline: boolean;
  readonly location: boolean;
}

export const NOTHING_WAIVED: WaivedDimensions = { discipline: false, location: false };

/**
 * What a resource declares is honoured only when its type is on the list, the permission is one of
 * that type's, and the record carries no value for what is waived. Anything else, an unknown type
 * included, is judged by the conditions as usual.
 */
export function waivedDimensions(
  resource: {
    readonly dimensions?: 'none' | 'no_discipline';
    readonly resourceType?: string;
    readonly discipline?: string;
    readonly locationPath?: string;
  },
  permission: string,
): WaivedDimensions {
  const { dimensions, resourceType, discipline, locationPath } = resource;
  if (dimensions === undefined || discipline !== undefined) return NOTHING_WAIVED;
  if (dimensions === 'none' && locationPath !== undefined) return NOTHING_WAIVED;
  if (resourceType === undefined || !Object.hasOwn(TYPES_WITHOUT_DIMENSIONS, resourceType)) {
    return NOTHING_WAIVED;
  }
  const declared = TYPES_WITHOUT_DIMENSIONS[resourceType as DimensionlessType];
  if (!(declared.permissions as readonly string[]).includes(permission)) return NOTHING_WAIVED;
  return { discipline: true, location: dimensions === 'none' };
}
