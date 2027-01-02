import { buildSubmittalTransmittals } from '../../src/modules/document-control/submittals/submittal.registration.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { SEEDED_UNCHECKED } from '../../src/modules/document-control/submittals/precheck/checked-draft.js';
import { randomUUID } from 'node:crypto';
import { seedWorkPackage } from '../support/work-package.js';
import { sql } from 'drizzle-orm';
import { DEFAULT_SUBMITTAL_CHAIN } from '../../src/modules/document-control/submittals/domain/review-chain.js';
import { ParticipationRepository } from '../../src/modules/auth-session/index.js';
import { SubmittalReviewSheets } from '../../src/modules/document-control/submittals/submittal-review-sheet.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { SubmittalReviewRepository } from '../../src/modules/document-control/submittals/submittal-review.repository.js';
import { SubmittalReviewersRepository } from '../../src/modules/document-control/submittals/submittal-reviewers.repository.js';
import { SubmittalSubmitService } from '../../src/modules/document-control/submittals/submittal-submit.service.js';
import type {
  SubmittalAccess,
  SubmittalCaller,
} from '../../src/modules/document-control/submittals/submittal.model.js';
import { SubmittalRepository } from '../../src/modules/document-control/submittals/submittal.repository.js';
import { SubmittalWorkflow } from '../../src/modules/document-control/submittals/submittal.workflow.js';
import {
  type ActorContext,
  InstanceRepository,
  TemplateRepository,
  WorkflowEngineService,
  WorkflowRegistry,
  WorkItemGateway,
} from '../../src/modules/platform/workflow/index.js';
import { everyDayCalendar } from '../../src/modules/platform/workflow/domain/testing.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { MoneyGuard } from '../../src/platform/money-guard/index.js';
import { NumberingService } from '../../src/platform/numbering/numbering.service.js';
import { PartyShortCodes } from '../../src/platform/numbering/party-short-codes.js';
import { type GrantsFixture, IDS, startGrantsFixture } from '../grants/grants-fixture.js';
import { makeCopy } from '../support/made-copies.js';

/** A second contractor with no part in the first one's submittals. `addRival` puts it there. */
const RIVAL = 'd7d7d7d7-d7d7-4d7d-8d7d-d7d7d7d7d7d7';

/** The people of the story: who prepares, who checks for the contractor, who reviews. */
const PEOPLE = {
  engineer: { org: IDS.contractor, role: 'site_engineer' },
  checker: { org: IDS.contractor, role: 'contractor_document_controller' },
  resident: { org: IDS.consultant, role: 'resident_engineer' },
  developer: { org: IDS.client, role: 'developer_representative' },
  manager: { org: IDS.contractor, role: 'project_manager' },
  rival: { org: RIVAL, role: 'contractor_document_controller' },
} as const;
export type Person = keyof typeof PEOPLE;

export const users = Object.fromEntries(
  Object.keys(PEOPLE).map((name) => [name, randomUUID()]),
) as Record<Person, string>;
export const actors = {} as Record<Person, ActorContext>;

const BYTE_SIZE = 10;
const SHA256_HEX_LENGTH = 64;

export type FileStatus = 'pending_upload' | 'quarantined' | 'clean' | 'scan_failed' | 'infected';
export const silent = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};
export const everything: SubmittalAccess = {
  mayView: () => true,
  mayCreate: () => true,
  mayEdit: () => true,
  maySubmit: () => true,
  mayClose: () => true,
  mayDecide: () => true,
};

export let fixture: GrantsFixture;
export let service: SubmittalSubmitService;
export let engine: WorkflowEngineService;
export let workflow: SubmittalWorkflow;
let templates: TemplateRepository;

/** A user with one seat on the project and one role on it. */
/** Takes a person's roles away again, so a later test does not count them. */
export async function unseat(name: Person): Promise<void> {
  await fixture.postgres.adminPool.query(
    `delete from project_member_roles r using project_members m
      where r.project_member_id = m.id and m.user_id = $1`,
    [users[name]],
  );
}

async function grantRole(memberId: string | undefined, role: string): Promise<void> {
  // A role reaches only the disciplines and places its conditions name.
  await fixture.postgres.adminPool.query(
    `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
     values ($1, $2, $3, '{"disciplines": "all", "locations": "all"}')`,
    [IDS.tenantA, memberId, role],
  );
}

