/**
 * The register, one transmittal and its receipts, through real sessions: the sender, the company
 * addressed, and the two parties that hold nothing of it.
 */
import type { TransmittalDetail, TransmittalList } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import {
  call,
  decided,
  fixture,
  run,
  sentForReview,
  startStory,
  stopStory,
  userOf,
} from '../document-control/submittal-story.fixture.js';

let submittalId: string;
let forward: string;

beforeAll(async () => {
  await startStory();
  submittalId = await sentForReview();
  await decided('checker', submittalId, { outcome: 'approved' });
  const [row] = (await list('resident')).data;
  forward = row?.id ?? '';
}, 240_000);
afterAll(stopStory);

type Who = Parameters<typeof call>[0];

async function list(who: Who, query = ''): Promise<TransmittalList> {
  const response = await call(who, 'GET', `/transmittals${query}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<TransmittalList>();
}

const get = (who: Who, id = forward) => call(who, 'GET', `/transmittals/${id}`);
const acknowledge = (who: Who, id = forward) =>
  call(who, 'POST', `/transmittals/${id}/acknowledge`);

const receipts = async () =>
  (
    await run(
      `select first_viewed_at as viewed, acknowledged_at as acknowledged, acknowledged_by as by
         from transmittal_recipients where transmittal_id = $1`,
      [forward],
    )
  ).rows[0] as { viewed: Date | null; acknowledged: Date | null; by: string | null };

describe('the register', () => {
  it.each(['engineer', 'checker', 'manager', 'resident'] as const)(
    'shows it to the %s',
    async (who) => {
      const { data } = await list(who);

      expect(data).toMatchObject([
        {
          id: forward,
          purpose: 'for_approval',
          trigger: 'forward',
          from: { organisationId: IDS.contractor },
          submittal: { id: submittalId, revisionNo: 1 },
          recipients: [{ organisationId: IDS.consultant, kind: 'to' }],
        },
      ]);
    },
  );

  it('is read only by who submits, not acknowledged', async () => {
    expect((await acknowledge('engineer')).statusCode).toBeGreaterThanOrEqual(403);
    expect((await receipts()).acknowledged).toBeNull();
  });

  it('is closed to a role without the permission, also one of the sending company', async () => {
    const role = (key: string) =>
      run(`update project_member_roles set role_key = $1 where role_key = $2`, [
        key,
        key === 'foreman' ? 'site_engineer' : 'foreman',
      ]);
    await role('foreman');
    try {
      expect((await call('engineer', 'GET', '/transmittals')).statusCode).toBe(404);
      expect((await get('engineer')).statusCode).toBe(404);
    } finally {
      await role('site_engineer');
    }
  });

  it.each(['developer', 'stranger'] as const)('shows the %s nothing of it', async (who) => {
    expect((await list(who)).data).toEqual([]);
    expect((await get(who)).statusCode).toBe(404);
    expect((await acknowledge(who)).statusCode).toBeGreaterThanOrEqual(403);
    expect((await receipts()).acknowledged).toBeNull();
  });

  it('filters, and refuses a cursor it did not make', async () => {
    expect((await list('resident', '?filter[trigger]=return')).data).toEqual([]);
    expect((await list('resident', `?filter[submittalId]=${submittalId}`)).data).toHaveLength(1);
    const bad = await call('resident', 'GET', '/transmittals?cursor=nonsense');
    expect(bad.statusCode).toBe(400);
  });

  it('pages', async () => {
    const second = await sentForReview();
    await decided('checker', second, { outcome: 'approved' });

    const first = await list('resident', '?limit=1');
    const next = await list('resident', `?limit=1&cursor=${first.page.nextCursor ?? ''}`);

    expect(first.data).toMatchObject([{ submittal: { id: second } }]);
    expect(next.data).toMatchObject([{ id: forward }]);
    expect(next.page.nextCursor).toBeNull();
  });
});

describe('the receipts', () => {
  it('are not written by the sender’s look', async () => {
    const response = await get('checker');

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ canAcknowledge: false });
    expect(response.json<TransmittalDetail>().items.length).toBeGreaterThan(0);
    expect((await receipts()).viewed).toBeNull();
    expect((await acknowledge('manager')).statusCode).toBe(403);
    expect((await receipts()).acknowledged).toBeNull();
  });

  it('are not written for a suspended company, which only reads', async () => {
    const status = (value: string) =>
      run(`update participants set status = $2 where organisation_id = $1`, [
        IDS.consultant,
        value,
      ]);
    await status('suspended');
    try {
      expect((await get('resident')).statusCode).toBe(200);
      expect((await acknowledge('resident')).statusCode).toBe(403);
      expect(await receipts()).toMatchObject({ viewed: null, acknowledged: null });
    } finally {
      await status('active');
    }
  });

  it('cannot be signed in the name of another person, whatever writes it', async () => {
    const sign = (acting: Who | undefined, named: Who) =>
      fixture.database.withScope(
        {
          tenantId: IDS.tenantA,
          projectId: IDS.projectA1,
          partyOrgId: IDS.consultant,
          ...(acting === undefined ? {} : { principalKeys: [`user:${userOf(acting)}`] }),
        },
        (tx) =>
          tx.execute(
            sql`update transmittal_recipients set acknowledged_at = now(),
              acknowledged_by = ${userOf(named)} where transmittal_id = ${forward}`,
          ),
      );

    for (const attempt of [sign('resident', 'manager'), sign(undefined, 'resident')]) {
      await expect(attempt).rejects.toMatchObject({
        cause: { message: 'transmittal_acknowledged_by_another' },
      });
    }
    expect((await receipts()).acknowledged).toBeNull();
  });

  it('keep the recipient’s first look, and one acknowledgement', async () => {
    const seen = (await get('resident')).json<TransmittalDetail>();
    expect(seen).toMatchObject({ canAcknowledge: true });
    const { viewed } = await receipts();
    expect(viewed).not.toBeNull();

    const done = await acknowledge('resident');
    expect(done.statusCode, done.body).toBe(200);
    expect(done.json()).toMatchObject({ canAcknowledge: false });
    const first = await receipts();
    expect(first).toMatchObject({ viewed, by: userOf('resident') });

    expect((await acknowledge('resident')).statusCode).toBe(200);
    expect(await receipts()).toEqual(first);
    const audit = await run(
      `select actor_id from audit_event where action = 'transmittal.acknowledged'`,
      [],
    );
    expect(audit.rows).toEqual([{ actor_id: userOf('resident') }]);
  });
});

/** Last: it narrows the reviewer's role. */
describe('a person limited to another discipline', () => {
  it('does not see what was passed on in this one', async () => {
    await run(
      `update project_member_roles set abac_conditions =
         '{"disciplines": ["MEP"], "locations": "all"}' where role_key = 'resident_engineer'`,
      [],
    );

    expect((await list('resident')).data).toEqual([]);
    expect((await get('resident')).statusCode).toBe(404);
  });
});
