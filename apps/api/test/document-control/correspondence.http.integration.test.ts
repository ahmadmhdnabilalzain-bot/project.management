/**
 * Instructions, letters and memos (M02-14, `docs/design/correspondence.md`): who writes what to
 * whom, who reads it, and the course of a record. Real sessions, the real application, real row
 * security.
 */
import { randomUUID } from 'node:crypto';
import type {
  CorrespondenceDetail,
  CorrespondenceListResponse,
  CorrespondenceParties,
  UploadSlotResponse,
} from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import { backdate } from '../support/backdate.js';
import {
  call,
  fixture,
  run,
  startStory,
  stopStory,
  userOf,
  type Person,
  type Sent,
} from './submittal-story.fixture.js';

beforeAll(startStory);
afterAll(stopStory);

type Verb = 'send' | 'acknowledge' | 'state-effect' | 'close' | 'void';

const INSTRUCTION = {
  kind: 'engineer_instruction',
  subject: 'Stop concreting at level 3',
  body: 'Hold the pour until the revised slab detail is issued.',
  lang: 'en',
  toOrganisationId: IDS.contractor,
  disciplineCode: 'STR',
} as const;

const LETTER = {
  kind: 'letter',
  subject: 'Access to the north gate',
  body: 'We ask for the north gate from Monday.',
  lang: 'en',
  toOrganisationId: IDS.consultant,
} as const;

const EVERYONE: readonly Person[] = [
  'engineer',
  'checker',
  'manager',
  'resident',
  'developer',
  'stranger',
];

const create = (who: Person, body: object) => call(who, 'POST', '/correspondence', { body });

async function draft(who: Person, body: object): Promise<string> {
  const response = await create(who, body);
  expect(response.statusCode, response.body).toBe(201);
  return response.json<CorrespondenceDetail>().id;
}

