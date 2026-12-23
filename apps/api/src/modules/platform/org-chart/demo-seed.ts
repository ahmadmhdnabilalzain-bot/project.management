import { and, eq } from 'drizzle-orm';
import type { Database } from '../../../platform/database/database.js';
import { projectPosition } from '../../../platform/database/schema/index.js';
import { OrgChartRepository } from './org-chart.repository.js';

/**
 * The seats of the demo project, from the personas of `docs/design/demo-seed/02-parties.yaml`:
 * company, staff role, the words for the seat where the role's name is not them, and the person.
 * The main contractor has no HSE officer here, on purpose: the chart shows the gap.
 */
export const DEMO_SEATS = [
  ['dev-cedar-plateau', 'project_director', null, 'Sami Al-Rahmani'],
  [
    'dev-cedar-plateau',
    'project_manager',
    ['Developer representative', 'ممثل المطور'],
    'Nadia Voss',
  ],
  ['pmc-northgate', 'project_director', null, 'Tariq Bondarenko'],
  ['lead-alder-finch', 'project_engineer', ['Design manager', 'مدير التصميم'], 'Anouk Farouk'],
  ['lead-alder-finch', 'document_controller', null, 'Yusuf Takahashi'],
  ['sup-keystone', 'site_engineer', ['Resident engineer', 'المهندس المقيم'], 'Ibrahim Novak'],
  ['sup-keystone', 'site_engineer', ['Inspector', 'المفتش'], 'Salma Reyes'],
  ['gc-ironbark', 'project_manager', null, 'Faris Delacroix'],
  ['gc-ironbark', 'planner', null, 'Omar Whitfield'],
  ['gc-ironbark', 'qa_qc_engineer', null, 'Dina Karlsson'],
  ['mep-palmcool', 'project_manager', null, 'Reema Fitzgerald'],
  ['mep-palmcool', 'document_controller', null, 'Priya Castellano'],
  ['mep-palmcool', 'site_engineer', null, 'Tomas Haddad'],
] as const;

export interface DemoOrgChartContext {
  readonly tenantId: string;
  readonly projectId: string;
  /** Any user of the demo tenant: who the audit columns name. */
  readonly actorId: string;
  /** The demo's company references and their organisations. */
  readonly organisationIds: ReadonlyMap<string, string>;
}

/**
 * Seats the demo's people. A person who signs in for that company holds the seat as themselves,
 * anyone else as a named contact without contact details. A company that already has a seat is
 * left as it is, so a second run adds nothing.
 */
export async function seedDemoOrgChart(
  database: Pick<Database, 'withScope'>,
  { tenantId, projectId, actorId, organisationIds }: DemoOrgChartContext,
): Promise<number> {
  const repository = new OrgChartRepository();
  return database.withScope({ tenantId, projectId }, async (tx) => {
    const companies = await repository.companies(tx, projectId);
    const roles = new Map((await repository.roles(tx)).map((one) => [one.code, one.id]));
    let added = 0;
    for (const [reference, roleCode, title, name] of DEMO_SEATS) {
      const organisationId = organisationIds.get(reference);
      const company = companies.find((one) => one.organisationId === organisationId);
      const staffRoleId = roles.get(roleCode);
      if (company === undefined || staffRoleId === undefined) continue;
      const titleEn = title?.[0] ?? null;
      const taken = await tx
        .select({ id: projectPosition.id, titleEn: projectPosition.titleEn })
        .from(projectPosition)
        .where(
          and(
            eq(projectPosition.participantId, company.participantId),
            eq(projectPosition.staffRoleId, staffRoleId),
          ),
        );
      if (taken.some((seat) => seat.titleEn === titleEn)) continue;
      const seat = await repository.insertSeat(tx, {
        tenantId,
        projectId,
        participantId: company.participantId,
        staffRoleId,
        titleEn,
        titleAr: title?.[1] ?? null,
        createdBy: actorId,
        updatedBy: actorId,
      });
      const members = await repository.members(tx, projectId, [company.participantId]);
      const member = members.find((one) => one.name === name);
      await repository.insertHolder(tx, {
        tenantId,
        projectId,
        positionId: seat.id,
        ...(member === undefined
          ? { holderKind: 'contact', contactName: name }
          : { holderKind: 'user', userId: member.userId }),
        validFrom: new Date().toISOString().slice(0, 10),
        createdBy: actorId,
        updatedBy: actorId,
      });
      added += 1;
    }
    return added;
  });
}
