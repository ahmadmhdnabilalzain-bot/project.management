/**
 * The transmittals a submittal's own steps write (design 02 §2.8), through the real routes and
 * sessions: one for each time it passes to another company, and none inside one company.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SUBMITTAL_CHAIN_WITHOUT_SIGNATURE } from '../../src/modules/document-control/submittals/domain/review-chain.js';
import { heldTransmittalsConsumer } from '../../src/modules/document-control/transmittals/send-held-on-activation.consumer.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { recordingLogger, signedEnvelopeFor } from '../events/support.js';
import { TemplateRepository } from '../../src/modules/platform/workflow/index.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { RecordGrantService } from '../../src/platform/grants/record-grant.service.js';
import { IDS } from '../grants/grants-fixture.js';
import {
  commanded,
  decide,
  decided,
  fixture,
  openStep,
  read,
  run,
  sentBack,
  sentForReview,
  startStory,
  stopStory,
  userOf,
} from '../document-control/submittal-story.fixture.js';

beforeAll(startStory, 240_000);
afterAll(stopStory);

const transmittalsOf = async (submittalId: string) =>
  (
    await run(
      `select t.trigger, t.purpose, t.owner_org_id as "from", t.recipient_org_id as "to",
              t.issued_by as "by", t.id,
              (select count(*)::int from transmittal_items i where i.transmittal_id = t.id) as items
         from transmittals t
         join submittal_revisions r on r.id = t.submittal_revision_id
        where r.submittal_id = $1
        order by t.created_at, t.recipient_org_id`,
      [submittalId],
    )
  ).rows as {
    trigger: string;
    purpose: string;
    from: string;
    to: string;
    by: string;
    id: string;
    items: number;
  }[];

const filesOf = async (submittalId: string) => (await read('engineer', submittalId)).files.length;

const toTheConsultant = async () => {
  const id = await sentForReview();
  await decided('checker', id, { outcome: 'approved' });
  return id;
};

const passed = (transmittals: Awaited<ReturnType<typeof transmittalsOf>>) =>
  transmittals.map(({ trigger, from, to }) => [trigger, from, to]);

describe('the contractor’s own check', () => {
  it('passes nothing to anyone', async () => {
    const id = await sentForReview();

    expect(await transmittalsOf(id)).toEqual([]);
  });
});

describe('the forward to the consultant', () => {
  it('is recorded for the consultant and nobody else, with the files sent', async () => {
    const id = await toTheConsultant();

    const [transmittal, ...others] = await transmittalsOf(id);
    expect(others).toEqual([]);
    expect(transmittal).toMatchObject({
      trigger: 'forward',
      purpose: 'for_approval',
      from: IDS.contractor,
      to: IDS.consultant,
      by: userOf('checker'),
      items: await filesOf(id),
    });
    const seenBy = async (orgId: string) =>
      (
        await fixture.asParty(orgId, (tx) =>
          tx.execute(`select id from transmittals where id = '${transmittal?.id ?? ''}'`),
        )
      ).rows.length;
    expect(await seenBy(IDS.consultant)).toBe(1);
    expect(await seenBy(IDS.contractor)).toBe(1);
    expect(await seenBy(IDS.client)).toBe(0);
  });
});

describe('a decision', () => {
  it('that sends the submittal back is recorded for the contractor', async () => {
    const id = await sentBack();

    const transmittals = await transmittalsOf(id);
    expect(passed(transmittals)).toEqual([
      ['forward', IDS.contractor, IDS.consultant],
      ['return', IDS.consultant, IDS.contractor],
    ]);
    expect(transmittals[1]).toMatchObject({ purpose: 'for_information', by: userOf('resident') });
  });

  it('that approves it is recorded once', async () => {
    const id = await toTheConsultant();

    await decided('resident', id, { outcome: 'approved_with_comments', comment: 'Seal joints.' });

    expect(passed(await transmittalsOf(id))).toEqual([
      ['forward', IDS.contractor, IDS.consultant],
      ['return', IDS.consultant, IDS.contractor],
    ]);
  });
});

describe('a withdrawal', () => {
  it('records nothing more, and keeps what was sent', async () => {
    const id = await toTheConsultant();

    await commanded('manager', id, 'withdraw');

    expect(passed(await transmittalsOf(id))).toEqual([['forward', IDS.contractor, IDS.consultant]]);
  });
});

describe('a hand-off whose transmittal cannot be written', () => {
  it('does not happen', async () => {
    const id = await sentForReview();
    await run(
      `create function refuse_transmittal() returns trigger language plpgsql
         as $$ begin raise exception 'no transmittal today'; end $$`,
      [],
    );
    await run(
      `create trigger refuse_transmittal before insert on transmittals
         for each row execute function refuse_transmittal()`,
      [],
    );
    try {
      const refused = await decide('checker', id, { outcome: 'approved' });

      expect(refused.statusCode, refused.body).toBe(500);
      // The check is still open and nothing reached the consultant.
      expect((await openStep('checker', id)).stepKey).toBe('contractorCheck');
      expect(await transmittalsOf(id)).toEqual([]);
    } finally {
      await run('drop trigger refuse_transmittal on transmittals', []);
      await run('drop function refuse_transmittal()', []);
    }
  });
});

const contractorStands = (status: string) =>
  run(`update participants set status = $1 where project_id = $2 and organisation_id = $3`, [
    status,
    IDS.projectA1,
    IDS.contractor,
  ]);

/**
 * The database refuses to remove a company that alone originated a record, so this state is set
 * past that guard: the decision must not depend on the guard holding.
 */
