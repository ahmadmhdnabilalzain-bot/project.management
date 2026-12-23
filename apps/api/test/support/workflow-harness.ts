import { MoneyGuard } from '../../src/platform/money-guard/money-guard.service.js';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type pg from 'pg';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import type { Database } from '../../src/platform/database/database.js';
import type { RequestScope } from '../../src/platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import {
  type RecordPolicyAttributes,
  type ActorContext,
  type BusinessCalendar,
  type ClosedEvent,
  InstanceRepository,
  type ModuleRegistry,
  type RecordClassification,
  type RecordRef,
  TemplateRepository,
  type WorkflowDefinition,
  type WorkflowState,
  WorkflowEngineService,
  type WorkflowModulePort,
  type StepHookContext,
  WorkItemGateway,
  WorkflowRuleError,
  WORKFLOW_RULES,
} from '../../src/modules/platform/workflow/index.js';
import { everyDayCalendar } from '../../src/modules/platform/workflow/domain/testing.js';
import type { WorkflowPostgres } from './workflow-postgres.js';
import type { BusinessCalendarSource } from '../../src/modules/platform/workflow/index.js';

/** Two tenants, two projects in tenant A, three organisations in tenant A: the minimum that shows every class boundary. */
export const IDS = {
  tenantA: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  tenantB: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  projectA1: 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1',
  projectA2: 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2',
  projectB1: 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1',
  /** The organisation that submits (a contractor). */
  orgContractor: '11111111-1111-4111-8111-111111111111',
  /** The reviewing organisation (the consultant). */
  orgConsultant: '22222222-2222-4222-8222-222222222222',
  /** A third organisation on the project with no grant and no contract membership. */
  orgClient: '33333333-3333-4333-8333-333333333333',
  userAuthor: '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a',
  userReviewer: '0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b',
  userReviewer2: '0c0c0c0c-0c0c-4c0c-8c0c-0c0c0c0c0c0c',
  userClient: '0d0d0d0d-0d0d-4d0d-8d0d-0d0d0d0d0d0d',
  participantContractor: 'c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0',
  participantConsultant: 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1',
  participantClient: 'c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2',
  contract: 'd0d0d0d0-d0d0-4d0d-8d0d-d0d0d0d0d0d0',
} as const;

export type { ActorContext };

/** The step at `index` of an instance's current cycle; a missing step is a broken test, so it throws. */
export function stepAt(state: WorkflowState, index: number): WorkflowState['steps'][number] {
  const found = state.steps[index];
  if (found === undefined) {
    throw new Error(`The instance has no step at index ${String(index)}.`);
  }
  return found;
}

export function stepByKey(state: WorkflowState, key: string): WorkflowState['steps'][number] {
  const found = state.steps.find((candidate) => candidate.key === key);
  if (found === undefined) {
    throw new Error(`The instance has no step ${key}.`);
  }
  return found;
}

/** The only row of a result a test expects to have exactly one row. */
export function only<T>(rows: readonly T[]): T {
  const [row] = rows;
  if (row === undefined) {
    throw new Error('The query returned no row.');
  }
  return row;
}

export const actor = {
  author: {
    userId: IDS.userAuthor,
    organisationId: IDS.orgContractor,
    participantId: IDS.participantContractor,
  },
  reviewer: {
    userId: IDS.userReviewer,
    organisationId: IDS.orgConsultant,
    participantId: IDS.participantConsultant,
  },
  reviewer2: {
    userId: IDS.userReviewer2,
    organisationId: IDS.orgConsultant,
    participantId: IDS.participantConsultant,
  },
  client: {
    userId: IDS.userClient,
    organisationId: IDS.orgClient,
    participantId: IDS.participantClient,
  },
} as const satisfies Record<string, ActorContext>;

export const scopeFor = (
  who: ActorContext,
  projectId: string = IDS.projectA1,
  tenantId: string = IDS.tenantA,
): RequestScope => ({
  tenantId,
  projectId,
  partyOrgId: who.organisationId,
  participantId: who.participantId,
});

