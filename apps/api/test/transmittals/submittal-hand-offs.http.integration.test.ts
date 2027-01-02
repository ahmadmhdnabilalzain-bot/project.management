/**
 * The transmittals a submittal's own steps write (design 02 §2.8), through the real routes and
 * sessions: one for each time it passes to another company, and none inside one company.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SUBMITTAL_CHAIN_WITHOUT_SIGNATURE } from '../../src/modules/document-control/submittals/domain/review-chain.js';
import { TemplateRepository } from '../../src/modules/platform/workflow/index.js';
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
