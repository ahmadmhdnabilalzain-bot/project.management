/** The requirements of a system (docs/design/specified-against-submitted.md section 2), in real sessions. */
import {
  type ProblemDetails,
  type RequirementBody,
  type RequirementDraft,
  type RequirementDrafts,
  type RequirementImport,
  type RequirementRevision,
  type RequirementSystems,
} from '@pm/contracts';
import { compareOffer } from '@pm/spec-compare';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import {
  call,
  fixture,
  join,
  type Person,
  run,
  type Sent,
  startStory,
  stopStory,
} from './submittal-story.fixture.js';

const MEP = 'c7c7c7c7-c7c7-4c7c-8c7c-c7c7c7c7c7c7';
const SECTION = '5ec5ec00-0000-4000-8000-000000000001';

beforeAll(async () => {
  await startStory();
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'MEP consultant', '{mep_consultant}')`,
    [MEP, IDS.tenantA],
  );
  await run(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status,
       access_mode)
     values ($1, $2, $3, 'mep_consultant', 'active', 'user')`,
    [IDS.tenantA, IDS.projectA1, MEP],
  );
  await run(
    `insert into spec_sections (id, tenant_id, project_id, owner_org_id, section_no, title_en, source)
     values ($1, $2, $3, $4, '28 31 00', 'Fire detection', 'manual')`,
    [SECTION, IDS.tenantA, IDS.projectA1, IDS.consultant],
  );
  for (const who of ['designLead', 'librarian', 'mepLead', 'electricalLead', 'outsider'] as const) {
    await join(who);
  }
}, 300_000);
afterAll(stopStory);

const clause = (number: string) => ({
  clause: number,
  text: { en: `Clause ${number}`, ar: `البند ${number}` },
  mandatory: true,
});

/** One clause of every kind. */
const BODY: RequirementBody = {
  orEqual: false,
  clauses: [
    { ...clause('2.1'), kind: 'at_least', value: 85.5, unit: 'dB' },
    { ...clause('2.2'), kind: 'at_most', value: 30, unit: 's' },
    { ...clause('2.3'), kind: 'equal', value: 24, unit: 'V' },
    { ...clause('2.4'), kind: 'between', min: -5, max: 55, unit: '°C' },
    { ...clause('2.5'), kind: 'one_of', options: ['White', 'Red'] },
    { ...clause('2.6'), kind: 'yes_no', expected: true },
    { ...clause('2.7'), kind: 'standard', standards: ['EN 54-7'], match: 'all' },
    { ...clause('2.8'), kind: 'judged' },
  ],
  makers: [
    { name: 'Northwind Detection', origin: 'Germany', note: null },
    { name: 'Blue Crane Safety', origin: null, note: 'Addressable range only' },
  ],
  certificates: [{ kind: 'civil_defence', label: { en: 'Civil Defence', ar: 'الدفاع المدني' } }],
};

const header = {
  nameEn: 'Fire alarm',
  nameAr: 'إنذار الحريق',
  disciplineCode: 'ELE',
  specSectionId: SECTION,
};

const path = (code: string) => `/requirement-drafts/${code}`;
const save = (who: Person, code: string, body: object = {}, options: Sent = {}) =>
  call(who, 'PUT', path(code), { ...options, body: { ...header, body: BODY, ...body } });
const issue = (who: Person, code: string, body: object = {}) =>
  call(who, 'POST', `${path(code)}/issue`, { body });
const codeOf = (response: { body: string }) => (JSON.parse(response.body) as ProblemDetails).code;

async function issued(code: string, body: object = {}): Promise<RequirementRevision> {
  const saved = await save('designLead', code, body);
  expect(saved.statusCode, saved.body).toBe(200);
  const response = await issue('designLead', code);
  expect(response.statusCode, response.body).toBe(201);
  return response.json<RequirementRevision>();
}