/** A record module for tests: records live in a map, and the lock is a real transaction-scoped advisory lock keyed by the record id. */
export class FakeRecordModule implements WorkflowModulePort {
  readonly closed: ClosedEvent[] = [];
  readonly classes = new Map<string, RecordClassification>();
  failOnClose: Error | null = null;
  /** These users can no longer read any record. */
  unreadableFor: readonly string[] = [];
  /** Every step and return hook the engine called, as `<hook>:<step key or outcome>`. */
  readonly hooks: string[] = [];
  failOnStepOpened: Error | null = null;
  /** Runs inside `onStepOpened`, for a test of what a hook may do. */
  duringStepOpened: ((tx: TenantTransaction, context: StepHookContext) => Promise<void>) | null =
    null;
  /** When set, records are confidential and only these users are on the access list. */
  confidentialFor: readonly string[] | null = null;
  /** False lets two commands on one record run side by side, to prove the database backstop. */
  locks = true;
  /** Runs before the record lock, so a test can hold two commands at the same point. */
  beforeLock: (() => Promise<void>) | null = null;

  register(recordId: string, classification: RecordClassification): void {
    this.classes.set(recordId, classification);
  }

  async lockRecord(tx: TenantTransaction, record: RecordRef): Promise<void> {
    await this.beforeLock?.();
    if (!this.locks) return;
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`record:${record.id}`}, 0))`,
    );
  }

  classify(_tx: TenantTransaction, record: RecordRef): Promise<RecordClassification> {
    return Promise.resolve(this.classes.get(record.id) ?? { recordClass: 'wsh', contractId: null });
  }

  assertCanRead(_tx: TenantTransaction, _record: RecordRef, who: ActorContext): Promise<void> {
    return this.unreadableFor.includes(who.userId)
      ? Promise.reject(new WorkflowRuleError(WORKFLOW_RULES.notFound, 'The record was not found.'))
      : Promise.resolve();
  }

  policyResource(): Promise<RecordPolicyAttributes> {
    const attributes = { discipline: 'GEN', locationPath: '/site/b1' };
    return Promise.resolve(
      this.confidentialFor === null
        ? { ...attributes, confidential: false }
        : { ...attributes, confidential: true, accessList: this.confidentialFor },
    );
  }

  async onStepOpened(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    if (this.failOnStepOpened !== null) {
      throw this.failOnStepOpened;
    }
    await this.duringStepOpened?.(tx, context);
    this.hooks.push(`opened:${context.step.key}`);
  }

  onStepDecided(_tx: TenantTransaction, { step }: StepHookContext): Promise<void> {
    this.hooks.push(`decided:${step.key}`);
    return Promise.resolve();
  }

  onClosed(_tx: TenantTransaction, event: ClosedEvent): Promise<undefined> {
    if (this.failOnClose !== null) {
      return Promise.reject(this.failOnClose);
    }
    this.closed.push(event);
    return Promise.resolve(undefined);
  }
}

export interface Harness {
  readonly engine: WorkflowEngineService;
  readonly templates: TemplateRepository;
  readonly module: FakeRecordModule;
  readonly database: Database;
  /** What the engine logged about failed hooks. */
  readonly logged: Record<string, unknown>[];
  /** Mutable test clock. */
  clock: { now: () => Date; at: Date };
  /** Who may act on each step key; a step not listed gets the reviewer. */
  candidates: Map<string, readonly ActorContext[]>;
  /** Runs before assignees are resolved, between a start's checks and its insert. */
  beforeResolve: (() => Promise<void>) | null;
}

export interface HarnessOptions {
  readonly calendar?: BusinessCalendar;
  /** The real source, when a test reads the tenant's calendar from the database. */
  readonly calendars?: BusinessCalendarSource;
  readonly poolMax?: number;
}

export function createHarness(postgres: WorkflowPostgres, options: HarnessOptions = {}): Harness {
  const database = postgres.createAppDatabase(options.poolMax ?? 10);
  const module = new FakeRecordModule();
  const registry: ModuleRegistry = { forRecordType: () => module };
  const clock = { at: new Date('2026-12-07T08:00:00.000Z'), now: () => clock.at };
  const candidates = new Map<string, readonly ActorContext[]>();
  const templates = new TemplateRepository();
  const hooks: Pick<Harness, 'beforeResolve'> = { beforeResolve: null };
  const logged: Record<string, unknown>[] = [];
  const engine = new WorkflowEngineService({
    moneyGuard: new MoneyGuard({ warn: () => undefined }),
    instances: new InstanceRepository(),
    templates,
    workItems: new WorkItemGateway(),
    modules: registry,
    resolver: {
      resolve: async (_tx, step) => {
        await hooks.beforeResolve?.();
        return (candidates.get(step.key) ?? [actor.reviewer]).map((who) => ({
          userId: who.userId,
          organisationId: who.organisationId,
        }));
      },
    },
    calendars: options.calendars ?? {
      forTransaction: () => Promise.resolve(options.calendar ?? everyDayCalendar),
    },
    outbox: new Outbox(),
    audit: new AuditWriter(() => clock.at),
    logger: {
      info: (fields) => void logged.push(fields),
      error: (fields) => void logged.push(fields),
    },
    clock,
    // A test steps through time, so the timers are judged by its clock, not the database's.
    timerTime: () => Promise.resolve(clock.at),
    newId: randomUUID,
  });
  return Object.assign(hooks, { engine, templates, module, database, clock, candidates, logged });
}

/** Rows every test needs: tenants, projects, and the grant and contract membership the class policies read. */
export async function seedWorld(postgres: WorkflowPostgres): Promise<void> {
  const { adminPool } = postgres;
  await adminPool.query(
    `insert into tenants (id, name) values ($1, 'Tenant A'), ($2, 'Tenant B')`,
    [IDS.tenantA, IDS.tenantB],
  );
  await adminPool.query(
    `insert into projects (id, tenant_id, name) values ($1, $4, 'A1'), ($2, $4, 'A2'), ($3, $5, 'B1')`,
    [IDS.projectA1, IDS.projectA2, IDS.projectB1, IDS.tenantA, IDS.tenantB],
  );
  // A decision on a stage gated record needs work to be under way.
  await adminPool.query(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     select tenant_id, id, 'appointment', 'construction', 'opening', 'Work under way', 'contract',
       gen_random_uuid()
       from projects where id in ($1, $2)`,
    [IDS.projectA1, IDS.projectA2],
  );
  // The actors take part in both projects of tenant A as active parties with a login, as every caller does in
  // production. The work-item functions and the class policies check it.
  for (const who of [actor.author, actor.reviewer, actor.client]) {
    await adminPool.query(
      `insert into organisations (id, tenant_id, legal_name_en, party_types)
       values ($1, $2, 'Workflow test organisation', '{main_contractor}') on conflict (id) do nothing`,
      [who.organisationId, IDS.tenantA],
    );
    await adminPool.query(
      `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status)
       values ($1, $2, $3, $4, 'main_contractor', 'active')`,
      [who.participantId, IDS.tenantA, IDS.projectA1, who.organisationId],
    );
    await adminPool.query(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, status)
       values ($1, $2, $3, 'main_contractor', 'active')`,
      [IDS.tenantA, IDS.projectA2, who.organisationId],
    );
  }
  // Every actor is a person with a seat on both projects: a work item is opened only for one.
  for (const who of Object.values(actor)) {
    await adminPool.query(
      `insert into users (id, tenant_id, display_name) values ($1, $2, 'Workflow actor')
       on conflict (id) do nothing`,
      [who.userId, IDS.tenantA],
    );
    await adminPool.query(
      `insert into project_members (tenant_id, project_id, user_id, participant_id)
       select tenant_id, project_id, $1, id from participants
        where organisation_id = $2 and project_id in ($3, $4)`,
      [who.userId, who.organisationId, IDS.projectA1, IDS.projectA2],
    );
  }
}

/**
 * Grants an organisation sight of a GRT record. The engine's tests need only the grant row, so it is
 * inserted by the superuser; `pm_app` can write it only through the grant functions (test/grants).
 */
export async function grant(
  postgres: WorkflowPostgres,
  recordType: string,
  recordId: string,
  orgId: string,
  projectId: string = IDS.projectA1,
): Promise<void> {
  // The grant store references the organisation directory.
  await postgres.adminPool.query(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'Workflow test organisation', '{main_contractor}') on conflict (id) do nothing`,
    [orgId, IDS.tenantA],
  );
  // A grant is read only by an organisation that takes part in the project, which grant_record_access
  // also requires of every grantee.
  await postgres.adminPool.query(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status)
     values ($1, $2, $3, 'main_contractor', 'active') on conflict do nothing`,
    [IDS.tenantA, projectId, orgId],
  );
  await postgres.adminPool.query(
    `insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
     values ($1, $2, $3, $4, $5, 'reviewer', $5)`,
    [IDS.tenantA, projectId, recordType, recordId, orgId],
  );
}

/** The two contracting parties every test contract has, apart from the participants under test. */
const CONTRACT_EMPLOYER = 'e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1';
const CONTRACT_CONTRACTOR = 'e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2';

/** An organisation and its participation, keyed by one id. */
async function ensureParticipant(
  client: pg.PoolClient,
  id: string,
  partyType: string,
  projectId: string,
): Promise<void> {
  await client.query(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'Workflow contract party', array[$3]) on conflict (id) do nothing`,
    [id, IDS.tenantA, partyType],
  );
  await client.query(
    `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status)
     values ($1, $2, $3, $1, $4, 'active') on conflict do nothing`,
    [id, IDS.tenantA, projectId, partyType],
  );
}

