/**
 * The submittals a specification book asks for
 * (docs/design/specified-against-submitted.md section 11), in real sessions.
 */
import {
  type BookReadingResponse,
  type ProblemDetails,
  type RequiredSubmittal,
  type RequiredSubmittals,
  type SubmittalDetail,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import {
  addFile,
  addRequiredFiles,
  call,
  COMMENT,
  commanded,
  create,
  decided,
  fixture,
  join,
  type Person,
  run,
  startStory,
  stopStory,
  userOf,
} from './submittal-story.fixture.js';
import { drawingWords, words } from './file-words.fixture.js';

const SECTION = '5ec5ec00-0000-4000-8000-000000000001';
const BOOK = [
  'SECTION 09 30 13 CERAMIC TILING 1.2 ACTION SUBMITTALS A. Product Data: For each type.',
  'B. Shop Drawings: Show layouts. C. Warranty terms. 1.3 QUALITY ASSURANCE A. Installer.',
];
/** Who has no part in writing requirements, whatever else they may do. */
const NOT_WRITERS = ['engineer', 'manager', 'developer', 'resident', 'stranger'] as const;

/** The consultant holds a submittal once the contractor's own check has passed it. */
async function sent(id: string): Promise<void> {
  await commanded('engineer', id, 'submit');
  await decided('checker', id, { outcome: 'approved' });
}

/** Sends a submittal whose data sheet holds these words. */
async function sentWithBook(id: string, pages: readonly string[]): Promise<string> {
  const attachment = await addFile(id, 'datasheet');
  await words(attachment, pages);
  await addFile(id, 'compliance_statement');
  await sent(id);
  return attachment;
}

/** A submittal whose file holds the book, and the file. */
let submittal: string;
let file: string;

/** The consultant holds a submittal once the contractor's own check has passed it. */
async function sent(id: string): Promise<void> {
  await commanded('engineer', id, 'submit');
  await decided('checker', id, { outcome: 'approved' });
}

/** Sends a submittal whose data sheet holds these words. */
async function sentWithBook(id: string, pages: readonly string[]): Promise<string> {
  const attachment = await addFile(id, 'datasheet');
  await words(attachment, pages);
  await addFile(id, 'compliance_statement');
  await sent(id);
  return attachment;
}

/** A submittal whose file holds the book, and the file. */
let submittal: string;
let file: string;

/** Files pages of words for a file, as the text job does. */
async function words(attachmentId: string, pages: readonly string[]): Promise<void> {
  await run(
    `insert into grt_text_jobs (id, tenant_id, project_id, record_type, record_id, attachment_id,
       requested_org_id, source_sha256)
     select gen_random_uuid(), tenant_id, project_id, record_type, record_id, id,
       uploaded_org_id, sha256 from grt_attachments where id = $1`,
    [attachmentId],
  );
  for (const [index, body] of pages.entries()) {
    await run(
      `insert into grt_document_pages (tenant_id, project_id, record_type, record_id,
         attachment_id, requested_org_id, page_no, part_no, body)
       select tenant_id, project_id, record_type, record_id, attachment_id, requested_org_id,
         $2, 1, $3
       from grt_text_jobs where attachment_id = $1`,
      [attachmentId, index + 1, body],
    );
  }
}

/** A clean file with these words on the revision of a drawing, uploaded by its company. */
async function drawingWords(who: Person, drawingId: string, pages: readonly string[]) {
  const org = who === 'checker' ? IDS.contractor : IDS.consultant;
  const id = randomUUID();
  const key = (area: string) => `t/${IDS.tenantA}/${IDS.projectA1}/${area}/protected-${id}`;
  await run(
    `insert into grt_attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
       uploaded_org_id, original_filename, declared_content_type, size_bytes, storage_key)
     select $1, r.tenant_id, r.project_id, 'drawing_revision', r.id, $3, $4, 'notes.pdf',
       'application/pdf', 10, $5
     from drawing_revisions r where r.drawing_id = $2`,
    [id, drawingId, userOf(who), org, key('pending')],
  );
  await run(
    `update grt_attachments set status = 'quarantined', sha256 = repeat('a', 64), storage_key = $2
     where id = $1`,
    [id, key('stored')],
  );
  await run(`update grt_attachments set status = 'clean' where id = $1`, [id]);
  const { rowCount } = await run('select 1 from grt_attachments where id = $1', [id]);
  expect(rowCount).toBe(1);
  await words(id, pages);
}

beforeAll(async () => {
  await startStory();
  await run(
    `insert into spec_sections (id, tenant_id, project_id, owner_org_id, section_no, title_en, source)
     values ($1, $2, $3, $4, '093013', 'Tiling', 'manual')`,
    [SECTION, IDS.tenantA, IDS.projectA1, IDS.consultant],
  );
  for (const who of ['designLead', 'librarian', 'electricalLead', 'outsider'] as const) {
    await join(who);
  }
  // Sent, so that the consultant holds it.
  submittal = await create();
  file = await sentWithBook(submittal, BOOK);
}, 300_000);
afterAll(stopStory);

const codeOf = (response: { body: string }) => (JSON.parse(response.body) as ProblemDetails).code;

const reading = (who: Person, sourceId = submittal, source = 'submittal') =>
  call(who, 'GET', `/specification-readings?source=${source}&sourceId=${sourceId}`);

async function linesFor(who: Person, sourceId = submittal) {
  const response = await reading(who, sourceId);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<BookReadingResponse>();
}

const lineAt = async (clause: string) => {
  const line = (await linesFor('designLead')).lines.find((one) => one.clause === clause);
  if (line === undefined) throw new Error(`No line ${clause}.`);
  return line;
};

const accept = (who: Person, key: string, over: object = {}) =>
  call(who, 'POST', '/required-submittals', {
    body: {
      source: 'submittal',
      sourceId: submittal,
      key,
      kind: 'mas',
      titleEn: 'Tile data sheets',
      disciplineCode: 'ARC',
      ...over,
    },
  });

const listFor = async (who: Person) => {
  const response = await call(who, 'GET', '/required-submittals');
  expect(response.statusCode, response.body).toBe(200);
  return response.json<RequiredSubmittals>().data;
};

const withdraw = (who: Person, id: string) =>
  call(who, 'POST', `/required-submittals/${id}/withdraw`);

describe('the reading of a book', () => {
  it('proposes the lines of the file, with clause, kind and page', async () => {
    const { read, truncated, lines } = await linesFor('designLead');

    expect([read, truncated]).toEqual([true, false]);
    expect(
      lines.map((line) => [line.sectionNo, line.clause, line.kind, line.pageNo, line.accepted]),
    ).toEqual([
      ['09 30 13', '1.2 A', 'mas', 1, false],
      ['09 30 13', '1.2 B', 'shop_drawing', 2, false],
      ['09 30 13', '1.2 C', null, 2, false],
    ]);
  });

  it.each(NOT_WRITERS)('is not for the %s', async (who) => {
    expect((await reading(who)).statusCode).toBe(403);
  });

  it('is of a record the person may open, and of no other', async () => {
    // A draft of the contractor, which the consultant holds no part of.
    const draft = await call('engineer', 'POST', '/submittals', {
      body: { kind: 'mas', titleEn: 'Second', disciplineCode: 'ARC', countryOfOrigin: 'AE' },
    });
    expect(draft.statusCode, draft.body).toBe(201);
    const { id } = draft.json<SubmittalDetail>();
    await words(await addFile(id, 'datasheet'), BOOK);

    expect((await call('designLead', 'GET', `/submittals/${id}`)).statusCode).toBe(404);
    expect((await reading('designLead', id)).statusCode).toBe(404);
    expect((await reading('designLead', '5ec5ec00-0000-4000-8000-0000000000ff')).statusCode).toBe(
      404,
    );
    expect((await reading('designLead', id, 'drawing')).statusCode).toBe(404);
  });

  it('is of the latest revision: what it no longer asks is not proposed', async () => {
    const id = await create({ titleEn: 'Revised' });
    await sentWithBook(id, BOOK);
    await decided('resident', id, { outcome: 'revise_and_resubmit', comment: COMMENT });
    await commanded('engineer', id, 'revisions');
    await sentWithBook(id, ['SECTION 09 91 23 1.2 SUBMITTALS A. Samples of paint.']);

    expect((await linesFor('designLead', id)).lines.map((line) => line.sectionNo)).toEqual([
      '09 91 23',
    ]);
  });

  it('is not of a submittal outside the disciplines of the person', async () => {
    expect((await reading('electricalLead')).statusCode).toBe(404);
  });

  it('reads a drawing file of the company, and nothing of a file it does not hold', async () => {
    const drawingBy = async (who: Person) => {
      const response = await call(who, 'POST', '/drawings', {
        body: {
          titleEn: `Notes of ${who}`,
          titleAr: 'ملاحظات',
          disciplineCode: 'ARC',
          drawingType: 'shop_drawing',
        },
      });
      expect(response.statusCode, response.body).toBe(201);
      const { id } = response.json<{ id: string }>();
      const revised = await call(who, 'POST', `/drawings/${id}/revisions`, {
        body: { reasonForIssue: 'Issue' },
      });
      expect(revised.statusCode, revised.body).toBe(201);
      await drawingWords(who, id, BOOK);
      return id;
    };
    const own = await drawingBy('librarian');
    const theirs = await drawingBy('checker');

    const read = await reading('designLead', own, 'drawing');
    expect(read.statusCode, read.body).toBe(200);
    expect(read.json<BookReadingResponse>().lines).toHaveLength(3);
    const held = await reading('designLead', theirs, 'drawing');
    expect(held.statusCode, held.body).toBe(200);
    expect(held.json<BookReadingResponse>()).toMatchObject({ read: false, lines: [] });
  });

  it('says that nothing is read rather than that nothing is asked', async () => {
    const id = await create({ titleEn: 'Unread' });
    await addRequiredFiles(id);
    await sent(id);

    expect(await linesFor('designLead', id)).toEqual({ read: false, truncated: false, lines: [] });
  });
});

describe('a line', () => {
  it('is accepted with what the file says, whatever the person calls it', async () => {
    const line = await lineAt('1.2 A');

    const response = await accept('designLead', line.key);

    expect(response.statusCode, response.body).toBe(201);
    const accepted = response.json<RequiredSubmittal>();
    expect(accepted).toMatchObject({
      sectionNo: '09 30 13',
      specSectionId: SECTION,
      clause: '1.2 A',
      pageNo: 1,
      kind: 'mas',
      titleEn: 'Tile data sheets',
      disciplineCode: 'ARC',
      state: 'accepted',
    });
    expect((await lineAt('1.2 A')).accepted).toBe(true);
    const stored = await run(
      'select source_file_id, owner_org_id from required_submittals where id = $1',
      [accepted.id],
    );
    expect(stored.rows[0]).toEqual({ source_file_id: file, owner_org_id: IDS.consultant });
    const audit = await run(
      `select action from audit_event where record_type = 'required_submittal' and record_id = $1`,
      [accepted.id],
    );
    expect(audit.rows).toEqual([{ action: 'required_submittal.accepted' }]);
  });

  it('is accepted once', async () => {
    const line = await lineAt('1.2 A');

    const again = await accept('librarian', line.key);

    expect(codeOf(again), again.body).toBe('REQUIRED_SUBMITTAL_ACCEPTED');
  });

  it('must be in the file, and its title holds no amount', async () => {
    const forged = await accept('designLead', 'a'.repeat(64));
    expect(codeOf(forged), forged.body).toBe('REFERENCE_INVALID');
    const line = await lineAt('1.2 B');
    const priced = await accept('designLead', line.key, { titleEn: 'Tiles, AED 4,500' });
    expect(codeOf(priced), priced.body).toBe('MONEY_IN_TEXT');
    const noKind = await accept('designLead', line.key, { kind: null });
    expect(noKind.statusCode, noKind.body).toBe(400);
  });

  it('is accepted only within the disciplines of the person', async () => {
    const line = await lineAt('1.2 B');

    const response = await accept('electricalLead', line.key, { disciplineCode: 'ARC' });

    expect(response.statusCode, response.body).toBe(403);
  });

  it.each(NOT_WRITERS)('is not accepted or withdrawn by the %s', async (who) => {
    const [first] = await listFor('designLead');
    expect((await accept(who, (await lineAt('1.2 B')).key)).statusCode).toBe(403);
    expect((await withdraw(who, first?.id ?? '')).statusCode).toBe(403);
  });
});

describe('the list', () => {
  it.each(['designLead', 'librarian'] as const)('is read by the %s', async (who) => {
    expect((await listFor(who)).map((row) => row.clause)).toEqual(['1.2 A']);
  });

  it('keeps a withdrawn line, and takes the same line again', async () => {
    const [row] = await listFor('designLead');
    const id = row?.id ?? '';
    expect((await withdraw('electricalLead', id)).statusCode).toBe(403);

    const first = await withdraw('librarian', id);
    const second = await withdraw('designLead', id);

    expect(first.statusCode, first.body).toBe(200);
    expect(second.json<RequiredSubmittal>().state).toBe('withdrawn');
    // Asking again changes nothing: the row keeps who did it first.
    const stored = await run('select withdrawn_by from required_submittals where id = $1', [id]);
    expect(stored.rows).toEqual([{ withdrawn_by: userOf('librarian') }]);
    expect((await lineAt('1.2 A')).accepted).toBe(false);
    expect((await accept('designLead', (await lineAt('1.2 A')).key)).statusCode).toBe(201);
    expect((await listFor('designLead')).map((one) => one.state).sort()).toEqual([
      'accepted',
      'withdrawn',
    ]);
    expect((await withdraw('designLead', SECTION)).statusCode).toBe(404);
  });

  it('is changed by nobody in the database but to withdraw a line', async () => {
    const asConsultant = (statement: string) =>
      fixture.asParty(IDS.consultant, (tx) => tx.execute(sql.raw(statement)));
    const withdrawAll = `update required_submittals set state = 'withdrawn',
      withdrawn_by = accepted_by, withdrawn_at = now() where state = 'accepted'`;

    await expect(
      fixture.asParty(IDS.contractor, (tx) => tx.execute(sql.raw(withdrawAll))),
    ).rejects.toThrow();
    // The consultant may do that and nothing else. With every line withdrawn, no other rule
    // stands between these statements and the table.
    await asConsultant(withdrawAll);
    await expect(asConsultant(`delete from required_submittals`)).rejects.toThrow();
    await expect(asConsultant(`update required_submittals set title_en = 'x'`)).rejects.toThrow();
    const newest = `(select id from required_submittals order by accepted_at desc limit 1)`;
    await expect(
      asConsultant(
        `update required_submittals set state = 'accepted', withdrawn_by = null,
           withdrawn_at = null where id = ${newest}`,
      ),
    ).rejects.toThrow();
  });
});