describe('a draft', () => {
  it('is saved, read back and replaced only with the version that was read', async () => {
    const saved = await save('librarian', 'fa-1');
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json<RequirementDraft>()).toMatchObject({ systemCode: 'FA-1', rowVersion: 1 });
    expect(saved.headers.etag).toBe('"1"');

    const blind = await save('librarian', 'FA-1', { nameEn: 'Fire alarm and voice' });
    expect(blind.statusCode, blind.body).toBe(428);
    const replaced = await save('librarian', 'FA-1', { nameEn: 'Voice alarm' }, { version: 1 });
    expect(replaced.statusCode, replaced.body).toBe(200);
    const stale = await save('librarian', 'FA-1', {}, { version: 1 });
    expect(stale.statusCode, stale.body).toBe(409);
    const read = await call('designLead', 'GET', path('FA-1'));
    expect(read.json<RequirementDraft>()).toMatchObject({ nameEn: 'Voice alarm', body: BODY });
  });

  it('is seen by its own company alone, not even as a conflict', async () => {
    await save('designLead', 'FA-2');

    expect((await call('mepLead', 'GET', path('FA-2'))).statusCode).toBe(404);
    const theirs = await save('mepLead', 'FA-2', { nameEn: 'Ours' });
    expect(theirs.statusCode, theirs.body).toBe(200);
    for (const org of [IDS.contractor, IDS.client]) {
      const rows = await fixture.asParty(org, (tx) =>
        tx.execute(sql`select 1 from requirement_drafts`),
      );
      expect(rows.rows).toEqual([]);
    }
  });

  it.each(['engineer', 'manager', 'developer', 'resident', 'outsider', 'stranger'] as const)(
    'is not for the %s',
    async (who) => {
      expect((await save(who, 'FA-3')).statusCode).toBe(403);
      expect((await call(who, 'GET', path('FA-1'))).statusCode).toBe(403);
      expect((await issue(who, 'FA-1')).statusCode).toBe(403);
    },
  );

  it('is written only by one whose role reaches its discipline', async () => {
    expect((await save('electricalLead', 'FA-4')).statusCode).toBe(200);
    expect((await save('electricalLead', 'FA-5', { disciplineCode: 'MEC' })).statusCode).toBe(403);
    await save('designLead', 'FA-6', { disciplineCode: 'MEC' });
    // Neither taking it over into their own trade nor issuing it.
    expect((await save('electricalLead', 'FA-6', {}, { version: 1 })).statusCode).toBe(403);
    expect((await issue('electricalLead', 'FA-6')).statusCode).toBe(403);
  });

  it('is not started again by one who read it before it was issued', async () => {
    await issued('GONE-1');

    const late = await save('librarian', 'GONE-1', {}, { version: 1 });

    expect(late.statusCode, late.body).toBe(409);
  });

  it('stays with the discipline it was issued in, after the draft has gone', async () => {
    await issued('LIM-1', { disciplineCode: 'MEC' });

    // No draft is left to speak for the system: the latest issue does.
    const moved = await save('electricalLead', 'LIM-1', { disciplineCode: 'ELE' });
    expect(moved.statusCode, moved.body).toBe(403);
    await save('designLead', 'LIM-1', { disciplineCode: 'ELE' });
    const published = await issue('electricalLead', 'LIM-1', { reason: 'Moved to electrical' });
    expect(published.statusCode, published.body).toBe(403);
  });

  it('never takes a version that was read before the last issue', async () => {
    await save('librarian', 'STALE-1');
    await issue('designLead', 'STALE-1');

    const next = await save('librarian', 'STALE-1');
    expect(next.json<RequirementDraft>().rowVersion, next.body).toBe(2);
    const stale = await save('librarian', 'STALE-1', {}, { version: 1 });
    expect(stale.statusCode, stale.body).toBe(409);
  });

  it('names a section of this project and holds no amount', async () => {
    const section = await save('designLead', 'FA-7', {
      specSectionId: '5ec5ec00-0000-4000-8000-0000000000ff',
    });
    expect(codeOf(section)).toBe('REFERENCE_INVALID');
    const priced = await save('designLead', 'FA-7', { nameEn: 'Alarm, AED 4,500 each' });
    expect(priced.statusCode, priced.body).toBe(422);
    expect(codeOf(priced)).toBe('MONEY_IN_TEXT');
  });
  it.each([
    ['a clause number', 'FA-8', { ...clause('AED 4,500'), kind: 'judged' }],
    ['a unit', 'FA-8', { ...clause('2.1'), kind: 'equal', value: 1, unit: 'AED 4,500 each' }],
    ['a system code', 'AED4500', { ...clause('2.1'), kind: 'judged' }],
  ])('holds no amount in %s', async (_field, code, line) => {
    const priced = await save('designLead', code, { body: { ...BODY, clauses: [line] } });
    expect(priced.statusCode, priced.body).toBe(422);
    expect(codeOf(priced)).toBe('MONEY_IN_TEXT');
  });
});

