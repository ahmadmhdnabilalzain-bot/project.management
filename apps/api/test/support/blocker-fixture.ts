import { randomUUID } from 'node:crypto';
import { PARTY_TYPE_CATALOGUE, type PartyType } from '@pm/contracts';
import type { Principal, RoleAssignment } from '@pm/policy';
import type { BlockerViewer, RaiseBlocker } from '../../src/modules/blockers/blocker.model.js';
import { BlockerLifecycleService } from '../../src/modules/blockers/blocker.lifecycle.service.js';
import { BlockerRepository } from '../../src/modules/blockers/blocker.repository.js';
import { BlockerService } from '../../src/modules/blockers/blocker.service.js';
import { ResponsibilityRepository } from '../../src/modules/platform/responsibility/responsibility.repository.js';
import { ResponsibilityService } from '../../src/modules/platform/responsibility/responsibility.service.js';
import { BlockerSources } from '../../src/modules/blockers/blockers.port.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { MoneyGuard } from '../../src/platform/money-guard/index.js';
import { NumberingService } from '../../src/platform/numbering/index.js';
import {
  createNode,
  ctxA,
  PROJECT_A1,
  PROJECT_A2,
  provisionProjectStructureFixture,
  type ProjectStructureFixture,
  TENANT_A,
} from './project-structure-fixture.js';

/**
 * The fixture's people have no sign-in, so the approval engine could offer them no step. These
 * tests are of the register's own rules; `blockers.engine.session` runs the engine.
 */
export const NO_ENGINE = {
  clearDeclined: () => Promise.resolve(false),
  start: () => Promise.resolve(),
  decide: () => Promise.resolve(false),
  follow: () => Promise.resolve(),
};

export const NOW = new Date('2026-12-22T08:00:00Z');

export interface Company {
  readonly orgId: string;
  readonly partyType: PartyType;
  readonly userId: string;
}

export interface CompanyOptions {
  readonly status?: 'active' | 'suspended' | 'removed' | 'invited';
  readonly accessMode?: 'user' | 'record_only';
  readonly projectId?: string;
}

export interface BlockerFixture {
  readonly db: ProjectStructureFixture;
  readonly service: BlockerService;
  readonly lifecycle: BlockerLifecycleService;
  readonly sources: BlockerSources;
  readonly logged: Record<string, unknown>[];
  readonly towerA: string;
  readonly towerB: string;
  /** The stored path of tower A, as a role's location prefix is written. */
  readonly towerAPath: string;
  company(partyType: PartyType, options?: CompanyOptions): Promise<Company>;
  /** Runs `work` in the project scope of the company, as a request would. */
  as<T>(
    company: Company,
    work: (tx: TenantTransaction, viewer: BlockerViewer) => Promise<T>,
    options?: { roles?: RoleAssignment[]; projectId?: string },
  ): Promise<T>;
  raiseInput(blocked: Company, blocking: Company, overrides?: Partial<RaiseBlocker>): RaiseBlocker;
}

export const role = (
  roleId: string,
  extra: Partial<RoleAssignment> = {},
  projectId = PROJECT_A1,
): RoleAssignment =>
  ({ roleId, scope: { level: 'project', projectId }, ...extra }) as RoleAssignment;

export const principalOf = (company: Company, roles: RoleAssignment[]): Principal => ({
  userId: company.userId,
  tenantId: TENANT_A,
  orgId: company.orgId,
  partyType: PARTY_TYPE_CATALOGUE[company.partyType].class,
  assignments: roles,
});

export async function provisionBlockerFixture(poolMax = 8): Promise<BlockerFixture> {
  const db = await provisionProjectStructureFixture(poolMax);
  await db.adminExec(`update projects set code = 'MT1' where id = $1`, [PROJECT_A1]);
  await db.adminExec(`update projects set code = 'MT2' where id = $1`, [PROJECT_A2]);
  // Blockers are site records, so both projects join at construction.
  await db.adminExec(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     select tenant_id, id, 'appointment', 'construction', 'opening', 'Work under way', 'contract',
       gen_random_uuid()
       from projects where id in ($1, $2)`,
    [PROJECT_A1, PROJECT_A2],
  );
  const tower = await createNode(db.locations, ctxA, PROJECT_A1, null, 'plot', 'TA');
  const towerA = tower.id;
  const towerB = (await createNode(db.locations, ctxA, PROJECT_A1, null, 'plot', 'TB')).id;
  const logged: Record<string, unknown>[] = [];
  const sources = new BlockerSources();
  const shared = {
    repository: new BlockerRepository(),
    moneyGuard: new MoneyGuard({ warn: () => undefined }),
    audit: new AuditWriter(),
    outbox: new Outbox(),
    clock: { now: () => NOW },
    logger: { info: (fields: unknown) => logged.push(fields as Record<string, unknown>) },
    flow: NO_ENGINE,
  };
  const holders = new ResponsibilityService({
    repository: new ResponsibilityRepository(),
    moneyGuard: shared.moneyGuard,
    audit: shared.audit,
    clock: shared.clock,
    logger: shared.logger,
  });
  const service = new BlockerService({
    ...shared,
    sources,
    holders,
    numbering: new NumberingService({ debug: () => undefined }),
  });
  const lifecycle = new BlockerLifecycleService(shared);

  const company = async (partyType: PartyType, options: CompanyOptions = {}): Promise<Company> => {
    const orgId = randomUUID();
    const userId = randomUUID();
    await db.adminExec(
      `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $2, $3, $4)`,
      [orgId, TENANT_A, `Org ${orgId}`, [partyType]],
    );
    await db.adminExec(`insert into users (id, tenant_id, display_name) values ($1, $2, 'U')`, [
      userId,
      TENANT_A,
    ]);
    await db.adminExec(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, status, access_mode)
       values ($1, $2, $3, $4, $5, $6)`,
      [
        TENANT_A,
        options.projectId ?? PROJECT_A1,
        orgId,
        partyType,
        options.status ?? 'active',
        options.accessMode ?? PARTY_TYPE_CATALOGUE[partyType].defaultAccessMode,
      ],
    );
    return { orgId, partyType, userId };
  };

  return {
    db,
    service,
    lifecycle,
    sources,
    logged,
    towerA,
    towerB,
    towerAPath: tower.path,
    company,
    as: (who, work, options = {}) => {
      const projectId = options.projectId ?? PROJECT_A1;
      // Each party class gets a role it can hold; the consultant's is limited by place and trade.
      const roles = options.roles ?? [
        PARTY_TYPE_CATALOGUE[who.partyType].class === 'consultant'
          ? role('resident_engineer', { disciplines: ['MEP'], locationPrefixes: [tower.path] })
          : role('project_manager', {}, projectId),
      ];
      return db.database.withScope({ tenantId: TENANT_A, projectId, partyOrgId: who.orgId }, (tx) =>
        work(tx, { principal: principalOf(who, roles), projectId }),
      );
    },
    raiseInput: (blocked, blocking, overrides = {}) => ({
      blockedOrgId: blocked.orgId,
      blockingOrgId: blocking.orgId,
      reasonCategory: 'preceding_work',
      titleEn: 'Ceiling not ready',
      locationId: towerA,
      neededBy: '2099-01-01',
      impactLevel: 'high',
      source: { kind: 'manual' },
      ...overrides,
    }),
  };
}
