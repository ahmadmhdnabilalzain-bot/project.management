/** A drawing revision as the register leaves it once the consultant has issued it. */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { PROJECT, TENANT, type TenderWorld } from './tender-world.js';

let issued = 0;

export async function issueDrawing(
  world: TenderWorld,
  ownerParticipantId: string,
  statusCode: string | null = 'IFT',
): Promise<string> {
  const [owner] = await world.run<{ organisation_id: string }>(
    `select organisation_id from participants where id = $1`,
    [ownerParticipantId],
  );
  const orgId = owner?.organisation_id ?? '';
  issued += 1;
  const ref = `DWG-TWR-${String(issued).padStart(4, '0')}`;
  await world.run(
    `insert into record_number_issue
       (tenant_id, project_id, series, number, sequence_value, scheme_version)
     values ($1, $2, 'DWG', $3, $4, 0)`,
    [TENANT, PROJECT, ref, issued],
  );
  const drawingId = randomUUID();
  const revisionId = randomUUID();
  await world.database.withScope(
    { tenantId: TENANT, projectId: PROJECT, participantId: ownerParticipantId, partyOrgId: orgId },
    async (tx) => {
      await tx.execute(sql`
        insert into drawings (id, tenant_id, project_id, owner_org_id, ref, title_en,
          discipline_code, drawing_type)
        values (${drawingId}, ${TENANT}, ${PROJECT}, ${orgId}, ${ref}, 'Ground floor', 'ARC', 'ifc')`);
      await tx.execute(sql`
        insert into drawing_revisions (id, tenant_id, project_id, drawing_id, owner_org_id, seq,
          code, reason_for_issue, status_code)
        values (${revisionId}, ${TENANT}, ${PROJECT}, ${drawingId}, ${orgId}, 1, 'P01',
          'For tender', ${statusCode})`);
      await tx.execute(
        sql`select pm_grants.grant_record_access('drawing_revision', ${revisionId}::uuid, ${orgId}::uuid, 'originator')`,
      );
      for (const container of ['shared', 'published']) {
        await tx.execute(
          sql`update drawing_revisions set container = ${container} where id = ${revisionId}`,
        );
      }
    },
  );
  return revisionId;
}