describe('the list of open drafts', () => {
  const list = async (who: Person) => {
    const response = await call(who, 'GET', '/requirement-drafts');
    expect(response.statusCode, response.body).toBe(200);
    return response.json<RequirementDrafts>().data;
  };

  it('names the company’s own drafts by system code, until each is issued', async () => {
    await save('librarian', 'LIST-2');
    await save('designLead', 'LIST-1');
    await save('mepLead', 'LIST-3');

    const ours = (await list('designLead')).filter((row) => row.systemCode.startsWith('LIST-'));

    expect(ours.map((row) => row.systemCode)).toEqual(['LIST-1', 'LIST-2']);
    expect(ours[0]).toMatchObject({
      nameEn: header.nameEn,
      nameAr: header.nameAr,
      disciplineCode: 'ELE',
      clauses: BODY.clauses.length,
      makers: BODY.makers.length,
      rowVersion: 1,
    });
    const theirs = (await list('mepLead')).map((row) => row.systemCode);
    expect(theirs).toContain('LIST-3');
    expect(theirs).not.toContain('LIST-1');
    await issue('designLead', 'LIST-1');
    expect((await list('designLead')).map((row) => row.systemCode)).not.toContain('LIST-1');
  });

  it.each(['engineer', 'manager', 'developer', 'resident', 'outsider', 'stranger'] as const)(
    'is not for the %s',
    async (who) => {
      expect((await call(who, 'GET', '/requirement-drafts')).statusCode).toBe(403);
    },
  );
});

describe('the load of the two files', () => {
  const clauses = [
    'system_code,clause,text_en,text_ar,mandatory,kind,value,unit,standards,match',
    'CHW-1,3.1,Head,الضغط,yes,at_least,32,m,,',
    'CHW-1,3.2,Standard,المعيار,no,standard,,,EN 733; ISO 9906,any',
  ].join('\n');
  const makers = 'system_code,maker,origin\nCHW-1,Harbour Pumps,Italy';

  it('fills a draft that exists, and reports every bad cell without writing', async () => {
    const empty = { body: { ...BODY, clauses: [], makers: [] } };
    const load = (files: object) =>
      call('librarian', 'POST', '/requirement-drafts/import', { body: files });

    const early = await load({ clausesCsv: clauses });
    expect(early.statusCode, early.body).toBe(400);
    await save('librarian', 'CHW-1', empty);
    const wrong = await load({
      clausesCsv: `${clauses}\nCHW-1,3.3,Flow,التدفق,maybe,at_least,many,l/s,,`,
    });
    expect(wrong.statusCode, wrong.body).toBe(400);
    expect(wrong.json<ProblemDetails>().errors?.map((error) => error.path)).toEqual(
      expect.arrayContaining(['clausesCsv.line.4.mandatory', 'clausesCsv.line.4.value']),
    );
    expect(
      (await call('librarian', 'GET', path('CHW-1'))).json<RequirementDraft>().rowVersion,
    ).toBe(1);
    const loaded = await load({ clausesCsv: clauses, makersCsv: makers });

    expect(loaded.statusCode, loaded.body).toBe(200);
    expect(loaded.json()).toEqual({
      systems: [{ systemCode: 'CHW-1', clauses: 2, makers: 1 }],
      ignoredColumns: [],
    });
    const draft = (await call('librarian', 'GET', path('CHW-1'))).json<RequirementDraft>();
    expect(draft.body.clauses[1]).toMatchObject({
      standards: ['EN 733', 'ISO 9906'],
      match: 'any',
      mandatory: false,
    });
    expect(draft.body.certificates).toEqual(BODY.certificates);
  });

  it('keeps the clauses of a system that only the makers file names', async () => {
    await save('librarian', 'KEEP-1');
    await save('librarian', 'KEEP-2');

    const load = await call('librarian', 'POST', '/requirement-drafts/import', {
      body: {
        clausesCsv: clauses.replaceAll('CHW-1', 'KEEP-2'),
        makersCsv: 'system_code,maker\nKEEP-1,Harbour Pumps',
      },
    });

    expect(load.statusCode, load.body).toBe(200);
    expect(load.json<RequirementImport>().systems).toContainEqual({
      systemCode: 'KEEP-1',
      clauses: BODY.clauses.length,
      makers: 1,
    });
    const draft = await call('librarian', 'GET', path('KEEP-1'));
    expect(draft.json<RequirementDraft>().body.clauses).toEqual(BODY.clauses);
  });

  it('names the system that has a clause or a maker twice', async () => {
    await save('librarian', 'TWICE-1');
    const twice = clauses.replaceAll('CHW-1', 'TWICE-1').replace(',3.2,', ',3.1,');

    const load = await call('librarian', 'POST', '/requirement-drafts/import', {
      body: {
        clausesCsv: twice,
        makersCsv: 'system_code,maker\nTWICE-1,Harbour Pumps\nTWICE-1,harbour  pumps',
      },
    });

    expect(load.statusCode, load.body).toBe(400);
    expect(load.json<ProblemDetails>().errors).toEqual([
      {
        path: 'clausesCsv.system.TWICE-1',
        message: 'System TWICE-1: A clause number is there twice.',
      },
      { path: 'makersCsv.system.TWICE-1', message: 'System TWICE-1: A maker is there twice.' },
    ]);
  });

  it('writes none of several systems when one has no draft', async () => {
    await save('librarian', 'AAA-1', { body: { ...BODY, clauses: [] } });

    const load = await call('librarian', 'POST', '/requirement-drafts/import', {
      body: { clausesCsv: `${clauses.replaceAll('CHW-1', 'AAA-1')}\nZZZ-1,1,a,ا,yes,judged,,,,` },
    });

    expect(load.statusCode, load.body).toBe(400);
    const draft = await call('librarian', 'GET', path('AAA-1'));
    expect(draft.json<RequirementDraft>().body.clauses).toEqual([]);
  });

  it('is refused for a draft of a discipline the role does not reach', async () => {
    await save('designLead', 'MEC-1', { disciplineCode: 'MEC' });

    const load = await call('electricalLead', 'POST', '/requirement-drafts/import', {
      body: { clausesCsv: clauses.replaceAll('CHW-1', 'MEC-1') },
    });

    expect(load.statusCode, load.body).toBe(403);
  });

  it('refuses an amount as money, and a contractor altogether', async () => {
    const priced = await call('librarian', 'POST', '/requirement-drafts/import', {
      body: { clausesCsv: clauses.replace('Head', 'Costs AED 900') },
    });
    expect(codeOf(priced)).toBe('MONEY_IN_TEXT');
    const refused = await call('engineer', 'POST', '/requirement-drafts/import', {
      body: { clausesCsv: clauses },
    });
    expect(refused.statusCode, refused.body).toBe(403);
  });
});