/**
 * Makes a participant a party to the contract (CON), creating the contract on first use. The
 * engine's tests need only the membership, so the superuser writes it, with the scope settings the
 * contract triggers require; `pm_app` writes it only through the party functions (test/contracts).
 */
export async function joinContract(
  postgres: WorkflowPostgres,
  participantId: string,
  contractId: string = IDS.contract,
  projectId: string = IDS.projectA1,
): Promise<void> {
  const client = await postgres.adminPool.connect();
  try {
    await client.query('begin');
    await client.query(
      `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true),
              set_config('app.participant_id', $3, true)`,
      [IDS.tenantA, projectId, CONTRACT_EMPLOYER],
    );
    await ensureParticipant(client, CONTRACT_EMPLOYER, 'developer', projectId);
    await ensureParticipant(client, CONTRACT_CONTRACTOR, 'main_contractor', projectId);
    await ensureParticipant(client, participantId, 'lead_consultant', projectId);
    await client.query(
      `insert into contract (id, tenant_id, project_id, kind, reference, created_by_participant_id)
       values ($1, $2, $3, 'main', $4, $5) on conflict (id) do nothing`,
      [contractId, IDS.tenantA, projectId, `CTR-${contractId}`, CONTRACT_EMPLOYER],
    );
    for (const [participant, role] of [
      [CONTRACT_EMPLOYER, 'employer'],
      [CONTRACT_CONTRACTOR, 'contractor'],
      [participantId, 'administrator'],
    ]) {
      await client.query(
        `insert into contract_party (tenant_id, project_id, contract_id, participant_id, role)
         values ($1, $2, $3, $4, $5) on conflict do nothing`,
        [IDS.tenantA, projectId, contractId, participant, role],
      );
    }
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

/** Ends a participant's membership of every contract of the project, under the scope the triggers require. */
export async function leaveContract(
  postgres: WorkflowPostgres,
  participantId: string,
  projectId: string = IDS.projectA1,
): Promise<void> {
  const client = await postgres.adminPool.connect();
  try {
    await client.query('begin');
    await client.query(
      `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true)`,
      [IDS.tenantA, projectId],
    );
    await client.query(`delete from contract_party where participant_id = $1 and project_id = $2`, [
      participantId,
      projectId,
    ]);
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

export async function publishTemplate(
  harness: Harness,
  key: string,
  definition: WorkflowDefinition,
): Promise<number> {
  const stored = await harness.database.withTenant(IDS.tenantA, (tx) =>
    harness.templates.publish(tx, {
      tenantId: IDS.tenantA,
      templateKey: key,
      definition,
      publishedBy: IDS.userAuthor,
    }),
  );
  return stored.version;
}

/** Runs `fn` under a scope on the harness's database. */
export function inScope<T>(
  harness: Harness,
  who: ActorContext,
  fn: (tx: TenantTransaction) => Promise<T>,
  projectId: string = IDS.projectA1,
): Promise<T> {
  return harness.database.withScope(scopeFor(who, projectId), fn);
}