export async function seat(name: Person): Promise<void> {
  const admin = fixture.postgres.adminPool;
  const { org, role } = PEOPLE[name];
  const [identity, userId] = [randomUUID(), users[name]];
  const known = await admin.query<{ id: string }>(
    `select id from project_members where user_id = $1`,
    [users[name]],
  );
  if (known.rows[0] !== undefined) return grantRole(known.rows[0].id, role);
  await admin.query(`insert into identity (identity_id, issuer, subject) values ($1, 'test', $2)`, [
    identity,
    name,
  ]);
  await admin.query(
    `insert into users (id, tenant_id, identity_id, display_name) values ($1, $2, $3, $4)`,
    [userId, IDS.tenantA, identity, name],
  );
  await admin.query(
    `insert into memberships (tenant_id, user_id, organisation_id, status)
     values ($1, $2, $3, 'active')`,
    [IDS.tenantA, userId, org],
  );
  const member = await admin.query<{ id: string; participant_id: string }>(
    `insert into project_members (tenant_id, project_id, user_id, participant_id)
     select tenant_id, project_id, $1, id from participants
      where project_id = $2 and organisation_id = $3 returning id, participant_id`,
    [userId, IDS.projectA1, org],
  );
  await grantRole(member.rows[0]?.id, role);
  actors[name] = {
    userId,
    organisationId: org,
    participantId: member.rows[0]?.participant_id ?? '',
  };
}

export async function addRival(): Promise<void> {
  await fixture.postgres.adminPool.query(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'Rival Contracting', '{enabling_contractor}')`,
    [RIVAL, IDS.tenantA],
  );
  await fixture.postgres.adminPool.query(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status,
       access_mode)
     values ($1, $2, $3, 'enabling_contractor', 'active', 'user')`,
    [IDS.tenantA, IDS.projectA1, RIVAL],
  );
  await seat('rival');
}

async function start(publishChain: boolean): Promise<void> {
  // Two transactions at once, as two people would have.
  fixture = await startGrantsFixture({ poolMax: 4 });
  await Promise.all(
    (Object.keys(PEOPLE) as Person[])
      .filter((name) => name !== 'manager' && name !== 'rival')
      .map(seat),
  );

  templates = new TemplateRepository();
  if (publishChain) {
    await fixture.asParty(IDS.contractor, (tx) =>
      templates.publish(tx, {
        tenantId: IDS.tenantA,
        templateKey: '02.submittal_review',
        definition: DEFAULT_SUBMITTAL_CHAIN,
        publishedBy: null,
      }),
    );
  }
  const reviewers = new SubmittalReviewersRepository(new ParticipationRepository());
  const reviews = new SubmittalReviewRepository();
  workflow = new SubmittalWorkflow(
    fixture.grants,
    reviewers,
    reviews,
    new SubmittalReviewSheets(new Outbox(), reviews),
    buildSubmittalTransmittals(
      new NumberingService({ debug: () => undefined }),
      new AuditWriter(),
      systemClock,
      new Outbox(),
    ),
  );
  const registry = new WorkflowRegistry(['submittal'], () => true);
  registry.register({ recordType: 'submittal', module: workflow, resolver: workflow });
  engine = new WorkflowEngineService({
    instances: new InstanceRepository(),
    templates,
    workItems: new WorkItemGateway(),
    modules: registry,
    resolver: registry,
    calendars: { forTransaction: () => Promise.resolve(everyDayCalendar) },
    outbox: new Outbox(),
    audit: new AuditWriter(),
    logger: silent,
    clock: { now: () => new Date() },
    newId: randomUUID,
    moneyGuard: new MoneyGuard({ warn: () => undefined }),
  });
  service = new SubmittalSubmitService({
    repository: new SubmittalRepository(),
    reviewers,
    workflow,
    engine,
    instances: new InstanceRepository(),
    numbering: new NumberingService(silent),
    shortCodes: new PartyShortCodes(),
    audit: new AuditWriter(),
    clock: { now: () => new Date() },
    logger: silent,
  });
}

/** Database, people with seats, the published chain and the service under test. */
export const startSubmitFixture = (): Promise<void> => start(true);
/** The same with no chain published, for a caller that publishes its own. */
export const startSubmitFixtureWithoutChain = (): Promise<void> => start(false);

/** Takes a new upload to `status` along the only steps the database allows. */
async function move(id: string, status: FileStatus): Promise<void> {
  const admin = fixture.postgres.adminPool;
  const set = (next: FileStatus) =>
    admin.query(`update grt_attachments set status = $2 where id = $1`, [id, next]);
  if (status === 'pending_upload') return;
  await admin.query(
    `update grt_attachments set status = 'quarantined', sha256 = $2 where id = $1`,
    [id, 'a'.repeat(SHA256_HEX_LENGTH)],
  );
  if (status !== 'quarantined') await set(status);
}

