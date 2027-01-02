/**
 * The database's own rules for the opening (design tender.md 4.6), asked directly as the
 * application role. Each case changes one fact inside a transaction and rolls it back.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeAuthApps } from './support/auth-session-harness.js';
import { type Bidders, bidders, type Competitor } from './support/tender-bidders.js';
import { PROJECT, TENANT, tendersUrl, writeHeaders } from './support/tender-world.js';

let world: Bidders;
let openingId: string;

type Row = Record<string, unknown>;
interface Session {
  /** As the platform owner, with triggers and foreign keys off: arranges the case. */
  readonly arrange: (statement: string) => Promise<Row[]>;
  /** As the platform owner with triggers on: what a trigger answers. */
  readonly owner: (statement: string) => Promise<Row[]>;
  /** As the application, in the scope of one company. */
  readonly app: (statement: string, participant?: string) => Promise<Row[]>;
}

async function rolledBack<T>(work: (session: Session) => Promise<T>): Promise<T> {
  const client = await world.fixture.adminPool.connect();
  const run = async (statement: string) => (await client.query<Row>(statement)).rows;
  const as = async (replication: 'replica' | 'origin', role: string, statement: string) => {
    // Only the platform owner may switch the triggers, so the role is dropped first.
    await client.query('reset role');
    await client.query(`set local session_replication_role = ${replication}`);
    await client.query(`set local role ${role}`);
    return run(statement);
  };
  try {
    await client.query('begin');
    return await work({
      arrange: (statement) => as('replica', 'none', statement),
      owner: (statement) => as('origin', 'none', statement),
      app: async (statement, participant = world.members.developer.participantId) => {
        await client.query(
          `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true),
                  set_config('app.participant_id', $3, true)`,
          [TENANT, PROJECT, participant],
        );
        return as('origin', 'pm_app', statement);
      },
    });
  } finally {
    await client.query('rollback');
    client.release();
  }
}

const sealedFor = () =>
  `select outcome, envelope_id as id, sha, bid_id as "bidId"
     from public.sealed_envelopes_for_opening('${world.tenderId}', '${openingId}')`;

const outcomeAfter = (change: string, participant?: string) =>
  rolledBack(async ({ arrange, app }) => {
    if (change !== '') await arrange(change);
    const [row] = await app(sealedFor(), participant);
    return row?.['outcome'];
  });

const confirmation = (who: 'developer' | 'consultant') =>
  `opening_id = '${openingId}' and participant_id = '${world.members[who].participantId}'`;

const submit = async (company: Competitor, rate: string) => {
  await company.acknowledge(world.tenderId);
  await company.save(world.tenderId, 0, { rate, method: 'Block by block' });
  const done = await company.submit(world.tenderId, 1);
  expect(done.statusCode, done.body).toBe(200);
};

beforeAll(async () => {
  world = await bidders();
  await submit(world.gulf, '100');
  await submit(world.desert, '250');
  await world.alter(
    `update tenders set status = 'closed', bid_deadline = now() - interval '1 second',
            clarification_deadline = now() - interval '2 seconds'
      where id = $1`,
  );
  const started = await world.members.developer.browser.request(
    'POST',
    `${tendersUrl()}/${world.tenderId}/openings`,
    writeHeaders({ 'idempotency-key': `"${randomUUID()}"` }),
    undefined,
    { envelopeKind: 'single' },
  );
  expect(started.statusCode, started.body).toBe(200);
  openingId = started.json<{ id: string }>().id;
  // Both confirmations as the service writes them, without the last one opening anything.
  for (const [who, role] of [
    ['developer', 'employer'],
    ['consultant', 'runner'],
  ] as const) {
    await world.run(
      `insert into tender_opening_confirmations
         (tenant_id, project_id, tender_id, opening_id, participant_id, user_id,
          tender_party_role)
       select tenant_id, project_id, tender_id, id, $2, $3, $4
         from tender_openings where id = $1`,
      [openingId, world.members[who].participantId, world.members[who].userId, role],
    );
  }
});

afterAll(async () => {
  await closeAuthApps();
  await world.stop();
});

