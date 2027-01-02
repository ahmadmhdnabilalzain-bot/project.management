/** A fire alarm system with issued requirements, for the suites that build on it. */
import type { RequirementBody, RequirementRevision } from '@pm/contracts';
import { expect } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import { call, run } from './submittal-story.fixture.js';

export const SECTION = '5ec5ec00-0000-4000-8000-000000000001';

const clause = (number: string, mandatory = true) => ({
  clause: number,
  text: { en: `Clause ${number}`, ar: `البند ${number}` },
  mandatory,
});

export const requirements = (loudness: number, orEqual = true): RequirementBody => ({
  orEqual,
  clauses: [
    { ...clause('2.1'), kind: 'at_least', value: loudness, unit: 'dB' },
    { ...clause('2.2'), kind: 'yes_no', expected: true },
    { ...clause('2.3', false), kind: 'at_most', value: 30, unit: 's' },
  ],
  makers: [{ name: 'Northwind Detection', origin: null, note: null }],
  certificates: [{ kind: 'civil_defence', label: { en: 'Civil Defence', ar: 'الدفاع المدني' } }],
});

export async function issue(
  loudness: number,
  more: { readonly reason?: string; readonly acceptedEqualId?: string } = {},
  systemCode = 'FA-1',
): Promise<RequirementRevision> {
  const draft = await call('designLead', 'GET', `/requirement-drafts/${systemCode}`);
  const saved = await call('designLead', 'PUT', `/requirement-drafts/${systemCode}`, {
    ...(draft.statusCode === 200
      ? { version: draft.json<{ rowVersion: number }>().rowVersion }
      : {}),
    body: {
      nameEn: 'Fire alarm',
      nameAr: 'إنذار الحريق',
      disciplineCode: 'ELE',
      specSectionId: SECTION,
      body: requirements(loudness),
    },
  });
  expect(saved.statusCode, saved.body).toBe(200);
  const issued = await call('designLead', 'POST', `/requirement-drafts/${systemCode}/issue`, {
    body: more,
  });
  expect(issued.statusCode, issued.body).toBe(201);
  return issued.json<RequirementRevision>();
}

/** The specification section every system of these suites points at. */
export async function seedSection(): Promise<void> {
  await run(
    `insert into spec_sections (id, tenant_id, project_id, owner_org_id, section_no, title_en, source)
     values ($1, $2, $3, $4, '28 31 00', 'Fire detection', 'manual')`,
    [SECTION, IDS.tenantA, IDS.projectA1, IDS.consultant],
  );
}