describe('issue', () => {
  it('publishes the first revision as it was written, and closes the draft', async () => {
    const revision = await issued('ISS-1');

    expect(revision).toMatchObject({
      systemCode: 'ISS-1',
      revisionNo: 1,
      basis: 'initial',
      reason: null,
      body: BODY,
      difference: null,
    });
    expect(revision.contentSha256).toMatch(/^[0-9a-f]{64}$/);
    expect((await call('designLead', 'GET', path('ISS-1'))).statusCode).toBe(404);
    // The stored rows compare as the written ones do.
    const offer = { maker: 'Northwind Detection', values: { '2.1': { number: 90, unit: 'dB' } } };
    const specification = (body: RequirementBody) => ({
      requirements: body.clauses,
      vendorList: { makers: body.makers.map((maker) => maker.name), orEqual: body.orEqual },
    });
    expect(compareOffer(specification(revision.body), offer)).toEqual(
      compareOffer(specification(BODY), offer),
    );
    const { rows } = await run(
      `select 1 from outbox_event where event_type = 'requirement.issued.v1' and aggregate_id = $1`,
      [revision.systemId],
    );
    expect(rows).toHaveLength(1);
  });

  it.each(['engineer', 'developer', 'resident', 'outsider', 'stranger'] as const)(
    'is read by the %s',
    async (who) => {
      const { systemId } = await issued(`READ-${who.toUpperCase()}`);

      const list = await call(who, 'GET', '/requirement-systems');
      const one = await call(who, 'GET', `/requirement-systems/${systemId}/revisions/1`);

      expect(list.json<RequirementSystems>().data.map((row) => row.id)).toContain(systemId);
      expect(one.statusCode, one.body).toBe(200);
    },
  );

  it('asks for a reason the next time, and shows what changed', async () => {
    await issued('ISS-2');
    const changed = {
      ...BODY,
      orEqual: true,
      clauses: [
        { ...clause('2.1'), kind: 'at_least', value: 90, unit: 'dB' },
        ...BODY.clauses.slice(2),
        { ...clause('2.9'), kind: 'judged' },
      ],
      makers: BODY.makers.slice(0, 1),
    };
    await save('designLead', 'ISS-2', { body: changed });
    expect(codeOf(await issue('designLead', 'ISS-2'))).toBe('REQUIREMENT_INCOMPLETE');

    const response = await issue('designLead', 'ISS-2', { reason: 'Louder sounders agreed' });

    const revision = response.json<RequirementRevision>();
    expect(revision, response.body).toMatchObject({
      revisionNo: 2,
      basis: 'correction',
      reason: 'Louder sounders agreed',
      difference: {
        clauses: { added: ['2.9'], removed: ['2.2'], changed: ['2.1'] },
        makers: { added: [], removed: ['BLUE CRANE SAFETY'], changed: [] },
        certificates: false,
        orEqual: true,
      },
    });
    const first = await call(
      'engineer',
      'GET',
      `/requirement-systems/${revision.systemId}/revisions/1`,
    );
    expect(first.json<RequirementRevision>().body).toEqual(BODY);
    const list = await call('engineer', 'GET', '/requirement-systems');
    expect(
      list.json<RequirementSystems>().data.find((row) => row.systemCode === 'ISS-2'),
    ).toMatchObject({ latestRevisionNo: 2 });
  });

  it('refuses a draft that nobody could comply with', async () => {
    await save('designLead', 'ISS-3', { body: { ...BODY, clauses: [] } });
    expect(codeOf(await issue('designLead', 'ISS-3'))).toBe('REQUIREMENT_INCOMPLETE');
    await save('designLead', 'ISS-3', { body: { ...BODY, makers: [] } }, { version: 1 });
    expect(codeOf(await issue('designLead', 'ISS-3'))).toBe('REQUIREMENT_INCOMPLETE');
  });

  it('is not for the document controller, who only writes', async () => {
    await save('librarian', 'ISS-4');
    expect((await issue('librarian', 'ISS-4')).statusCode).toBe(403);
  });

  it('keeps a system to the company that issued it first', async () => {
    await issued('ISS-5');
    await save('mepLead', 'ISS-5');

    expect(codeOf(await issue('mepLead', 'ISS-5'))).toBe('REQUIREMENT_SYSTEM_TAKEN');
  });
});