describe('when the ciphertext leaves the database', () => {
  it('gives the standing envelopes once everything holds', async () => {
    await rolledBack(async ({ app }) => {
      const rows = await app(sealedFor());

      expect(rows.map((row) => row['outcome'])).toEqual(['ready', 'ready', 'ready', 'ready']);
    });
  });

  it.each([
    ['too_early', () => `update tenders set bid_deadline = now() + interval '1 hour'`],
    ['too_early', () => `update tenders set status = 'issued'`],
    ['already', () => `update tender_openings set status = 'opened', opened_at = now()`],
    ['not_qualified', () => `update tender_openings set envelope_kind = 'commercial'`],
    [
      'quorum',
      () => `delete from tender_opening_confirmations where ${confirmation('consultant')}`,
    ],
    // Two people, but both of the client's side.
    [
      'quorum',
      () =>
        `update tender_opening_confirmations set tender_party_role = 'employer'
          where ${confirmation('consultant')}`,
    ],
    ['blocked', () => `update tenders set min_bidders = 3`],
    ['quorum', () => `update tender_openings set quorum_required = 3`],
  ])('answers %s and no ciphertext', async (outcome, change) => {
    await rolledBack(async ({ arrange, app }) => {
      await arrange(change());

      const rows = await app(sealedFor());

      expect(rows).toEqual([{ outcome, id: null, sha: null, bidId: null }]);
    });
  });

  it('opens fewer bids than asked once a reason is recorded', async () => {
    await rolledBack(async ({ arrange, app }) => {
      await arrange(`update tenders set min_bidders = 3`);
      await arrange(`update tender_openings set reason = 'Two companies only.'`);

      const [row] = await app(sealedFor());

      expect(row?.['outcome']).toBe('ready');
    });
  });

  it('answers nothing to a company that did not confirm', async () => {
    const { otherContractor, consultant } = world.members;

    await expect(outcomeAfter('', otherContractor.participantId)).resolves.toBe('missing');
    await expect(
      outcomeAfter(
        `delete from tender_opening_confirmations
          where participant_id = '${consultant.participantId}'`,
        consultant.participantId,
      ),
    ).resolves.toBe('missing');
  });

  it('gives the newest submitted version of each envelope', async () => {
    await rolledBack(async ({ arrange, app }) => {
      await arrange(
        `insert into bid_envelopes
         select (jsonb_populate_record(e, jsonb_build_object(
                   'id', gen_random_uuid(), 'version_no', e.version_no + 100))).*
           from bid_envelopes e where e.state = 'submitted'`,
      );
      const newest = await arrange(`select id from bid_envelopes where version_no > 100`);

      const rows = await app(sealedFor());

      expect(rows.map((row) => row['id']).sort()).toEqual(newest.map((row) => row['id']).sort());
    });
  });

  it('leaves out the bid that was withdrawn', async () => {
    await rolledBack(async ({ arrange, app }) => {
      await arrange(
        `update bids set status = 'withdrawn' where bidder_org_id = '${world.gulf.orgId}'`,
      );
      await arrange(`update tenders set min_bidders = 1`);

      const rows = await app(sealedFor());

      expect(rows).toHaveLength(2);
    });
  });
});

