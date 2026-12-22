import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Principal, ProjectStage } from '@pm/policy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startBlockerApp } from './support/blocker-app.js';
import {
  type BlockerFixture,
  type Company,
  principalOf,
  provisionBlockerFixture,
  role,
} from './support/blocker-fixture.js';
import { createNode, ctxA, PROJECT_A1, TENANT_A } from './support/project-structure-fixture.js';

/** Blockers are site records: their steps follow the project stage (tender design section 2.2). */
let f: BlockerFixture;
let main: Company;
let sub: Company;
let app: NestFastifyApplication;
let caller: Principal | undefined;

beforeAll(async () => {
  f = await provisionBlockerFixture();
  main = await f.company('main_contractor');
  sub = await f.company('enabling_contractor');
  app = await startBlockerApp(f, () => caller);
});

afterAll(async () => {
  await app.close();
  await f.db.postgres.stop();
});

const moveStage = (projectId: string, from: ProjectStage, to: ProjectStage, reasonCode: string) =>
  f.db.adminExec(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, $3, $4, $5, 'Test move', 'contract', gen_random_uuid())`,
    [TENANT_A, projectId, from, to, reasonCode],
  );

async function raise(projectId: string, locationId: string): Promise<string> {
  const input = f.raiseInput(main, sub, { locationId });
  const { blockerId } = await f.as(main, (tx, viewer) => f.service.raise(tx, viewer, input), {
    projectId,
  });
  return blockerId;
}

function step(who: Company, projectId: string, blockerId: string, name: string, version: number) {
  caller = principalOf(who, [role('project_manager', {}, projectId)]);
  return app.inject({
    method: 'POST',
    url: `/api/v1/projects/${projectId}/blockers/${blockerId}/${name}`,
    headers: {
      'if-match': `"${String(version)}"`,
      'idempotency-key': `"${randomUUID()}"`,
    },
    payload: {},
  });
}

/** A project that has not reached construction, with both companies on it. */
async function tenderProject(): Promise<{ projectId: string; locationId: string }> {
  const projectId = randomUUID();
  await f.db.adminExec(
    `insert into projects
     select (jsonb_populate_record(null::projects, to_jsonb(p) || jsonb_build_object(
       'id', $1::uuid, 'code', 'TND', 'stage', 'appointment'))).*
     from projects p where p.id = $2`,
    [projectId, PROJECT_A1],
  );
  for (const company of [main, sub]) {
    await f.db.adminExec(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, status, access_mode)
       values ($1, $2, $3, $4, 'active', 'user')`,
      [TENANT_A, projectId, company.orgId, company.partyType],
    );
  }
  const plot = await createNode(f.db.locations, ctxA, projectId, null, 'plot', 'TC');
  await moveStage(projectId, 'appointment', 'tender', 'opening');
  return { projectId, locationId: plot.id };
}

describe('blocker steps and the project stage', () => {
  it('lets an open blocker be resolved and confirmed after handover starts', async () => {
    const blockerId = await raise(PROJECT_A1, f.towerA);
    await moveStage(PROJECT_A1, 'construction', 'handover', 'guard_met');

    const resolved = await step(sub, PROJECT_A1, blockerId, 'resolve', 1);
    const confirmed = await step(main, PROJECT_A1, blockerId, 'confirm', 2);

    expect([resolved.statusCode, confirmed.statusCode]).toEqual([200, 200]);
    expect(confirmed.json()).toMatchObject({ status: 'closed' });
  });

  it('refuses both before construction without early works', async () => {
    const { projectId, locationId } = await tenderProject();
    const blockerId = await raise(projectId, locationId);

    const early = await step(sub, projectId, blockerId, 'resolve', 1);
    // Resolved behind the guard, so that confirm meets only the stage.
    await f.as(
      sub,
      (tx, viewer) =>
        f.lifecycle.apply(tx, viewer, 'resolve', { blockerId, expectedRowVersion: 1 }),
      { projectId },
    );
    const confirm = await step(main, projectId, blockerId, 'confirm', 2);

    for (const refused of [early, confirm]) {
      expect(refused.statusCode).toBe(422);
      expect(refused.json()).toMatchObject({ code: 'STAGE_GATE_CLOSED' });
    }
  });
});