async function read(who: Person, id: string): Promise<CorrespondenceDetail> {
  const response = await call(who, 'GET', `/correspondence/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<CorrespondenceDetail>();
}

const seen = async (who: Person, id: string) =>
  (await call(who, 'GET', `/correspondence/${id}`)).statusCode;

/** Runs a command on the version the resident or the manager reads, whichever holds the record. */
async function versionOf(id: string): Promise<number> {
  const { rows } = await run('select row_version from correspondence where id = $1', [id]);
  return (rows[0] as { row_version: number }).row_version;
}

async function command(who: Person, id: string, verb: Verb, options: Sent = {}) {
  const version = options.version ?? (await versionOf(id));
  return call(who, 'POST', `/correspondence/${id}/${verb}`, { ...options, version });
}

async function done(
  who: Person,
  id: string,
  verb: Verb,
  body?: object,
): Promise<CorrespondenceDetail> {
  const response = await command(who, id, verb, body === undefined ? {} : { body });
  expect(response.statusCode, response.body).toBe(200);
  return response.json<CorrespondenceDetail>();
}

async function sent(who: Person, body: object): Promise<string> {
  const id = await draft(who, body);
  await done(who, id, 'send');
  return id;
}

async function listed(who: Person, query = ''): Promise<string[]> {
  const response = await call(who, 'GET', `/correspondence?limit=100${query}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<CorrespondenceListResponse>().data.map((row) => row.id);
}

describe('who may write what to whom', () => {
  it('offers a consultant instructions, and a contractor letters and memos only', async () => {
    const parties = async (who: Person) =>
      (await call(who, 'GET', '/correspondence-parties')).json<CorrespondenceParties>();

    const consultant = await parties('resident');
    const contractor = await parties('manager');

    expect(consultant.kinds).toContain('engineer_instruction');
    expect(consultant.companies).toContainEqual(
      expect.objectContaining({ organisationId: IDS.contractor, mayBeInstructed: true }),
    );
    expect(consultant.companies.map((c) => c.organisationId)).not.toContain(IDS.consultant);
    expect([...contractor.kinds].sort()).toEqual(['letter', 'memo']);
  });

  it.each([
    // The client reads and never writes; the site engineer holds no permission at all.
    ['developer', 403],
    ['engineer', 404],
  ] as const)('lets the %s write nothing', async (who, status) => {
    expect((await call(who, 'GET', '/correspondence-parties')).statusCode).toBe(status);
    expect((await create(who, LETTER)).statusCode).toBe(status);
  });

  it('refuses an instruction from a contractor', async () => {
    const response = await create('manager', { ...INSTRUCTION, toOrganisationId: IDS.consultant });

    expect(response.statusCode, response.body).toBe(403);
  });

  it.each([
    ['to the client', { toOrganisationId: IDS.client }],
    ['without its trade', { disciplineCode: undefined }],
    ['to the writer’s own company', { toOrganisationId: IDS.consultant }],
    ['to a company that has no login', { toOrganisationId: IDS.subcontractor }],
    ['copied to a company that is not on the project', { copyToOrganisationIds: [randomUUID()] }],
    ['about a place that does not exist', { locationNodeId: randomUUID() }],
  ])('refuses an instruction %s', async (_what, change) => {
    const response = await create('resident', { ...INSTRUCTION, ...change });

    expect(response.statusCode, response.body).toBe(422);
  });
});

describe('a draft', () => {
  it('is the writer’s alone, without a number', async () => {
    const id = await draft('resident', INSTRUCTION);

    expect(await read('resident', id)).toMatchObject({
      reference: null,
      state: 'draft',
      actions: ['edit', 'send'],
    });
    for (const who of ['manager', 'checker', 'developer', 'stranger'] as const) {
      expect(await seen(who, id), who).toBe(404);
      expect(await listed(who), who).not.toContain(id);
    }
    // The site engineer holds no permission on correspondence at all.
    expect(await seen('engineer', id)).toBe(404);
  });

  it('is changed on the version read, by its writer only', async () => {
    const id = await draft('resident', INSTRUCTION);
    const change = (who: Person, version: number) =>
      call(who, 'PATCH', `/correspondence/${id}`, {
        version,
        body: { subject: 'Stop concreting at level 4' },
      });

    expect((await change('manager', 1)).statusCode).toBe(404);
    expect((await change('resident', 7)).statusCode).toBe(409);
    const changed = await change('resident', 1);

    expect(changed.statusCode, changed.body).toBe(200);
    expect(await read('resident', id)).toMatchObject({
      subject: 'Stop concreting at level 4',
      body: INSTRUCTION.body,
      rowVersion: 2,
    });
  });
});

describe('an instruction', () => {
  it('is numbered and read when sent, by the contractor, the writer and the client', async () => {
    const id = await draft('resident', INSTRUCTION);

    const record = await done('resident', id, 'send');

    expect(record.reference).toMatch(/^EI-.+-\d+$/);
    expect(record).toMatchObject({ state: 'sent', actions: ['void'] });
    expect(record.acknowledgeBy).not.toBeNull();
    for (const who of ['resident', 'manager', 'checker', 'developer'] as const) {
      expect(await seen(who, id), who).toBe(200);
      expect(await listed(who), who).toContain(id);
    }
    expect(await seen('stranger', id)).toBe(404);
    expect(await listed('stranger')).not.toContain(id);
    expect(
      (
        await call('resident', 'PATCH', `/correspondence/${id}`, {
          version: await versionOf(id),
          body: { subject: 'Changed after sending' },
        })
      ).statusCode,
    ).toBe(422);
  });

  it('records when the contractor first opened it, and not when the client did', async () => {
    const id = await sent('resident', INSTRUCTION);

    await read('developer', id);
    expect((await read('resident', id)).firstViewedAt).toBeNull();
    const first = (await read('manager', id)).firstViewedAt;

    expect(first).not.toBeNull();
    expect((await read('checker', id)).firstViewedAt).toBe(first);
    expect((await read('resident', id)).firstViewedAt).toBe(first);
    expect((await read('developer', id)).firstViewedAt).toBeNull();
  });

  it('has its receipt confirmed by the company written to, once', async () => {
    const id = await sent('resident', INSTRUCTION);
    const refused: readonly [Person, number][] = [
      ['developer', 403],
      ['engineer', 404],
      ['resident', 403],
      ['stranger', 404],
    ];
    for (const [who, status] of refused) {
      expect((await command(who, id, 'acknowledge')).statusCode, who).toBe(status);
    }

    const version = await versionOf(id);
    const key = randomUUID();
    const first = await command('manager', id, 'acknowledge', { version, key });
    const again = await command('manager', id, 'acknowledge', { version, key });

    expect(first.statusCode, first.body).toBe(200);
    expect(again.json()).toEqual(first.json());
    expect(await read('resident', id)).toMatchObject({
      state: 'acknowledged',
      acknowledgedByName: 'manager',
      acknowledgementLate: false,
    });
    expect((await command('manager', id, 'acknowledge')).statusCode).toBe(422);
  });

  it('gets its cost and time effect from the contractor, once, and is closed by its writer', async () => {
    const id = await sent('resident', INSTRUCTION);
    const effect = { costEffect: true, timeEffect: false };
    expect((await command('manager', id, 'state-effect', { body: effect })).statusCode).toBe(422);
    await done('manager', id, 'acknowledge');
    expect((await command('resident', id, 'state-effect', { body: effect })).statusCode).toBe(403);

    await done('manager', id, 'state-effect', effect);

    for (const who of ['resident', 'manager', 'developer'] as const) {
      expect(await read(who, id), who).toMatchObject(effect);
    }
    expect(await listed('developer', '&filter%5Beffect%5D=cost')).toContain(id);
    expect(await listed('developer', '&filter%5Beffect%5D=time')).not.toContain(id);
    expect((await command('manager', id, 'state-effect', { body: effect })).statusCode).toBe(422);
    expect((await command('manager', id, 'close')).statusCode).toBe(403);
    expect((await done('resident', id, 'close')).state).toBe('closed');
  });

  it('is not closed before its cost and time effect is stated', async () => {
    const id = await sent('resident', INSTRUCTION);
    await done('manager', id, 'acknowledge');

    expect((await read('resident', id)).actions).not.toContain('close');
    expect((await command('resident', id, 'close')).statusCode).toBe(422);

    await done('manager', id, 'state-effect', { costEffect: false, timeEffect: false });
    expect((await done('resident', id, 'close')).state).toBe('closed');
  });

  it('can be withdrawn only before its receipt is confirmed, and keeps its number', async () => {
    const reason = { reason: 'Issued in error.' };
    const id = await sent('resident', INSTRUCTION);
    const { reference } = await read('resident', id);
    expect((await command('manager', id, 'void', { body: reason })).statusCode).toBe(403);

    const voided = await done('resident', id, 'void', reason);

    expect(voided).toMatchObject({ state: 'voided', reference, voidReason: reason.reason });
    expect((await read('manager', id)).actions).toEqual([]);
    expect((await command('manager', id, 'acknowledge')).statusCode).toBe(422);
    const confirmed = await sent('resident', INSTRUCTION);
    await done('manager', confirmed, 'acknowledge');
    expect((await command('resident', confirmed, 'void', { body: reason })).statusCode).toBe(422);
  });

  it('is late when nobody confirmed it by its day', async () => {
    const id = await sent('resident', INSTRUCTION);
    await backdate(
      fixture.postgres.adminPool,
      `update correspondence set acknowledge_by = date '2026-01-05' where id = $1`,
      [id],
    );

    expect((await read('resident', id)).acknowledgementLate).toBe(true);
    expect(await listed('resident', '&filter%5Blate%5D=true')).toContain(id);
    await done('manager', id, 'acknowledge');
    expect((await read('resident', id)).acknowledgementLate).toBe(false);
  });
});

describe('a letter', () => {
  it('is read by the two companies and no other', async () => {
    const id = await sent('manager', LETTER);

    expect(await seen('resident', id)).toBe(200);
    for (const who of ['developer', 'stranger'] as const) {
      expect(await seen(who, id), who).toBe(404);
      expect(await listed(who), who).not.toContain(id);
    }
  });

  it('is also read by a company copied on it, which can do nothing with it', async () => {
    const id = await sent('manager', { ...LETTER, copyToOrganisationIds: [IDS.client] });

    const copy = await read('developer', id);

    expect(copy.copyTo).toMatchObject([{ organisationId: IDS.client }]);
    expect(copy.actions).toEqual([]);
    expect((await command('developer', id, 'acknowledge')).statusCode).toBe(403);
  });

  it('refuses an answer asked by a day that has passed', async () => {
    const id = await draft('manager', { ...LETTER, replyBy: '2026-01-05' });

    const response = await command('manager', id, 'send');

    expect(response.statusCode, response.body).toBe(422);
    expect((await read('manager', id)).state).toBe('draft');
  });

  it('is answered by a record of its own, which confirms receipt of it', async () => {
    const asked = await sent('manager', { ...LETTER, replyBy: '2030-01-07' });
    const answer = { ...LETTER, toOrganisationId: IDS.contractor, repliesToId: asked };

    const reply = await draft('resident', { ...answer, subject: 'North gate from Monday' });
    expect((await read('resident', asked)).state).toBe('sent');
    expect((await read('manager', asked)).replies).toEqual([]);
    await done('resident', reply, 'send');

    const original = await read('manager', asked);
    expect(original).toMatchObject({
      state: 'replied',
      acknowledgedByName: 'resident',
      replyLate: false,
      actions: ['close'],
    });
    expect(original.replies.map((entry) => entry.id)).toEqual([reply]);
    expect((await read('manager', reply)).repliesTo).toMatchObject({ id: asked });
    expect((await done('manager', asked, 'close')).state).toBe('closed');
  });

  it('is not answered by a company it was not sent between', async () => {
    const asked = await sent('manager', LETTER);

    const response = await create('stranger', {
      ...LETTER,
      toOrganisationId: IDS.contractor,
      repliesToId: asked,
    });

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json<{ code: string }>().code).toBe('REFERENCE_INVALID');
  });
});