async function forceRemoval(): Promise<void> {
  const client = await fixture.postgres.adminPool.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(
      `update participants set status = 'removed' where project_id = $1 and organisation_id = $2`,
      [IDS.projectA1, IDS.contractor],
    );
    await client.query('commit');
  } finally {
    client.release();
  }
}

const keys = new InMemoryEventKeys();
keys.rotateTo('k1');

/** Delivers "the contractor is active" to the consumer that sends what was held back. */
/** Returns what it logged, one line for each run. */
async function contractorActivated(): Promise<readonly string[]> {
  const logger = recordingLogger();
  const consumer = heldTransmittalsConsumer({
    database: fixture.database,
    grants: new RecordGrantService(new AuditWriter()),
    logger,
  });
  const participantId = randomUUID();
  const envelope = await signedEnvelopeFor(consumer.name, keys, {
    eventType: 'participant.activated.v1',
    aggregateType: 'participant',
    aggregateId: participantId,
    tenantId: IDS.tenantA,
    projectId: IDS.projectA1,
    actor: { type: 'user', id: userOf('resident') },
    payload: { participant_id: participantId, organisation_id: IDS.contractor },
  });
  await runConsumerDelivery(
    { database: fixture.database, keys: keys.verifyOnly(), clock: systemClock, logger },
    consumer,
    envelope,
  );
  return logger.lines;
}

/** What the company reads of the returns of a submittal, and when each reached it. */
const returnsFor = async (orgId: string, submittalId: string) => {
  const ids = (await transmittalsOf(submittalId))
    .filter((transmittal) => transmittal.trigger === 'return')
    .map((transmittal) => `'${transmittal.id}'`);
  if (ids.length === 0) return [];
  return (
    await fixture.asParty(orgId, (tx) =>
      tx.execute(
        `select delivered_at from transmittal_recipients where transmittal_id in (${ids.join()})`,
      ),
    )
  ).rows;
};

describe('a decision while the contractor is suspended', () => {
  it('is taken, and the contractor gets its copy when it is active again', async () => {
    const id = await toTheConsultant();
    await contractorStands('suspended');
    try {
      await decided('resident', id, { outcome: 'approved' });

      expect(passed(await transmittalsOf(id))).toEqual([
        ['forward', IDS.contractor, IDS.consultant],
        ['return', IDS.consultant, IDS.contractor],
      ]);
      expect(await returnsFor(IDS.contractor, id)).toEqual([]);
      expect(await returnsFor(IDS.consultant, id)).toEqual([{ delivered_at: null }]);

      // Still suspended: the event alone sends nothing.
      expect((await contractorActivated()).join()).toContain('"sent":0');
      expect(await returnsFor(IDS.contractor, id)).toEqual([]);
    } finally {
      await contractorStands('active');
    }

    expect((await contractorActivated()).join()).toContain('"sent":1');
    const delivered = await returnsFor(IDS.contractor, id);
    expect(delivered).toEqual([{ delivered_at: expect.anything() as unknown }]);
    expect(delivered[0]?.['delivered_at']).not.toBeNull();

    // What was sent is not sent again.
    expect((await contractorActivated()).join()).toContain('"sent":0');
    expect(await returnsFor(IDS.contractor, id)).toEqual(delivered);
  });

  it('of a removed company is taken, and nothing is written for it', async () => {
    const id = await toTheConsultant();
    await forceRemoval();
    try {
      await decided('resident', id, { outcome: 'approved' });

      expect(passed(await transmittalsOf(id))).toEqual([
        ['forward', IDS.contractor, IDS.consultant],
      ]);
    } finally {
      await contractorStands('active');
    }
  });
});

/** Last: it publishes a chain of its own, which later submits of this file would follow. */
describe('a chain of the tenant that asks the consultant first', () => {
  beforeAll(async () => {
    const [check, review] = SUBMITTAL_CHAIN_WITHOUT_SIGNATURE.stages;
    await fixture.asParty(IDS.contractor, (tx) =>
      new TemplateRepository().publish(tx, {
        tenantId: IDS.tenantA,
        templateKey: '02.submittal_review',
        definition: { stages: [review, check] },
        publishedBy: userOf('manager'),
      }),
    );
  });

  it('records the answer coming back, and nothing for the contractor’s own step after', async () => {
    const id = await sentForReview();
    await decided('resident', id, { outcome: 'approved' });
    const expected = [
      ['submit', IDS.contractor, IDS.consultant],
      ['return', IDS.consultant, IDS.contractor],
    ];
    expect(passed(await transmittalsOf(id))).toEqual(expected);

    await decided('checker', id, { outcome: 'approved' });

    expect(passed(await transmittalsOf(id))).toEqual(expected);
  });
});