describe('when the rows come back', () => {
  const write = (rows: unknown) =>
    `select public.write_opened_rows('${world.tenderId}', '${openingId}',
       '${JSON.stringify(rows)}'::jsonb) as outcome`;

  async function given(app: Session['app']): Promise<Given> {
    const sealed = await app(sealedFor());
    return {
      envelopes: sealed.map(({ id, sha }) => ({ id, sha })),
      bids: [...new Set(sealed.map((row) => row['bidId']))].map((bidId) => ({ bidId })),
    };
  }

  it.each([
    ['a hash differs', (g: Given) => (g.envelopes[0] = { ...g.envelopes[0], sha: 'f'.repeat(64) })],
    ['an envelope is missing', (g: Given) => g.envelopes.pop()],
    ['an envelope is extra', (g: Given) => g.envelopes.push({ id: randomUUID(), sha: 'a' })],
    ['a bid is missing', (g: Given) => g.bids.pop()],
    ['a bid comes twice', (g: Given) => g.bids.push({ ...g.bids[0] })],
    ['one bid stands in for another', (g: Given) => (g.bids[1] = { ...g.bids[0] })],
  ])('refuses them when %s', async (_case, spoil) => {
    await rolledBack(async ({ owner, app }) => {
      const rows = await given(app);
      spoil(rows);

      const [answer] = await app(write(rows));

      expect(answer).toEqual({ outcome: 'changed' });
      const [tender] = await owner(`select status from tenders where id = '${world.tenderId}'`);
      expect(tender).toEqual({ status: 'closed' });
    });
  });

  it('refuses them when the opening may not happen, and writes nothing', async () => {
    await rolledBack(async ({ arrange, owner, app }) => {
      const rows = await given(app);
      await arrange(`update tenders set bid_deadline = now() + interval '1 hour'`);

      const [answer] = await app(write(rows));

      expect(answer).toEqual({ outcome: 'too_early' });
      await expect(owner(`select 1 from tender_opening_entries`)).resolves.toEqual([]);
    });
  });
});

interface Given {
  envelopes: { id?: unknown; sha?: unknown }[];
  bids: { bidId?: unknown }[];
}

describe('the walls behind the functions', () => {
  const scoped = () => `'${TENANT}', '${world.tenderId}'`;

  it.each([
    'bid_technical_answers',
    'tender_opening_entries',
    'bid_qualifications',
    'bid_boq_lines',
    'bid_securities',
    'tender_opening_entries_commercial',
  ])('lets no row into %s before its envelope is opened', async (table) => {
    await rolledBack(async ({ owner }) => {
      await expect(
        owner(`insert into ${table} (tenant_id, tender_id) values (${scoped()})`),
      ).rejects.toThrow('this envelope is not open');
    });
  });

  it.each([
    'bid_qualifications',
    'bid_boq_lines',
    'bid_securities',
    'tender_opening_entries_commercial',
  ])('keeps %s shut when only the technical envelopes are open', async (table) => {
    await rolledBack(async ({ arrange, owner }) => {
      await arrange(
        `update tender_openings set envelope_kind = 'technical', status = 'opened',
                opened_at = now()`,
      );

      await expect(
        owner(`insert into ${table} (tenant_id, tender_id) values (${scoped()})`),
      ).rejects.toThrow('this envelope is not open');
    });
  });

  it.each(['opened', 'technical_opened'])(
    'moves a tender to %s by the opening only',
    async (status) => {
      await rolledBack(async ({ owner }) => {
        await expect(
          owner(`update tenders set status = '${status}' where id = '${world.tenderId}'`),
        ).rejects.toThrow('only the opening opens a tender');
      });
    },
  );

  it('does not let an opened tender go back', async () => {
    await rolledBack(async ({ arrange, owner }) => {
      await arrange(`update tenders set status = 'opened' where id = '${world.tenderId}'`);

      await expect(
        owner(`update tenders set status = 'closed' where id = '${world.tenderId}'`),
      ).rejects.toThrow('only the opening opens a tender');
    });
  });

  it('does not let a tender start opened', async () => {
    await rolledBack(async ({ app, owner }) => {
      // The scope other triggers of the table ask for.
      await app('select 1', world.members.consultant.participantId);
      // A copy of the real tender, so that no other rule of a new row refuses it first.
      await expect(
        owner(
          `insert into tenders
           select (jsonb_populate_record(t, jsonb_build_object(
                     'id', gen_random_uuid(), 'status', 'opened', 'reference', 'TND-COPY'))).*
             from tenders t where id = '${world.tenderId}'`,
        ),
      ).rejects.toThrow('only the opening opens a tender');
    });
  });

  it.each([
    ['ciphertext', 'select ciphertext from bid_envelopes'],
    ['wrapped keys', 'select wrapped_dek from bid_envelopes'],
    [
      'the rule check',
      `select public.tender_opening_refusal(gen_random_uuid(), gen_random_uuid())`,
    ],
  ])('gives the application no way to %s of its own', async (_what, statement) => {
    await rolledBack(async ({ app }) => {
      await expect(app(statement)).rejects.toThrow('permission denied');
    });
  });
});