describe('what is issued, in the database', () => {
  const asConsultant = (text: ReturnType<typeof sql>) =>
    fixture.asParty(IDS.consultant, (tx) => tx.execute(text));

  it('is never changed or removed', async () => {
    await issued('DB-1');
    for (const table of ['systems', 'revisions', 'clauses', 'makers', 'certificates']) {
      const name = sql.identifier(`requirement_${table}`);
      await expect(asConsultant(sql`update ${name} set project_id = project_id`)).rejects.toThrow();
      await expect(asConsultant(sql`delete from ${name}`)).rejects.toThrow();
    }
  });

  it('takes no line after the transaction that issued it', async () => {
    const { systemId } = await issued('DB-2');
    const added = asConsultant(sql`
      insert into requirement_makers
        (tenant_id, project_id, owner_org_id, revision_id, position, maker_name, maker_key)
      select tenant_id, project_id, owner_org_id, id, 99, 'Late', 'LATE'
        from requirement_revisions where system_id = ${systemId}`);

    await expect(added).rejects.toMatchObject({ cause: { code: 'RQ001' } });
  });

  it('takes no revision from a company that did not issue the system', async () => {
    const { systemId } = await issued('DB-3');

    await expect(
      fixture.asParty(MEP, (tx) =>
        tx.execute(sql`
          insert into requirement_revisions
            (tenant_id, project_id, owner_org_id, system_id, revision_no, name_en, name_ar,
             discipline_code, spec_section_id, or_equal, basis, reason, issued_by, content_sha256,
             draft_version)
          select tenant_id, project_id, ${MEP}, system_id, 2, name_en, name_ar, discipline_code,
                 spec_section_id, or_equal, 'correction', 'x', issued_by, content_sha256,
                 draft_version
            from requirement_revisions where system_id = ${systemId}`),
      ),
    ).rejects.toMatchObject({ cause: { code: '23503' } });
  });

  const system = (org: string, owner: string, code: string) =>
    fixture.asParty(org, (tx) =>
      tx.execute(sql`
        insert into requirement_systems
          (tenant_id, project_id, owner_org_id, system_code, name_en, name_ar, discipline_code,
           spec_section_id, created_by)
        select ${IDS.tenantA}, ${IDS.projectA1}, ${owner}, ${code}, 'x', 'x', 'ELE', ${SECTION}, id
          from users limit 1`),
    );

  it.each([
    ['contractor', IDS.contractor, IDS.contractor],
    ['client', IDS.client, IDS.client],
    ['consultant in another company’s name', MEP, IDS.consultant],
  ])('takes no system from the %s', async (_, org, owner) => {
    await expect(system(org, owner, 'DB-4')).rejects.toMatchObject({ cause: { code: '42501' } });
  });
});
