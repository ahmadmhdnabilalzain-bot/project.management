import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Principal } from '@pm/policy';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { definition, serial, step } from '../src/modules/platform/workflow/domain/fixtures.js';
import { ProjectTemplates, TemplateRepository } from '../src/modules/platform/workflow/index.js';
import {
  actor,
  createHarness,
  type Harness,
  IDS,
  inScope,
  publishTemplate,
  seedWorld,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';

let postgres: WorkflowPostgres;
let harness: Harness;
let publisher: ProjectTemplates;
const templates = new TemplateRepository();

const KEY = 'wf.project_chain';
const chain = definition(serial(step('review'), step('approve')));
const shorter = definition(serial(step('review')));

const holder = (roleId: 'tenant_admin' | 'read_only_auditor'): Principal => ({
  userId: IDS.userAuthor,
  tenantId: IDS.tenantA,
  orgId: IDS.orgContractor,
  partyType: 'developer',
  hostTenant: true,
  assignments: [{ roleId, scope: { level: 'tenant' } }],
});

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  await publishTemplate(harness, KEY, chain);
  publisher = new ProjectTemplates({
    registry: {
      templateContract: (key) =>
        key === KEY ? { templateKey: KEY, requiredSteps: ['review', 'approve'] } : undefined,
    },
    templates,
    audit: new AuditWriter(),
    logger: { info: () => undefined },
  });
});

afterAll(async () => {
  await postgres.stop();
});

const publish = (principal: Principal, body: unknown) =>
  inScope(harness, actor.author, (tx) =>
    publisher.publishProjectTemplate(tx, { principal, templateKey: KEY, definition: body }),
  );

const versionsStored = async (): Promise<number> =>
  (
    await postgres.adminPool.query<{ n: number }>(
      'select count(*)::int as n from workflow_template_version where template_key = $1',
      [KEY],
    )
  ).rows[0]?.n ?? 0;

describe('publishing a project template', () => {
  it('refuses a definition that lacks a step the module reads, and stores nothing', async () => {
    const before = await versionsStored();
    await expect(publish(holder('tenant_admin'), shorter)).rejects.toMatchObject({
      rule: 'TEMPLATE_INVALID',
    });
    expect(await versionsStored()).toBe(before);
  });

  it('refuses a person without workflow_template:publish', async () => {
    await expect(publish(holder('read_only_auditor'), chain)).rejects.toMatchObject({
      status: 403,
    });
  });

  it('is what this project runs next, while the other project keeps the tenant version', async () => {
    const own = await publish(holder('tenant_admin'), {
      ...definition(serial(step('review'), step('approve'), step('file'))),
    });
    const load = (scope: typeof actor.author, projectId: string) =>
      inScope(harness, scope, (tx) => templates.load(tx, KEY), projectId);
    expect((await load(actor.author, IDS.projectA1)).version).toBe(own.version);
    expect((await load(actor.author, IDS.projectA2)).version).toBe(1);
    // A later tenant version does not take the project's own away.
    await publishTemplate(harness, KEY, definition(serial(step('review'), step('approve'))));
    expect((await load(actor.author, IDS.projectA1)).version).toBe(own.version);
    const started = await inScope(harness, actor.author, (tx) =>
      harness.engine.submit(tx, {
        actor: actor.author,
        record: { type: 'submittal', id: randomUUID() },
        templateKey: KEY,
        factsPublic: {},
      }),
    );
    expect(started.state.templateVersion).toBe(own.version);
    expect(started.state.steps.map((s) => s.key)).toEqual(['review', 'approve', 'file']);
  });

  it('is not held to a tenant version published after the project took its own', async () => {
    await publish(holder('tenant_admin'), chain);
    await publishTemplate(
      harness,
      KEY,
      definition(
        serial(
          step('review'),
          step('tenantGate'),
          step('approve', { constraints: { actorNot: ['step:tenantGate.actor'] } }),
        ),
      ),
    );

    await expect(publish(holder('tenant_admin'), chain)).resolves.toMatchObject({
      templateKey: KEY,
    });
  });

  it('records who published it in the audit log', async () => {
    const own = await publish(holder('tenant_admin'), {
      ...definition(serial(step('review'), step('approve'), step('file'))),
    });
    expect(own.version).toBeGreaterThan(1);
    const { rows } = await postgres.adminPool.query<{ actor_id: string }>(
      `select actor_id from audit_event where action = 'workflow.template_published'`,
    );
    expect(rows.map((row) => row.actor_id)).toContain(IDS.userAuthor);
  });
});