describe('what waits for a company', () => {
  it('lists what asks something of it', async () => {
    const id = await sent('resident', INSTRUCTION);
    const waiting = '&filter%5BwaitingOn%5D=me';

    expect(await listed('manager', waiting)).toContain(id);
    expect(await listed('resident', waiting)).not.toContain(id);
    expect(await listed('developer', waiting)).not.toContain(id);
  });
});

describe('a contractor that also reads every instruction as a second part', () => {
  beforeAll(async () => {
    await run(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, status,
         access_mode)
       values ($1, $2, $3, 'cost_consultant', 'active', 'user')`,
      [IDS.tenantA, IDS.projectA1, IDS.contractor],
    );
  });
  afterAll(async () => {
    await run(`delete from participants where party_type = 'cost_consultant'`, []);
  });

  it('is still the company instructed, and confirms receipt', async () => {
    const id = await sent('resident', INSTRUCTION);

    const record = await done('manager', id, 'acknowledge');

    expect(record.state).toBe('acknowledged');
  });
});

describe('files', () => {
  const attach = (who: Person, recordId: string) =>
    call(who, 'POST', '/attachments', {
      body: {
        recordType: 'correspondence',
        recordId,
        filename: 'sketch.pdf',
        contentType: 'application/pdf',
        sizeBytes: 2048,
      },
    });

  it('are added by the writer to a draft, and hold the sending until they pass', async () => {
    const id = await draft('resident', INSTRUCTION);

    expect((await attach('manager', id)).statusCode).toBeGreaterThanOrEqual(403);
    expect((await attach('resident', id)).statusCode).toBe(201);
    const held = await command('resident', id, 'send');
    expect(held.statusCode, held.body).toBe(422);

    await backdate(
      fixture.postgres.adminPool,
      `update grt_attachments set status = 'clean', sha256 = repeat('a', 64) where record_id = $1`,
      [id],
    );
    await done('resident', id, 'send');

    for (const who of EVERYONE.filter((p) => p !== 'stranger' && p !== 'engineer')) {
      const listing = await call(
        who,
        'GET',
        `/attachments?recordType=correspondence&recordId=${id}`,
      );
      expect(listing.statusCode, who).toBe(200);
    }
    expect((await attach('resident', id)).statusCode).toBeGreaterThanOrEqual(403);
  });

  it('are taken off a draft by its writer, and no other way', async () => {
    const id = await draft('resident', INSTRUCTION);
    const file = (await attach('resident', id)).json<UploadSlotResponse>().attachment.id;
    const other = await draft('resident', INSTRUCTION);
    const remove = (who: Person, record: string) =>
      call(who, 'DELETE', `/correspondence/${record}/files/${file}`);

    expect((await remove('manager', id)).statusCode).toBe(404);
    expect((await remove('stranger', id)).statusCode).toBe(404);
    expect((await remove('resident', other)).statusCode).toBe(404);
    expect((await remove('resident', id)).statusCode).toBe(204);
    expect((await remove('resident', id)).statusCode).toBe(404);

    await done('resident', id, 'send');
  });

  it('are fixed once the record is sent', async () => {
    const id = await draft('resident', INSTRUCTION);
    const file = (await attach('resident', id)).json<UploadSlotResponse>().attachment.id;
    await backdate(
      fixture.postgres.adminPool,
      `update grt_attachments set status = 'clean', sha256 = repeat('a', 64) where record_id = $1`,
      [id],
    );
    await done('resident', id, 'send');

    const response = await call('resident', 'DELETE', `/correspondence/${id}/files/${file}`);

    expect(response.statusCode, response.body).toBe(422);
  });
});

describe('the database', () => {
  const asOrg = (orgId: string, text: string) => fixture.asParty(orgId, (tx) => tx.execute(text));

  it('keeps the words of a sent record, whoever writes to the row', async () => {
    const id = await sent('resident', INSTRUCTION);
    for (const orgId of [IDS.consultant, IDS.contractor]) {
      await expect(
        asOrg(orgId, `update correspondence set body = 'x' where id = '${id}'`),
      ).rejects.toMatchObject({ cause: { code: '23514' } });
    }
  });

  const REFUSED = { cause: { code: '23514' } };

  it('takes no record that does not start as a draft of its writer', async () => {
    const insert = (owner: string, columns: string, values: string) =>
      asOrg(
        IDS.consultant,
        `insert into correspondence (tenant_id, project_id, owner_org_id, addressed_org_id, kind,
           subject, body, lang${columns})
         values ('${IDS.tenantA}', '${IDS.projectA1}', '${owner}', '${IDS.client}', 'letter',
           's', 'b', 'en'${values})`,
      );

    await expect(insert(IDS.contractor, '', '')).rejects.toMatchObject(REFUSED);
    await expect(insert(IDS.consultant, ', first_viewed_at', ', now()')).rejects.toMatchObject(
      REFUSED,
    );
  });

  it('lets nothing move a record that is closed or withdrawn', async () => {
    const id = await sent('resident', INSTRUCTION);
    await done('resident', id, 'void', { reason: 'Issued in error.' });

    await expect(
      asOrg(IDS.consultant, `update correspondence set updated_at = now() where id = '${id}'`),
    ).rejects.toMatchObject(REFUSED);
  });

  it('lets only the writer touch a draft, even for a company that holds a grant on it', async () => {
    const id = await draft('resident', INSTRUCTION);
    await run(
      `insert into record_party_grant
         (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
       values ($1, $2, 'correspondence', $3, $4, 'addressee', $5)`,
      [IDS.tenantA, IDS.projectA1, id, IDS.contractor, IDS.consultant],
    );

    await expect(
      asOrg(IDS.contractor, `update correspondence set body = 'x' where id = '${id}'`),
    ).rejects.toMatchObject(REFUSED);
  });

  it('lets no recipient close and no writer answer their own record', async () => {
    const id = await sent('resident', INSTRUCTION);
    await done('manager', id, 'acknowledge');

    await expect(
      asOrg(
        IDS.contractor,
        `update correspondence set state = 'closed', closed_at = now() where id = '${id}'`,
      ),
    ).rejects.toMatchObject(REFUSED);
    await expect(
      asOrg(IDS.consultant, `update correspondence set state = 'replied' where id = '${id}'`),
    ).rejects.toMatchObject(REFUSED);
  });

  const close = (id: string) =>
    asOrg(
      IDS.consultant,
      `update correspondence set state = 'closed', closed_at = now() where id = '${id}'`,
    );

  it('closes no instruction without its effect, and a letter without one', async () => {
    const instruction = await sent('resident', INSTRUCTION);
    await done('manager', instruction, 'acknowledge');
    const letter = await sent('resident', { ...LETTER, toOrganisationId: IDS.contractor });
    await done('manager', letter, 'acknowledge');

    await expect(close(instruction)).rejects.toMatchObject(REFUSED);
    await expect(close(letter)).resolves.toBeDefined();
  });

  it('lets its writer close a record only after its receipt', async () => {
    const id = await sent('resident', { ...LETTER, toOrganisationId: IDS.contractor });

    await expect(close(id)).rejects.toMatchObject(REFUSED);
  });

  it('lets no reader move a record', async () => {
    const id = await sent('resident', INSTRUCTION);

    await expect(
      asOrg(
        IDS.client,
        `update correspondence set state = 'closed', closed_at = now() where id = '${id}'`,
      ),
    ).rejects.toMatchObject({ cause: { code: '23514' } });
    expect((await read('resident', id)).state).toBe('sent');
  });

  it('lets only the writer withdraw and only the recipient confirm', async () => {
    const id = await sent('resident', INSTRUCTION);
    await expect(
      asOrg(
        IDS.contractor,
        `update correspondence set state = 'voided', void_reason = 'x'
        where id = '${id}'`,
      ),
    ).rejects.toMatchObject({ cause: { code: '23514' } });
    await expect(
      asOrg(
        IDS.consultant,
        `update correspondence set state = 'acknowledged',
        acknowledged_at = now(), acknowledged_by = gen_random_uuid() where id = '${id}'`,
      ),
    ).rejects.toMatchObject({ cause: { code: '23514' } });
  });
});

describe('a person limited to one trade', () => {
  const limit = (disciplines: string) =>
    run(
      `update project_member_roles set abac_conditions = $1 where project_member_id in
         (select id from project_members where user_id = $2)`,
      [`{"disciplines": ${disciplines}, "locations": "all"}`, userOf('checker')],
    );
  // A person limited to a trade sees only records that name it.
  const architectural = { ...LETTER, disciplineCode: 'ARC' };
  const answerTo = (id: string) => ({ ...architectural, repliesToId: id });
  let instruction = '';
  let letter = '';

  beforeAll(async () => {
    instruction = await sent('resident', INSTRUCTION);
    letter = await sent('manager', architectural);
    await limit('["ARC"]');
  });
  afterAll(async () => {
    await limit('"all"');
  });

  it('neither reads nor answers a record of another trade', async () => {
    expect(await seen('checker', instruction)).toBe(404);
    expect(await listed('checker')).not.toContain(instruction);

    const response = await create('checker', answerTo(instruction));

    expect(response.statusCode, response.body).toBe(422);
    expect((await read('resident', instruction)).state).toBe('sent');
  });

  it('is not shown what a record answers, or is answered by, in another trade', async () => {
    const reply = await sent('manager', answerTo(instruction));
    const instructed = await sent('resident', { ...INSTRUCTION, repliesToId: letter });

    expect((await read('checker', reply)).repliesTo).toBeNull();
    expect((await read('checker', letter)).replies).toEqual([]);
    expect((await read('manager', reply)).repliesTo).toMatchObject({ id: instruction });
    expect((await read('manager', letter)).replies).toMatchObject([{ id: instructed }]);
  });
});

describe('a person limited to one trade, writing', () => {
  const limit = (disciplines: string) =>
    run(
      `update project_member_roles set abac_conditions = $1 where project_member_id in
         (select id from project_members where user_id = $2)`,
      [`{"disciplines": ${disciplines}, "locations": "all"}`, userOf('checker')],
    );

  beforeAll(async () => {
    await limit('["ARC"]');
  });
  afterAll(async () => {
    await limit('"all"');
  });

  it('writes nothing of another trade, and moves no draft into one', async () => {
    const structural = { ...LETTER, disciplineCode: 'STR' };
    expect((await create('checker', structural)).statusCode).toBe(403);
    const id = await draft('checker', { ...LETTER, disciplineCode: 'ARC' });

    const moved = await call('checker', 'PATCH', `/correspondence/${id}`, {
      version: 1,
      body: { disciplineCode: 'STR' },
    });

    expect(moved.statusCode, moved.body).toBe(403);
  });
});

describe('a company where nobody may confirm receipt', () => {
  it('is not offered, and nothing is sent to it', async () => {
    const parties = await call('manager', 'GET', '/correspondence-parties');
    const offered = parties.json<CorrespondenceParties>().companies;
    expect(offered.map((company) => company.organisationId)).not.toContain(IDS.client);
    const id = await draft('manager', { ...LETTER, toOrganisationId: IDS.client });

    const response = await command('manager', id, 'send');

    expect(response.statusCode, response.body).toBe(422);
    expect((await read('manager', id)).state).toBe('draft');
  });
});

describe('the log', () => {
  it('carries no text, so a record is read only by opening it', async () => {
    const id = await sent('resident', INSTRUCTION);

    const response = await call('manager', 'GET', '/correspondence?limit=100');
    const row = response.json<CorrespondenceListResponse>().data.find((entry) => entry.id === id);

    expect(row).toMatchObject({ subject: INSTRUCTION.subject });
    expect(response.body).not.toContain(INSTRUCTION.body);
    expect((await read('manager', id)).body).toBe(INSTRUCTION.body);
  });
});
