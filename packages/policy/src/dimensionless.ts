import type { Permission } from './generated/catalogue.js';

/**
 * Record types that have no discipline and no location by nature (RULINGS section 15), one by one
 * with a reason. For these, and only for the permissions listed, the discipline (A3) and location
 * (A4) conditions do not apply. Every other condition and limit does: scope, party role and
 * ceiling, organisation, confidentiality, separation of duties and explicit denies.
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
  daily_site_report: {
    permissions: [
      'dsr:view',
      'dsr:create',
      'dsr:edit',
      'dsr:submit',
      'dsr:review',
      'dsr:approve',
      'attachment:view',
      'attachment:add',
    ],
    reason:
      'A report of the whole site covers every trade and area; a report of one place names it.',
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
    ],
    reason: 'A meeting is shared by the organisations granted on it, not by a discipline or place.',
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

/** Which of the discipline (A3) and location (A4) conditions have nothing to judge on a record. */
export interface AbsentDimensions {
  readonly discipline: boolean;
  readonly location: boolean;
}

export const NOTHING_ABSENT: AbsentDimensions = { discipline: false, location: false };

/**
 * A resource declares what it lacks by nature: `'none'` both dimensions, `'no_discipline'` a record
 * of one place that covers every trade. It counts only when its type is on the list, the permission is one of that type's, and what
 * is declared absent has no value. Anything else, an unknown type included, is judged by the
 * conditions as usual.
 */
export function absentDimensions(
  resource: {
    readonly dimensions?: 'none' | 'no_discipline';
    readonly resourceType?: string;
    readonly discipline?: string;
    readonly locationPath?: string;
  },
  permission: string,
): AbsentDimensions {
  const { dimensions, resourceType, discipline, locationPath } = resource;
  if (dimensions === undefined) return NOTHING_ABSENT;
  if (resourceType === undefined || !Object.hasOwn(TYPES_WITHOUT_DIMENSIONS, resourceType)) {
    return NOTHING_ABSENT;
  }
  const declared = TYPES_WITHOUT_DIMENSIONS[resourceType as DimensionlessType];
  if (!(declared.permissions as readonly string[]).includes(permission)) return NOTHING_ABSENT;
  const noDiscipline = discipline === undefined;
  const noLocation = locationPath === undefined;
  if (dimensions === 'no_discipline') return { discipline: noDiscipline, location: false };
  return noDiscipline && noLocation ? { discipline: true, location: true } : NOTHING_ABSENT;
}
