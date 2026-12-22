import { sql } from 'drizzle-orm';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type GrantsFixture, IDS, newId, startGrantsFixture } from './grants-fixture.js';
import { sampleReviewSql, SHEET } from './sample-review.js';
import { stepChains } from './step-chain.js';

// pm_grants.grant_step_reviewer_access (P-GRT2): what a second connection can change under it, and
// the refusals that need more than one bad argument.

let fixture: GrantsFixture;

beforeAll(async () => {
  fixture = await startGrantsFixture();
  await fixture.postgres.adminPool.query(await sampleReviewSql());
  await fixture.postgres.adminPool.query(
    `insert into workflow_template_version (tenant_id, template_key, version, definition, definition_hash)
     values ($1, 'sample.review', 1, '{}'::jsonb, repeat('0', 64))`,
    [IDS.tenantA],
  );
});

afterAll(async () => {
  await fixture.stop();
});

const admin = () => fixture.postgres.adminPool;
const { newSheet, chain, decide, open, pass, give, grantsOn, overlapping } = stepChains(
  () => fixture,
);
const refused = (reason: string) => ({ reason });

const setParty = (org: string, change: string) =>
  admin().query(
    `update participants set ${change} where organisation_id = $1 and project_id = $2`,
    [org, IDS.projectA1],
  );

describe('a removal and a step grant at the same time', () => {
  // The removal is the plain update a module makes: the trigger of P-GRTX takes the project lock.
  const remove = (org: string) => (client: pg.PoolClient) =>
    client.query(
      `update participants set status = 'removed' where organisation_id = $1 and project_id = $2`,
      [org, IDS.projectA1],
    );

  it('waits for the removal of the company of the step and then refuses', async () => {
    const { sheet } = await newSheet();
    const [step] = await chain(sheet, {});
    try {
      const outcome = await overlapping(remove(IDS.consultant), () =>
        pass(IDS.contractor, step, sheet),
      );

      expect(outcome).toMatchObject(refused('GRANTEE_NOT_PARTICIPANT'));
      expect(await grantsOn(sheet)).toEqual([]);
    } finally {
      await setParty(IDS.consultant, "status = 'active'");
    }
  });

  it('waits for the removal of the calling company and then refuses', async () => {
    const { sheet } = await newSheet();
    // The consultant decided the first stage and passes on to the client: no sole originator.
    const [first, second] = await chain(
      sheet,
      { status: 'pending' },
      { org: IDS.client, status: 'pending' },
    );
    await give(sheet, IDS.consultant, 'reviewer');
    await decide(first, IDS.consultant);
    await open(second);
    try {
      const outcome = await overlapping(remove(IDS.consultant), () =>
        pass(IDS.consultant, second, sheet),
      );

      expect(outcome).toMatchObject(refused('CALLER_NOT_LIVE'));
    } finally {
      await setParty(IDS.consultant, "status = 'active'");
    }
  });

  it('treats a grant made while a suspension is uncommitted as granted before it', async () => {
    const { sheet } = await newSheet();
    const [step] = await chain(sheet, {});
    const client = await admin().connect();
    try {
      await client.query('begin');
      await client.query(
        `update participants set status = 'suspended' where organisation_id = $1 and project_id = $2`,
        [IDS.consultant, IDS.projectA1],
      );
      // A suspension keeps grants, so it takes no lock and the grant does not wait.
      await expect(pass(IDS.contractor, step, sheet)).resolves.toMatchObject({ changed: true });
      await client.query('commit');

      expect(await grantsOn(sheet)).toHaveLength(1);
    } finally {
      await client.query('rollback');
      client.release();
      await setParty(IDS.consultant, "status = 'active'");
    }
  });

  it('makes a removal wait for the grant, and the removal then takes it away', async () => {
    const { sheet } = await newSheet();
    const [step] = await chain(sheet, {});
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let granted = (): void => undefined;
    const done = new Promise<void>((resolve) => (granted = resolve));
    const granting = fixture.asParty(IDS.contractor, async (tx) => {
      await fixture.grants.grantToOpenStep(
        tx,
        { userId: IDS.user },
        { stepId: step, recordType: SHEET, recordId: sheet },
      );
      granted();
      await held;
    });
    await done;
    const client = await admin().connect();
    try {
      await client.query(`set lock_timeout = '500ms'`);
      const remove = `update participants set status = 'removed'
        where organisation_id = $1 and project_id = $2`;
      await expect(client.query(remove, [IDS.consultant, IDS.projectA1])).rejects.toMatchObject({
        code: '55P03',
      });
      release();
      await granting;
      await client.query(remove, [IDS.consultant, IDS.projectA1]);

      expect(await grantsOn(sheet)).toEqual([]);
    } finally {
      release();
      await client.query('reset lock_timeout');
      client.release();
      await setParty(IDS.consultant, "status = 'active'");
    }
  });

  it('waits for another writer of the same record', async () => {
    const { sheet } = await newSheet();
    const [step] = await chain(sheet, {});

    const outcome = await overlapping(
      (client) =>
        client.query(
          `select pg_advisory_xact_lock(hashtextextended('pm.grants:' || $1::text || ':' || $2::text || ':' || $3::text, 0))`,
          [IDS.tenantA, SHEET, sheet],
        ),
      () => pass(IDS.contractor, step, sheet),
    );

    expect(outcome).toMatchObject({ changed: true });
  });
});