/** A trade for a shop drawing to name. */
function trade(): Promise<string> {
  const owner = { tenantId: IDS.tenantA, projectId: IDS.projectA1, userId: users.engineer };
  return seedWorkPackage((text, values) => fixture.postgres.adminPool.query(text, values), owner);
}

/** A draft of the contractor, complete unless `bare`, with its required files named. */
export async function draft(
  options: { bare?: boolean; preparedBy?: Person; kind?: 'mas' | 'shop_drawing' } = {},
) {
  const kind = options.kind ?? 'mas';
  const [wbsNodeId, drawingRef] = kind === 'mas' ? [null, null] : [await trade(), 'SD-001'];
  const [submittalId, revisionId] = [randomUUID(), randomUUID()];
  const admin = fixture.postgres.adminPool;
  const [discipline, section, country] =
    options.bare === true ? [null, null, null] : ['ARC', '09 30 00', 'AE'];
  await fixture.asParty(IDS.contractor, async (tx) => {
    await tx.execute(sql`
      insert into submittals (id, tenant_id, project_id, owner_org_id, kind, handler_user_id)
      values (${submittalId}, ${IDS.tenantA}, ${IDS.projectA1}, ${IDS.contractor}, ${kind},
        ${users.engineer})`);
    await tx.execute(sql`
      insert into submittal_revisions (id, tenant_id, project_id, owner_org_id, submittal_id,
        revision_no, title_en, discipline_code, spec_section, country_of_origin, wbs_node_id,
        drawing_ref, created_by)
      values (${revisionId}, ${IDS.tenantA}, ${IDS.projectA1}, ${IDS.contractor}, ${submittalId},
        1, 'Stone', ${discipline}, ${section}, ${country}, ${wbsNodeId}, ${drawingRef},
        ${users[options.preparedBy ?? 'engineer']})`);
    const grant = (type: string, id: string) =>
      tx.execute(sql`
        select pm_grants.grant_record_access(${type}::text, ${id}::uuid, ${IDS.contractor}::uuid,
          'originator')`);
    await grant('submittal', submittalId);
    await grant('submittal_revision', revisionId);
  });
  const file = async (
    role: string | null,
    status: FileStatus = 'clean',
    uploadedBy: Person = 'engineer',
  ) => {
    const id = randomUUID();
    await admin.query(
      `insert into grt_attachments (id, tenant_id, project_id, record_type, record_id,
         uploaded_org_id, uploaded_by, original_filename, declared_content_type, size_bytes,
         storage_key)
       values ($1, $2, $3, 'submittal_revision', $4, $5, $6, 'a.pdf', 'application/pdf', $7, $8)`,
      [
        id,
        IDS.tenantA,
        IDS.projectA1,
        revisionId,
        IDS.contractor,
        users[uploadedBy],
        BYTE_SIZE,
        `test/protected-${id}`,
      ],
    );
    await move(id, status);
    if (status === 'clean') {
      await makeCopy(fixture, { attachmentId: id, revisionId, userId: users[uploadedBy] });
    }
    if (role !== null) {
      await admin.query(
        `insert into submittal_files (tenant_id, project_id, submittal_revision_id, attachment_id,
           role, created_by)
         values ($1, $2, $3, $4, $5, $6)`,
        [IDS.tenantA, IDS.projectA1, revisionId, id, role, users.engineer],
      );
    }
    return id;
  };
  if (options.bare !== true) {
    const required = kind === 'mas' ? ['datasheet', 'compliance_statement'] : ['primary'];
    for (const role of required) await file(role);
  }
  return { submittalId, revisionId, file };
}

export const send = (submittalId: string, who: Person = 'engineer', version = 1) => {
  const actor = actors[who];
  const caller: SubmittalCaller = {
    tenantId: IDS.tenantA,
    userId: actor.userId,
    orgId: actor.organisationId,
  };
  return fixture.database.withScope(
    {
      tenantId: IDS.tenantA,
      projectId: IDS.projectA1,
      partyOrgId: actor.organisationId,
      participantId: actor.participantId,
    },
    (tx) =>
      service.submitIn(tx, caller, actor, IDS.projectA1, everything, {
        id: submittalId,
        expectedRowVersion: version,
        checked: SEEDED_UNCHECKED,
      }),
  );
};

export const seen = (org: string, submittalId: string) =>
  fixture.asParty(org, async (tx) => {
    const found = await tx.execute(sql`select 1 from submittals where id = ${submittalId}`);
    return found.rows.length;
  });
