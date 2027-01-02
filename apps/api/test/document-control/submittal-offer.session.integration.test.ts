/**
 * What a submittal offers against the requirements of a system, the comparison, and what the
 * consultant's decision records (docs/design/specified-against-submitted.md section 2.4), in real
 * sessions.
 */
import type {
  AcceptedEquals,
  ProblemDetails,
  SaveOffer,
  SubmittalComparison,
  SubmittalDetail,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import {
  addRequiredFiles,
  call,
  COMMENT,
  commanded,
  create,
  decide,
  decided,
  fixture,
  join,
  type Person,
  read,
  run,
  type Sent,
  startStory,
  userOf,
  stopStory,
} from './submittal-story.fixture.js';
import { issue, requirements, SECTION, seedSection } from './requirements.fixture.js';

let systemId = '';

beforeAll(async () => {
  await startStory();
  await seedSection();
  await join('designLead');
  await issue(85);
  const { rows } = await run(`select id from requirement_systems where system_code = 'FA-1'`, []);
  systemId = (rows[0] as { id: string }).id;
}, 300_000);
afterAll(stopStory);

const offer = (values: SaveOffer['values'], maker = 'Northwind Detection LLC'): SaveOffer => ({
  systemId,
  maker,
  model: 'ND-200',
  origin: 'Germany',
  supplierName: null,
  values,
  certificates: [{ kind: 'civil_defence', number: 'CD-1182', expiresOn: '2099-01-31' }],
});

/** 2.1 deviates (80 against 85), 2.2 is met, 2.3 is not answered and not mandatory. */
/** 2.1 deviates (80 against 85), 2.2 is met, 2.3 is not answered and not mandatory. */
const QUIET = [
  { clause: '2.1', number: 80, unit: 'dB', page: 3 },
  { clause: '2.2', yes: true },
];

const put = async (who: Person, id: string, body: object, options: Sent = {}) =>
  call(who, 'PUT', `/submittals/${id}/offer`, {
    body,
    version: options.version ?? (await read('engineer', id)).rowVersion,
  });

async function offered(id: string, body: SaveOffer = offer(QUIET)): Promise<void> {
  const response = await put('engineer', id, body);
  expect(response.statusCode, response.body).toBe(200);
}

const ask = (who: Person, id: string, revisionId: string) =>
  call(who, 'GET', `/submittals/${id}/revisions/${revisionId}/comparison`);

async function comparison(who: Person, id: string): Promise<SubmittalComparison> {
  const response = await ask(who, id, (await read(who, id)).revisionId);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<SubmittalComparison>();
}

const codeOf = (response: { body: string }) => (JSON.parse(response.body) as ProblemDetails).code;

async function withOffer(body?: SaveOffer): Promise<string> {
  const id = await create();
  await addRequiredFiles(id);
  await offered(id, body);
  return id;
}

/** At the consultant's step. */
async function atReview(body?: SaveOffer): Promise<string> {
  const id = await withOffer(body);
  await commanded('engineer', id, 'submit');
  await decided('checker', id, { outcome: 'approved' });
  return id;
}

const REASONS = [{ clause: '2.1', reason: 'Accepted for the plant rooms only.' }];

const snapshots = async () =>
  (await run('select count(*)::int as n from submittal_comparison_snapshots', [])).rows[0] as {
    n: number;
  };

describe('the offer of a draft', () => {
  it('is saved with the submittal and compared clause by clause', async () => {
    const id = await withOffer();

    const found = await comparison('engineer', id);

    expect(found.offer).toMatchObject({ systemCode: 'FA-1', maker: 'Northwind Detection LLC' });
    expect(found.requirements).toMatchObject({ revisionNo: 1, orEqual: true });
    expect(found.result).toMatchObject({
      maker: 'listed',
      summary: { total: 3, complies: 1, deviates: 1, missing: 1, mandatoryOpen: 1 },
    });
    expect(found.result?.clauses.map(({ verdict }) => verdict)).toEqual([
      'deviates',
      'complies',
      'missing',
    ]);
    expect(found.warnings).toEqual([]);
    expect(found).toMatchObject({ changes: null, decided: null });
  });

  it('warns of what is missing, unlisted or expired, and still goes to review', async () => {
    const id = await withOffer({
      ...offer([{ clause: '2.2', yes: true }], 'Southgate Devices'),
      certificates: [{ kind: 'civil_defence', number: 'CD-7', expiresOn: '2020-01-31' }],
    });

    const { warnings } = await comparison('engineer', id);
    await commanded('engineer', id, 'submit');

    expect(warnings).toEqual([
      { kind: 'mandatory_missing', clause: '2.1' },
      { kind: 'maker_not_listed' },
      { kind: 'certificate_expired', certificate: 'civil_defence' },
    ]);
  });

  it('is its company’s own while the revision is a draft', async () => {
    const id = await withOffer();
    const { revisionId, rowVersion } = await read('engineer', id);

    for (const who of ['resident', 'developer', 'stranger'] as const) {
      expect((await ask(who, id, revisionId)).statusCode, who).toBe(404);
    }
    for (const [who, status] of [
      // Without the permission the guard answers; with it, another company finds nothing.
      ['resident', 403],
      ['stranger', 404],
    ] as const) {
      const response = await put(who, id, offer(QUIET), { version: rowVersion });
      expect(response.statusCode, `${who}: ${response.body}`).toBe(status);
    }
  });

  it('refuses what does not fit, and changes nothing', async () => {
    const id = await withOffer();
    const { rowVersion } = await read('engineer', id);

    const unknown = await put('engineer', id, { ...offer(QUIET), systemId: SECTION });
    expect(unknown.statusCode, unknown.body).toBe(422);
    const stale = await put('engineer', id, offer(QUIET), { version: rowVersion - 1 });
    expect(stale.statusCode, stale.body).toBe(409);
    const blind = await call('engineer', 'PUT', `/submittals/${id}/offer`, { body: offer(QUIET) });
    expect(blind.statusCode, blind.body).toBe(428);
    const priced = await put('engineer', id, offer([{ clause: '2.1', text: 'AED 1,200 each' }]));
    expect(priced.statusCode, priced.body).toBe(422);
    expect(priced.json()).toMatchObject({ code: 'MONEY_IN_TEXT' });
    const other = await create({ kind: 'method_statement', countryOfOrigin: undefined });
    const wrongKind = await put('engineer', other, offer(QUIET));
    expect(wrongKind.statusCode, wrongKind.body).toBe(422);

    expect((await read('engineer', id)).rowVersion).toBe(rowVersion);
  });
});

describe('a sent revision', () => {
  it('keeps the requirements pinned at its submit, and its offer can no longer change', async () => {
    const id = await withOffer();
    await commanded('engineer', id, 'submit');
    await issue(75, { reason: 'The consultant lowered the level.' });

    const found = await comparison('engineer', id);
    const late = await put('engineer', id, offer(QUIET));

    expect(found.requirements).toMatchObject({ revisionNo: 1 });
    expect(found.result?.summary.deviates).toBe(1);
    expect(late.statusCode, late.body).toBe(422);
    await expect(
      run(`update submittal_offers set maker = 'x' where submittal_revision_id = $1`, [
        (await read('engineer', id)).revisionId,
      ]),
    ).rejects.toThrow(/cannot change/);
    // A draft is compared with what is in force now.
    expect((await comparison('engineer', await withOffer())).requirements).toMatchObject({
      revisionNo: 2,
    });
    await issue(85, { reason: 'Back to the tendered level.' });
  });
});

describe('a material with nothing offered', () => {
  it('says that nothing was compared, and says nothing of other kinds', async () => {
    const material = await create();
    const statement = await create({ kind: 'method_statement', countryOfOrigin: undefined });

    expect(await comparison('engineer', material)).toMatchObject({
      offer: null,
      result: null,
      warnings: [{ kind: 'nothing_offered' }],
    });
    expect((await comparison('engineer', statement)).warnings).toEqual([]);
  });
});

describe('the date a certificate is judged on', () => {
  it('is today for a draft, and the day it was sent afterwards', async () => {
    const certificates = [
      { kind: 'civil_defence' as const, number: 'CD-7', expiresOn: '2020-01-31' },
    ];
    const id = await withOffer({ ...offer(QUIET), certificates });
    const expired = { kind: 'certificate_expired', certificate: 'civil_defence' };
    expect((await comparison('engineer', id)).warnings).toContainEqual(expired);
    await commanded('engineer', id, 'submit');

    // As if it had been sent while the certificate still held. The date of a sent revision is
    // frozen, so the trigger is set aside for this one change.
    const client = await fixture.postgres.adminPool.connect();
    try {
      await client.query('set session_replication_role = replica');
      await client.query(
        `update submittal_revisions set submitted_at = '2019-06-01T08:00:00Z' where id = $1`,
        [(await read('engineer', id)).revisionId],
      );
    } finally {
      await client.query('reset session_replication_role');
      client.release();
    }

    expect((await comparison('engineer', id)).warnings).not.toContainEqual(expired);
  });
});

describe('what the database holds to', () => {
  it('keeps the values and certificates of a sent offer as they were', async () => {
    const id = await withOffer();
    await commanded('engineer', id, 'submit');
    const { revisionId } = await read('engineer', id);

    for (const table of ['submittal_offer_values', 'submittal_offer_certificates']) {
      for (const change of [`update ${table} set position = position`, `delete from ${table}`]) {
        await expect(
          run(`${change} where submittal_revision_id = $1`, [revisionId]),
          change,
        ).rejects.toThrow(/cannot change/);
      }
    }
  });

  it('takes an accepted equal only from a consultant, in its own name', async () => {
    const id = await atReview();
    const { revisionId } = await read('engineer', id);
    const insert = (org: string, owner: string) =>
      fixture.asParty(org, (tx) =>
        tx.execute(sql`
          insert into accepted_equals
            (tenant_id, project_id, owner_org_id, system_id, maker, submittal_revision_id,
             accepted_by)
          select ${IDS.tenantA}, ${IDS.projectA1}, ${owner}, ${systemId}, 'Forged', ${revisionId},
                 id from users limit 1`),
      );

    for (const [org, owner] of [
      [IDS.contractor, IDS.contractor],
      [IDS.client, IDS.client],
      [IDS.client, IDS.consultant],
    ] as const) {
      await expect(insert(org, owner)).rejects.toMatchObject({ cause: { code: '42501' } });
    }
  });

  it('takes no record of a decision from a company that holds a copy', async () => {
    const id = await atReview();
    const { revisionId } = await read('engineer', id);
    const { rows } = await run(
      `select grant_role from record_party_grant where record_id = $1 and org_id = $2`,
      [revisionId, IDS.client],
    );
    expect(rows).toEqual([{ grant_role: 'copy' }]);

    const written = fixture.asParty(IDS.client, (tx) =>
      tx.execute(sql`
        insert into submittal_comparison_snapshots
          (tenant_id, project_id, submittal_revision_id, step_id, comparison, reasons,
           accepted_equal, rules_version, decided_by)
        select ${IDS.tenantA}, ${IDS.projectA1}, ${revisionId}, gen_random_uuid(), '{}', '[]',
               false, 1, id from users limit 1`),
    );

    await expect(written).rejects.toMatchObject({ cause: { code: '42501' } });
  });
});

describe('the decision on an offer', () => {
  it('approves over an unmet mandatory clause only with a reason for it', async () => {
    const id = await atReview();
    const before = await snapshots();

    const bare = await decide('resident', id, { outcome: 'approved' });
    expect(bare.statusCode, bare.body).toBe(422);
    expect(codeOf(bare)).toBe('COMPARISON_REASON_REQUIRED');
    const elsewhere = await decide('resident', id, {
      outcome: 'approved',
      clauseReasons: [...REASONS, { clause: '9.9', reason: 'No such clause.' }],
    });
    expect(elsewhere.statusCode, elsewhere.body).toBe(400);
    expect(await snapshots()).toEqual(before);
    expect((await read('resident', id)).state).toBe('in_review');

    await decided('resident', id, { outcome: 'approved', clauseReasons: REASONS });

    const found = await comparison('developer', id);
    expect(found.decided).toEqual({ reasons: REASONS, acceptedEqual: false });
    expect(found.result?.summary.mandatoryOpen).toBe(1);
    await expect(run('delete from submittal_comparison_snapshots', [])).rejects.toThrow(
      /cannot change/,
    );
  });

  it('needs no reason to send it back, and takes none from the contractor’s check', async () => {
    const id = await withOffer();
    await commanded('engineer', id, 'submit');
    const early = await decide('checker', id, { outcome: 'approved', clauseReasons: REASONS });
    expect(early.statusCode, early.body).toBe(400);
    await decided('checker', id, { outcome: 'approved' });
    const before = await snapshots();

    await decided('resident', id, { outcome: 'revise_and_resubmit', comment: COMMENT });

    expect(await snapshots()).toEqual({ n: before.n + 1 });
  });

  it('asks the same of an approval with comments, and of a clause left to a person', async () => {
    const short = await atReview();
    // 2.1 meets the number, but the words beside it limit it, so a person judges.
    const limited = await atReview(
      offer([{ clause: '2.1', number: 90, unit: 'dB', text: 'standby only' }, ...QUIET.slice(1)]),
    );

    for (const id of [short, limited]) {
      const bare = await decide('resident', id, {
        outcome: 'approved_with_comments',
        comment: COMMENT,
      });
      expect(bare.statusCode, bare.body).toBe(422);
      expect(codeOf(bare)).toBe('COMPARISON_REASON_REQUIRED');
      await decided('resident', id, {
        outcome: 'approved_with_comments',
        comment: COMMENT,
        clauseReasons: REASONS,
      });
    }
  });

  it('records an equal the reviewer ticks, and only an equal that is proposed', async () => {
    const equal = await atReview(offer(QUIET, 'Blue Crane Safety'));
    const listed = await atReview();

    const wrong = await decide('resident', listed, {
      outcome: 'approved',
      clauseReasons: REASONS,
      acceptEqual: true,
    });
    expect(wrong.statusCode, wrong.body).toBe(400);
    const returned = await decide('resident', equal, {
      outcome: 'revise_and_resubmit',
      comment: COMMENT,
      acceptEqual: true,
    });
    expect(returned.statusCode, returned.body).toBe(400);
    await decided('resident', equal, {
      outcome: 'approved',
      clauseReasons: REASONS,
      acceptEqual: true,
    });

    const { rows } = await run('select maker, owner_org_id from accepted_equals', []);
    expect(rows).toEqual([{ maker: 'Blue Crane Safety', owner_org_id: IDS.consultant }]);
    expect((await comparison('engineer', equal)).decided).toMatchObject({ acceptedEqual: true });
  });

  it('takes no reasons where there is no offer', async () => {
    const id = await create();
    await addRequiredFiles(id);
    await commanded('engineer', id, 'submit');
    await decided('checker', id, { outcome: 'approved' });

    const response = await decide('resident', id, { outcome: 'approved', clauseReasons: REASONS });

    expect(response.statusCode, response.body).toBe(400);
    await decided('resident', id, { outcome: 'approved' });
  });
});

describe('a resubmission', () => {
  it('starts from the offer sent back and says what it resolved', async () => {
    const id = await atReview();
    await decided('resident', id, { outcome: 'revise_and_resubmit', comment: COMMENT });
    const revised = await call('engineer', 'POST', `/submittals/${id}/revisions`, {
      version: (await read('engineer', id)).rowVersion,
    });
    expect(revised.statusCode, revised.body).toBe(201);
    const draft = revised.json<SubmittalDetail>();

    const copied = await comparison('engineer', draft.id);
    await offered(draft.id, offer([{ clause: '2.1', number: 90, unit: 'dB' }, ...QUIET.slice(1)]));
    const answered = await comparison('engineer', draft.id);

    expect(copied.offer).toMatchObject({ maker: 'Northwind Detection LLC', model: 'ND-200' });
    expect(answered.changes).toContainEqual({ clause: '2.1', change: 'resolved' });
  });
});

describe('an accepted equal as the reason to change the requirements', () => {
  const equals = async (who: Person = 'designLead') =>
    call(who, 'GET', `/requirement-systems/${systemId}/accepted-equals`);

  async function accepted(): Promise<string> {
    const id = await atReview(offer(QUIET, 'Southgate Devices'));
    await decided('resident', id, {
      outcome: 'approved',
      clauseReasons: REASONS,
      acceptEqual: true,
      comment: COMMENT,
    });
    const listed = await equals();
    expect(listed.statusCode, listed.body).toBe(200);
    const found = listed.json<AcceptedEquals>().data[0];
    if (found === undefined) throw new Error('Nothing was accepted.');
    expect(found).toMatchObject({ maker: 'Southgate Devices', model: 'ND-200' });
    return found.id;
  }

  it('lists them to each party, naming the submittal only to who may read it', async () => {
    await accepted();
    const revisionIds = async (who: Person) => {
      const answer = await equals(who);
      expect(answer.statusCode, `${who}: ${answer.body}`).toBe(200);
      return answer.json<AcceptedEquals>().data.map((row) => row.submittalRevisionId);
    };

    for (const who of ['developer', 'engineer', 'resident'] as const) {
      expect(await revisionIds(who), who).not.toContain(null);
    }
    const toAnotherContractor = await equals('stranger');
    expect(toAnotherContractor.json<AcceptedEquals>().data).toContainEqual(
      expect.objectContaining({
        maker: 'Southgate Devices',
        model: 'ND-200',
        submittalRevisionId: null,
      }),
    );
    expect(new Set(await revisionIds('stranger'))).toEqual(new Set([null]));
  });

  it('refuses who is not on the project, and who may not read requirements', async () => {
    // The HSE adviser reads submittals and not requirements.
    await join('hse');
    await join('structural');
    await run(
      `delete from project_member_roles where project_member_id in
      (select id from project_members where user_id = $1)`,
      [userOf('structural')],
    );
    await run(`delete from project_members where user_id = $1`, [userOf('structural')]);

    for (const who of ['hse', 'structural'] as const) {
      const answer = await equals(who);
      expect([403, 404], `${who}: ${answer.body}`).toContain(answer.statusCode);
    }
  });

  it('issues a revision that names the record', async () => {
    const acceptedEqualId = await accepted();

    const revision = await issue(85, { reason: 'Southgate is accepted.', acceptedEqualId });

    expect(revision).toMatchObject({ basis: 'accepted_equal', basisRecordId: acceptedEqualId });
    const elsewhere = await call(
      'designLead',
      'GET',
      `/requirement-systems/${SECTION}/accepted-equals`,
    );
    expect(elsewhere.statusCode, elsewhere.body).toBe(404);
  });

  it('refuses a record that is not an accepted equal of this system', async () => {
    const draft = await call('designLead', 'GET', '/requirement-drafts/FA-1');
    const saved = await call('designLead', 'PUT', '/requirement-drafts/FA-1', {
      ...(draft.statusCode === 200
        ? { version: draft.json<{ rowVersion: number }>().rowVersion }
        : {}),
      body: {
        nameEn: 'Fire alarm',
        nameAr: 'إنذار الحريق',
        disciplineCode: 'ELE',
        specSectionId: SECTION,
        body: requirements(85),
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);

    const unknown = await call('designLead', 'POST', '/requirement-drafts/FA-1/issue', {
      body: { reason: 'No such record.', acceptedEqualId: SECTION },
    });

    expect(unknown.statusCode, unknown.body).toBe(422);
    expect(codeOf(unknown)).toBe('REFERENCE_INVALID');
  });
});
