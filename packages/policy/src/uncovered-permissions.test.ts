import { describe, expect, it } from 'vitest';
import {
  PARTY_CEILING_RESOURCES,
  PARTY_CEILINGS,
  PARTY_CLASS_IDS,
  type Permission,
} from './generated/catalogue.js';

/**
 * The permissions no party ceiling reaches, each with why that is harmless for every class. A new
 * one fails here until it is explained or given a row in spec 01 3.4.1.
 */
const HARMLESS: Readonly<Record<string, string>> = {
  'search:query': 'Each result is filtered by the permission on its own record.',
  'my_work:read': 'Own data: the items addressed to the person.',
  'notification:view':
    'Own data: rows addressed to the person, each re-checked against its record.',
  'notification_pref:view': 'Own data.',
  'notification_pref:edit': 'Own data.',
  'attachment:view': 'Limited by the parent record, whose loader decides who reaches it.',
  'attachment:add': 'Limited by the parent record, whose loader decides who reaches it.',
  'drawing_pin:view': 'Limited by the parent drawing and the pinned record.',
  'qr_code:view': 'Limited by the record the code names.',
  'qr_code:scan': 'Limited by the record the code opens.',
  'signature:create': 'Own signature, on a record another permission lets the person act on.',
  'ai_assistant:use': 'Answers only from records the person may read.',
  'org_chart:view': 'The project directory: names, roles and companies only.',
  'authority_inspection:view': 'Limited by the project: a statutory inspection, no money.',
  'soil_investigation:view': 'Limited by the project: a site record, no money or person data.',
  'site_certified_item:view': 'Limited by the project: a safety certificate list, no money.',
  'periodic_report:view': 'Limited by the project: a filed report, no money.',
  'code_basis:view': 'Limited by the project: the codes and standards in force.',
  'emergency_plan:view': 'Limited by the project: safety contacts everyone on site needs.',
  'project_stage:view': 'Limited by the project: which stage it is in.',
  'material_check:view': 'Limited by the project: a material compared with its sample.',
  'calendar:view': 'Working days and holidays.',
  'document_type:view': 'Names of document types only: no person, company or file.',
};

const ceilings: Readonly<Record<string, readonly Permission[]>> = PARTY_CEILINGS;

describe('permissions without a party ceiling', () => {
  it('are exactly the explained ones', () => {
    const uncovered = [...new Set(Object.values(ceilings).flat())].filter(
      (permission) => !PARTY_CEILING_RESOURCES.includes(permission.split(':')[0] ?? ''),
    );

    expect(uncovered.sort()).toEqual(Object.keys(HARMLESS).sort());
  });

  it('headcounts reach the client, consultant and contractor classes only', () => {
    const holders = PARTY_CLASS_IDS.filter((id) =>
      ceilings[id]?.includes('attendance_headcount:view'),
    );

    expect([...holders].sort()).toEqual(['consultant', 'contractor', 'developer']);
  });
});
