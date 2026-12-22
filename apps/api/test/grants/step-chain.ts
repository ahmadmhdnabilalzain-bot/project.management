import { sql } from 'drizzle-orm';
import type pg from 'pg';
import { expect, vi } from 'vitest';
import { type GrantsFixture, IDS, newId } from './grants-fixture.js';
import { SHEET, SHEET_REVISION } from './sample-review.js';

// Builds sheets, approval chains and decisions for the step-grant tests.

export const USER = 'e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1';

export interface Step {
  readonly org?: string | readonly string[];
  readonly status?: 'pending' | 'open' | 'decided';
  /** Steps of one stage run side by side; by default each step is a stage of its own. */
  readonly stage?: number;
  readonly cycle?: number;
  /** The record type of the instance, to put it on something that is not a sheet. */
  readonly recordType?: string;
}

export function stepChains(fixture: () => GrantsFixture) {
  const admin = () => fixture().postgres.adminPool;

  /** A sheet and its first revision, both held by the contractor alone. */
  async function newSheet(): Promise<{ sheet: string; revision: string }> {
    const sheet = newId();
    const revision = newId();
    await fixture().asParty(IDS.contractor, async (tx) => {
      await tx.execute(sql`insert into grt_sample_sheet (id, tenant_id, project_id)
        values (${sheet}, ${IDS.tenantA}, ${IDS.projectA1})`);
      await tx.execute(sql`insert into grt_sample_sheet_revision (id, tenant_id, project_id, sheet_id)
        values (${revision}, ${IDS.tenantA}, ${IDS.projectA1}, ${sheet})`);
      for (const [type, id] of [
        [SHEET, sheet],
        [SHEET_REVISION, revision],
      ]) {
        await tx.execute(
          sql`select pm_grants.grant_record_access(${type}::text, ${id}::uuid, ${IDS.contractor}::uuid, 'originator')`,
        );
      }
    });
    return { sheet, revision };
  }

  /** An instance on the sheet with these steps, written by the superuser. Returns the step ids. */
  async function chain(sheet: string, ...steps: Step[]): Promise<[string, string, string]> {
    const instance = newId();
    const recordType = steps[0]?.recordType ?? SHEET;
    await admin().query(
      `insert into grt_workflow_instance (id, tenant_id, project_id, record_type, record_id,
         template_key, template_version, cycle, submitter_id, submitter_organisation_id, submitter_ids)
       values ($1, $2, $3, $4, $5, 'sample.review', 1, $8, $6, $7, jsonb_build_array($9::text))`,
      [
        instance,
        IDS.tenantA,
        IDS.projectA1,
        recordType,
        sheet,
        USER,
        IDS.contractor,
        Math.max(1, ...steps.map((step) => step.cycle ?? 1)),
        USER,
      ],
    );
    const ids: string[] = [];
    for (const [index, step] of steps.entries()) {
      const id = newId();
      const status = step.status ?? 'open';
      const orgs = typeof step.org === 'string' ? [step.org] : (step.org ?? [IDS.consultant]);
      await admin().query(
        `insert into grt_workflow_step (id, tenant_id, project_id, instance_id, record_type, record_id,
           step_key, stage_index, cycle, template_version, status, outcome, candidates)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1, $10, $11, $12::jsonb)`,
        [
          id,
          IDS.tenantA,
          IDS.projectA1,
          instance,
          recordType,
          sheet,
          `step${String(index)}`,
          step.stage ?? index,
          step.cycle ?? 1,
          status,
          status === 'decided' ? 'approved' : null,
          JSON.stringify(orgs.map((organisationId) => ({ userId: USER, organisationId }))),
        ],
      );
      ids.push(id);
    }
    return ids as [string, string, string];
  }

  /** Records a decision on a step: by `org`, or by the system (`null`: deemed accepted). */
  async function decide(step: string, org: string | null): Promise<void> {
    const outcome = org === null ? 'deemed_accepted' : 'approved';
    await admin().query(
      `update grt_workflow_step set status = 'decided', outcome = $2 where id = $1`,
      [step, outcome],
    );
    await admin().query(
      `insert into grt_workflow_decision (id, tenant_id, project_id, instance_id, step_id, step_key,
         cycle, actor_id, actor_organisation_id, outcome, decided_at, record_type, record_id)
       select $2, s.tenant_id, s.project_id, s.instance_id, s.id, s.step_key, s.cycle, $3, $4, $5,
         now(), s.record_type, s.record_id
       from grt_workflow_step s where s.id = $1`,
      [step, newId(), org === null ? null : USER, org, outcome],
    );
  }

  const open = async (step: string): Promise<void> => {
    await admin().query(`update grt_workflow_step set status = 'open' where id = $1`, [step]);
  };

  const pass = (caller: string, step: string, record: string, type = SHEET) =>
    fixture().asParty(caller, (tx) =>
      fixture().grants.grantToOpenStep(
        tx,
        { userId: IDS.user },
        { stepId: step, recordType: type, recordId: record },
      ),
    );

  const give = (record: string, org: string, role: 'reviewer' | 'copy') =>
    fixture().asParty(IDS.contractor, (tx) =>
      fixture().grants.grant(
        tx,
        { userId: IDS.user },
        { recordType: SHEET, recordId: record, orgId: org, grantRole: role },
      ),
    );

  const grantsOn = async (record: string) => {
    const { rows } = await admin().query<{ org_id: string; grant_role: string; by: string }>(
      `select org_id, grant_role, granted_by_org_id as by from record_party_grant
        where record_id = $1 and grant_role <> 'originator' order by org_id`,
      [record],
    );
    return rows;
  };

  /** Runs `second` while `first` holds its transaction open; commits once `second` waits on a lock. */
  async function overlapping(
    first: (client: pg.PoolClient) => Promise<unknown>,
    second: () => Promise<unknown>,
  ): Promise<unknown> {
    const client = await admin().connect();
    try {
      await client.query('begin');
      await first(client);
      const outcome = second().catch((error: unknown) => error);
      // Asked on the first connection: the pool has none to spare, and pg_locks is never cached.
      await vi.waitFor(async () => {
        const waiting = await client.query(
          `select 1 from pg_locks where locktype = 'advisory' and not granted`,
        );
        expect(waiting.rowCount).toBe(1);
      });
      await client.query('commit');
      return await outcome;
    } finally {
      await client.query('rollback');
      client.release();
    }
  }

  return { newSheet, chain, decide, open, pass, give, grantsOn, overlapping };
}