describe('who is calling', () => {
  it('refuses a caller whose participation has no login, whatever it holds', async () => {
    const { sheet } = await newSheet();
    const [step] = await chain(sheet, {});
    await admin().query(
      `insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
       values ($1, $2, $3, $4, $5, 'originator', $5)`,
      [IDS.tenantA, IDS.projectA1, SHEET, sheet, IDS.subcontractor],
    );

    await expect(pass(IDS.subcontractor, step, sheet)).rejects.toMatchObject(
      refused('CALLER_NOT_LIVE'),
    );
  });

  it('refuses a caller whose participation is deleted', async () => {
    const { sheet } = await newSheet();
    const [step] = await chain(sheet, {});
    // The removal trigger guards sole originators, so it is off while the row is bent.
    await admin().query('alter table participants disable trigger user');
    try {
      await setParty(IDS.contractor, 'deleted_at = now()');
      await expect(pass(IDS.contractor, step, sheet)).rejects.toMatchObject(
        refused('CALLER_NOT_LIVE'),
      );
    } finally {
      await setParty(IDS.contractor, 'deleted_at = null');
      await admin().query('alter table participants enable trigger user');
    }
  });

  it('does not take any other system writer for the timer', async () => {
    const { sheet } = await newSheet();
    const [step] = await chain(sheet, {});
    await setParty(IDS.contractor, "status = 'suspended'");
    try {
      await expect(
        fixture.asParty(IDS.contractor, async (tx) => {
          await tx.execute(sql`select set_config('app.system_writer', 'another_job', true)`);
          await tx.execute(
            sql`select * from pm_grants.grant_step_reviewer_access(${step}::uuid, ${SHEET}::text, ${sheet}::uuid)`,
          );
        }),
      ).rejects.toMatchObject({ cause: { code: 'GR014' } });
    } finally {
      await setParty(IDS.contractor, "status = 'active'");
    }
  });
});

describe('what the caller holds', () => {
  it('does not count a grant of another type on the same id', async () => {
    const { sheet } = await newSheet();
    const [step] = await chain(sheet, {});
    await admin().query(
      `insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
       values ($1, $2, 'sample_other', $3, $4, 'originator', $4)`,
      [IDS.tenantA, IDS.projectA1, sheet, IDS.client],
    );

    await expect(pass(IDS.client, step, sheet)).rejects.toMatchObject(refused('RECORD_NOT_FOUND'));
  });

  it('answers "not found" for a record that is gone, whatever grant is left over', async () => {
    const { sheet, revision } = await newSheet();
    const [step] = await chain(sheet, {});
    await admin().query('delete from grt_sample_sheet_revision where id = $1', [revision]);
    await admin().query('delete from grt_sample_sheet where id = $1', [sheet]);

    await expect(pass(IDS.contractor, step, sheet)).rejects.toMatchObject(
      refused('RECORD_NOT_FOUND'),
    );
  });

  it('takes several people of one company on a step as one company', async () => {
    const { sheet } = await newSheet();
    const [step] = await chain(sheet, { org: [IDS.consultant, IDS.consultant] });
    await admin().query(
      `update grt_workflow_step set candidates = jsonb_build_array(
         jsonb_build_object('userId', $2::text, 'organisationId', $4::text),
         jsonb_build_object('userId', $3::text, 'organisationId', $4::text))
       where id = $1`,
      [step, newId(), newId(), IDS.consultant],
    );

    await expect(pass(IDS.contractor, step, sheet)).resolves.toMatchObject({
      orgId: IDS.consultant,
    });
  });
});
