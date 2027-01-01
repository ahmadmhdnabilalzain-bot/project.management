import { createRuleRegistry, DEMO_AUTHORITY_PACK } from '@pm/rules';
import { sql } from 'drizzle-orm';
import type { PinoLogger } from 'nestjs-pino';
import { AuthorityRequirementGenerator } from '../../src/modules/authority-approvals/authority-requirement.generator.js';
import { AuthorityRequirementRepository } from '../../src/modules/authority-approvals/authority-requirement.repository.js';
import { RefreshAuthorityRequirementsJob } from '../../src/modules/authority-approvals/refresh-requirements.job.js';
import { DocumentEvidenceProbe } from '../../src/modules/authority-approvals/register/authority-evidence.probe.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import type { Database } from '../../src/platform/database/database.js';
import { NumberingService } from '../../src/platform/numbering/numbering.service.js';
import { ORG_A, ORG_B, PROJECT_A2, TENANT_A } from './authority-requirements.js';
import { createStub } from './create-stub.js';
import type { MigratedPostgres } from './migrated-postgres.js';

/** The generator wired to a real Postgres, shared by its integration tests. */
export function generatorHarness(
  context: () => { readonly postgres: MigratedPostgres; readonly database: Database },
) {
  const logger = createStub<Pick<PinoLogger, 'debug' | 'info' | 'warn'>>({
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
  });
  const generatorWith = (
    repository = new AuthorityRequirementRepository(),
    audit: Pick<AuditWriter, 'record'> = new AuditWriter(),
  ) =>
    new AuthorityRequirementGenerator(
      createRuleRegistry({ packs: [DEMO_AUTHORITY_PACK], context: 'non_production' }),
      repository,
      new NumberingService(logger),
      new DocumentEvidenceProbe(),
      audit,
      () => new Date('2026-12-07T08:00:00Z'),
      logger,
    );
  const job = (generator = generatorWith()) =>
    new RefreshAuthorityRequirementsJob(context().database, generator, {
      // These runs file no waiver.
      lapseMoved: () => Promise.resolve(),
    });

  const input = (tenantId: string, projectId: string) => ({
    tenantId,
    projectId,
    jurisdiction: { level: 'emirate', emirate: 'dubai' } as const,
    attributes: { buildingClass: 'non_villa', storeysAboveGround: 11, basementLevels: 2 } as const,
    organisationsByPartyType: { lead_consultant: [tenantId === TENANT_A ? ORG_A : ORG_B] },
  });

  const columnsOf = async (key: string) => {
    const result = await context().postgres.adminPool.query<{
      decision: string;
      rule_withdrawn_on: string | null;
      applicability: string;
      obtained_by_org_id: string | null;
    }>(
      `select decision, rule_withdrawn_on::text, applicability, obtained_by_org_id
         from authority_requirements where project_id = $1 and requirement_key = $2`,
      [PROJECT_A2, key],
    );
    return result.rows[0];
  };
  const patch = (key: string, set: string) =>
    context().postgres.adminPool.query(
      `update authority_requirements set ${set} where project_id = $1 and requirement_key = $2`,
      [PROJECT_A2, key],
    );

  const auditsOf = async (projectId: string): Promise<number> => {
    const result = await context().postgres.adminPool.query<{ n: number }>(
      `select count(*)::int as n from audit_event where record_id = $1 and action = 'authority_requirement.generated'`,
      [projectId],
    );
    return result.rows[0]?.n ?? -1;
  };
  const rowsOf = (tenantId: string, projectId: string) =>
    context().database.withScope({ tenantId, projectId }, async (tx) => {
      const result = await tx.execute<{
        requirement_key: string;
        ref: string;
        seq: number;
        pack_content_hash: string;
        obtained_by_org_id: string | null;
        applicability: string;
        row_version: number;
      }>(
        sql`select requirement_key, ref, seq, pack_content_hash, obtained_by_org_id, applicability, row_version from authority_requirements where requirement_key like 'demo\_%' order by seq`,
      );
      return result.rows;
    });

  return { generatorWith, job, input, columnsOf, patch, auditsOf, rowsOf };
}

/** A waiver as the register records one: the table refuses a waived row without it. */
export const WAIVED = `decision = 'waived', waived_at = now(), waived_by = gen_random_uuid(),
  waiver_reason = 'Waived by the developer.'`;
