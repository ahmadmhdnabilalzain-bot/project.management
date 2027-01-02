/**
 * The checks before a drawing is sent (design 02 §2.4.7), in real sessions, on sheets that carry
 * real text.
 */
import { randomUUID } from 'node:crypto';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import type { PrecheckReport, PrecheckSetting, SubmittalDetail } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { previousMarking } from '../../src/modules/document-control/submittals/precheck/precheck.repository.js';
import { IDS } from '../grants/grants-fixture.js';
import { seedWorkPackage } from '../support/work-package.js';
import {
  commanded,
  addFile,
  call,
  command,
  copyKeyOf,
  create,
  fixture,
  join,
  type Person,
  read,
  run,
  startStory,
  stopStory,
  storage,
  userOf,
} from './submittal-story.fixture.js';

let trade: string;

beforeAll(async () => {
  await startStory();
  await join('librarian');
  const owner = { tenantId: IDS.tenantA, projectId: IDS.projectA1, userId: userOf('engineer') };
  trade = await seedWorkPackage(run, owner);
}, 300_000);
afterAll(stopStory);

/** A sheet whose title block, at its foot on the right, says what is given. */
async function sheet(fields: Readonly<Record<string, string>>): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const page = document.addPage([1000, 700]);
  const font = await document.embedFont(StandardFonts.Helvetica);
  Object.entries(fields).forEach(([label, value], index) => {
    const y = 40 + index * 30;
    page.drawText(label, { x: 700, y, size: 9, font });
    page.drawText(value, { x: 790, y, size: 9, font });
  });
  return document.save();
}
const COMPLETE = {
  'Drawing No.': 'S-201',
  Title: 'Slab details',
  Rev: 'B',
  Date: '12/11/2026',
};
const { Rev: _, ...NO_REVISION } = COMPLETE;

/** A draft shop drawing whose copy for review holds these bytes. */
async function draftWith(bytes: Uint8Array, drawingRef = 'S-201'): Promise<string> {
  const id = await create({
    kind: 'shop_drawing',
    drawingRef,
    wbsNodeId: trade,
    countryOfOrigin: undefined,
  });
  const file = await addFile(id, 'primary');
  await storage.put({
    key: await copyKeyOf(file),
    body: bytes,
    contentType: 'application/pdf',
  });
  return id;
}

const path = (id: string) => `/submittals/${id}/precheck`;
async function ran(who: Person, id: string): Promise<PrecheckReport> {
  const answer = await call(who, 'POST', path(id));
  expect(answer.statusCode, answer.body).toBe(200);
  return answer.json<PrecheckReport>();
}
const findings = (report: PrecheckReport) =>
  report.data.map(({ checkKey, result, detailCode }) => [checkKey, result, detailCode]);
const stored = async (id: string): Promise<unknown[]> =>
  (
    await run(
      `select r.check_key, r.result, r.run_kind from submittal_precheck_results r
         join submittal_revisions v on v.id = r.submittal_revision_id
        where v.submittal_id = $1`,
      [id],
    )
  ).rows as unknown[];

const titleBlock = (severity: 'block' | 'warn'): PrecheckSetting => ({
  checkKey: 'title_block_present',
  enabled: true,
  severity,
  kinds: ['shop_drawing', 'drawing'],
  params: {
    fields: ['number', 'title', 'revision', 'date'],
    regions: [{ x0: 0.6, y0: 0, x1: 1, y1: 0.4 }],
  },
});
const save = (who: Person, setting: PrecheckSetting) =>
  call(who, 'PUT', '/precheck-settings', { body: setting });

describe('a drawing whose title block lacks its revision', () => {
  it('is refused at submit, and the finding is kept', async () => {
    const id = await draftWith(await sheet(NO_REVISION));

    const refused = await command('engineer', id, 'submit');

    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json<{ code: string }>().code).toBe('PRE_SUBMISSION_CHECK_FAILED');
    expect(refused.json<{ errors: unknown }>().errors).toEqual([
      { path: 'checks.title_block_present.files.0.revision', message: 'TITLE_BLOCK_FIELD_MISSING' },
    ]);
    expect((await read('engineer', id)).state).toBe('draft');
    expect(await stored(id)).toContainEqual({
      check_key: 'title_block_present',
      result: 'fail',
      run_kind: 'submit',
    });
  });

  it('is sent with a warning once the project only warns', async () => {
    expect((await save('librarian', titleBlock('warn'))).statusCode).toBe(200);
    const id = await draftWith(await sheet(NO_REVISION));

    const sent = await command('engineer', id, 'submit');

    expect(sent.statusCode, sent.body).toBe(200);
    expect(sent.json<SubmittalDetail>().state).not.toBe('draft');
    const report = await call('engineer', 'GET', path(id));
    expect(report.statusCode, report.body).toBe(200);
    expect(findings(report.json<PrecheckReport>())).toContainEqual([
      'title_block_present',
      'fail',
      'TITLE_BLOCK_FIELD_MISSING',
    ]);
    expect((await save('librarian', titleBlock('block'))).statusCode).toBe(200);
  });
});

describe('a dry run', () => {
  it('passes a complete sheet and changes nothing of the draft', async () => {
    const id = await draftWith(await sheet(COMPLETE));
    const before = await read('engineer', id);

    const report = await ran('engineer', id);

    expect(findings(report)).toEqual([
      ['revision_scheme', 'pass', null],
      ['title_block_present', 'pass', null],
    ]);
    expect(await read('engineer', id)).toEqual(before);
  });

  it('cannot check a sheet without text, and does not stop the submit', async () => {
    const id = await draftWith(await sheet({}));

    expect(findings(await ran('engineer', id)).map(([, result]) => result)).toEqual([
      'not_checkable',
      'not_checkable',
    ]);
    expect((await command('engineer', id, 'submit')).statusCode).toBe(200);
  });

  it('holds the file name to the pattern the project sets', async () => {
    const pattern: PrecheckSetting = {
      checkKey: 'file_name_convention',
      enabled: true,
      severity: 'warn',
      kinds: ['shop_drawing'],
      params: { patterns: { shop_drawing: 'S-{SEQ:3}-{ANY}' } },
    };
    await run(`update projects set code = 'MT' where id = $1 and code is null`, [IDS.projectA1]);
    await run(
      `update participants set short_code = 'ABC'
        where project_id = $1 and organisation_id = $2 and short_code = ''`,
      [IDS.projectA1, IDS.contractor],
    );
    expect((await save('librarian', pattern)).statusCode).toBe(200);
    const id = await draftWith(await sheet(COMPLETE));

    expect(findings(await ran('engineer', id))).toContainEqual([
      'file_name_convention',
      'fail',
      'FILE_NAME_PATTERN_MISMATCH',
    ]);
  });

  it('refuses a regular expression as a pattern', async () => {
    const answer = await call('librarian', 'PUT', '/precheck-settings', {
      body: {
        checkKey: 'file_name_convention',
        enabled: true,
        severity: 'warn',
        kinds: ['shop_drawing'],
        params: { patterns: { shop_drawing: '(a+)+$' } },
      },
    });

    expect(answer.statusCode, answer.body).toBe(400);
  });
});

describe('a drawing that is not a PDF', () => {
  it('is not sent as a design drawing, which becomes a sheet of the register', async () => {
    const id = await create({ kind: 'drawing', drawingRef: 'S-201', countryOfOrigin: undefined });
    await addFile(id, 'primary', false, 'image/tiff');

    const refused = await command('engineer', id, 'submit');

    expect(refused.statusCode, refused.body).toBe(400);
    expect(refused.json()).toMatchObject({ errors: [{ path: 'files.primary' }] });
  });

  it('is said to be not checkable, and is sent', async () => {
    const id = await create({
      kind: 'shop_drawing',
      drawingRef: 'S-201',
      wbsNodeId: trade,
      countryOfOrigin: undefined,
    });
    await addFile(id, 'primary', false, 'image/tiff');

    // The file name is read without opening the file, so its check still speaks.
    const opened = findings(await ran('engineer', id)).filter(
      ([checkKey]) => checkKey !== 'file_name_convention',
    );
    expect(opened).toEqual([
      ['revision_scheme', 'not_checkable', null],
      ['title_block_present', 'not_checkable', null],
    ]);
    const sent = await command('engineer', id, 'submit');
    expect(sent.statusCode, sent.body).toBe(200);
  });
});

/** A drawing of the register with one sheet for each entry, oldest first. */
async function registered(
  ref: string,
  sheets: readonly {
    readonly marking: string;
    readonly container: 'shared' | 'published' | 'superseded';
    readonly source?: string;
  }[],
): Promise<void> {
  const drawing = randomUUID();
  const number = `DWG-AAA1-${ref}`;
  const owner = [IDS.tenantA, IDS.projectA1];
  await run(
    `insert into record_number_issue (tenant_id, project_id, series, number, sequence_value, scheme_version)
     values ($1, $2, 'DWG', $3, $4, 0)`,
    [...owner, number, Number(ref)],
  );
  await run(
    `insert into drawings (id, tenant_id, project_id, owner_org_id, ref, title_en, discipline_code, drawing_type)
     values ($3, $1, $2, $4, $5, 'Slab', 'ARC', 'shop_drawing')`,
    [...owner, drawing, IDS.contractor, number],
  );
  for (const [index, sheetOf] of sheets.entries()) {
    const revision = randomUUID();
    await fixture.asParty(IDS.contractor, async (tx) => {
      await tx.execute(sql`
        insert into drawing_revisions (id, tenant_id, project_id, drawing_id, owner_org_id, seq,
          code, reason_for_issue, sheet_revision, source_submittal_revision_id, created_at)
        values (${revision}, ${IDS.tenantA}, ${IDS.projectA1}, ${drawing}, ${IDS.contractor},
          ${index + 1}, ${`P0${String(index + 1)}`}, 'Issue', ${sheetOf.marking},
          ${sheetOf.source ?? null}, now() + make_interval(secs => ${index + 1}))`);
      await tx.execute(sql`select pm_grants.grant_record_access(
        'drawing_revision', ${revision}::uuid, ${IDS.contractor}::uuid, 'originator')`);
    });
    const to = (set: string) =>
      run(`update drawing_revisions set ${set} where id = $1`, [revision]);
    await to(`container = 'shared'`);
    if (sheetOf.container === 'shared') continue;
    await to(`container = 'published'`);
    if (sheetOf.container === 'superseded') {
      await to(`container = 'archived', archive_reason = 'superseded'`);
    }
  }
}

describe('the marking the register holds', () => {
  const marked = async (marking: string, drawingRef: string, own: 'published' | 'shared') => {
    const id = await draftWith(await sheet({ ...COMPLETE, Rev: marking }), drawingRef);
    const { revisionId } = await read('engineer', id);
    await registered(drawingRef.slice(-4), [
      { marking: 'A', container: 'superseded' },
      // The sheet opened for this very submission, then one of a round that was sent back.
      { marking: 'B', container: own, source: revisionId },
      { marking: 'C', container: 'shared' },
    ]);
    const report = await ran('engineer', id);
    return report.data.find((each) => each.checkKey === 'revision_scheme');
  };

  it('is that of a sheet issued before, not of this submission nor of a round sent back', async () => {
    expect(await marked('B', 'DWG-AAA1-9001', 'published')).toMatchObject({ result: 'pass' });
  });

  it('still holds the draft to the marking after a superseded sheet', async () => {
    expect(await marked('C', 'DWG-AAA1-9002', 'shared')).toMatchObject({
      result: 'fail',
      expected: 'B',
    });
  });
});

describe('what the sheet of an earlier revision said', () => {
  it('is taken from a revision that was sent, never from a draft that was dropped', async () => {
    const id = await draftWith(await sheet(COMPLETE));
    expect((await command('engineer', id, 'submit')).statusCode).toBe(200);
    const dropped = randomUUID();
    await fixture.asParty(IDS.contractor, async (tx) => {
      await tx.execute(sql`
        insert into submittal_revisions (id, tenant_id, project_id, owner_org_id, submittal_id,
          revision_no, title_en, state)
        select ${dropped}, tenant_id, project_id, owner_org_id, submittal_id, 2, title_en, 'discarded'
          from submittal_revisions where submittal_id = ${id} and revision_no = 1`);
      await tx.execute(sql`select pm_grants.grant_record_access(
        'submittal_revision', ${dropped}::uuid, ${IDS.contractor}::uuid, 'originator')`);
    });
    await run(
      `insert into submittal_precheck_results
       select (jsonb_populate_record(r, jsonb_build_object(
           'id', gen_random_uuid(), 'submittal_revision_id', $2::uuid,
           'run_id', gen_random_uuid(), 'found_value', 'Z'))).*
         from submittal_precheck_results r
         join submittal_revisions v on v.id = r.submittal_revision_id
        where v.submittal_id = $1 and r.check_key = 'revision_scheme'`,
      [id, dropped],
    );

    const marking = await fixture.asParty(IDS.contractor, (tx) => previousMarking(tx, id, 3));

    expect(marking).toBe('B');
  });
});

describe('what a run leaves alone', () => {
  it('leaves the bytes of the file as they were', async () => {
    const bytes = await sheet(NO_REVISION);
    const id = await draftWith(bytes);
    const [file] = (await read('engineer', id)).files;
    const key = await copyKeyOf(file?.attachmentId ?? '');

    await ran('engineer', id);
    await command('engineer', id, 'submit');

    expect(await storage.readBytes(key, bytes.length)).toEqual(bytes);
  });

  it('keeps the severity an earlier run was made under', async () => {
    const id = await draftWith(await sheet(NO_REVISION));
    await ran('engineer', id);
    const severities = async (): Promise<unknown[]> =>
      (
        await run(
          `select r.severity from submittal_precheck_results r
             join submittal_revisions v on v.id = r.submittal_revision_id
            where v.submittal_id = $1 and r.check_key = 'title_block_present'`,
          [id],
        )
      ).rows as unknown[];

    expect((await save('librarian', titleBlock('warn'))).statusCode).toBe(200);

    expect(await severities()).toEqual([{ severity: 'block' }]);
    expect((await save('librarian', titleBlock('block'))).statusCode).toBe(200);
  });
});

describe('what the page shows', () => {
  it('is the latest run, also after a submit was refused', async () => {
    const id = await draftWith(await sheet(NO_REVISION));
    await command('engineer', id, 'submit');
    expect((await save('librarian', titleBlock('warn'))).statusCode).toBe(200);

    const report = await ran('engineer', id);

    expect(report.data.find((found) => found.checkKey === 'title_block_present')).toMatchObject({
      severity: 'warn',
    });
    expect((await save('librarian', titleBlock('block'))).statusCode).toBe(200);
  });

  it('leaves out a check the project does not hold this kind to', async () => {
    const elsewhere: PrecheckSetting = { ...titleBlock('block'), kinds: ['drawing'] };
    expect((await save('librarian', elsewhere)).statusCode).toBe(200);
    const id = await draftWith(await sheet(NO_REVISION));

    const report = await ran('engineer', id);

    expect(report.data.map((found) => found.checkKey)).not.toContain('title_block_present');
    expect((await save('librarian', titleBlock('block'))).statusCode).toBe(200);
  });
});

describe('a run that finds nothing to say', () => {
  it('does not leave the failures of an earlier run on show', async () => {
    const id = await draftWith(await sheet(NO_REVISION));
    await ran('engineer', id);
    const elsewhere: PrecheckSetting = { ...titleBlock('block'), kinds: ['drawing'] };
    expect((await save('librarian', elsewhere)).statusCode).toBe(200);

    const report = await ran('engineer', id);
    const shown = await call('engineer', 'GET', path(id));

    for (const each of [report, shown.json<PrecheckReport>()]) {
      expect(each.data.map((found) => found.checkKey)).not.toContain('title_block_present');
    }
    expect((await save('librarian', titleBlock('block'))).statusCode).toBe(200);
  });
});

describe('a supporting file still being prepared', () => {
  it('does not keep the drawing from being read', async () => {
    const id = await draftWith(await sheet(NO_REVISION));
    await addFile(id, 'supporting', false);

    const report = await ran('engineer', id);

    expect(report.data).toContainEqual(
      expect.objectContaining({ checkKey: 'title_block_present', result: 'fail' }),
    );
  });
});

describe('a submit sent a second time', () => {
  it('is answered from the first, and not checked again after a recall', async () => {
    const id = await draftWith(await sheet(COMPLETE));
    const key = randomUUID();
    const first = await command('engineer', id, 'submit', { key });
    expect(first.statusCode, first.body).toBe(200);
    await commanded('engineer', id, 'recall');
    const before = (await stored(id)).length;

    const again = await command('engineer', id, 'submit', { key });

    expect(again.statusCode, again.body).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(await stored(id)).toHaveLength(before);
  });
});

describe('a draft that moves while it is being read', () => {
  it('takes none of the findings of that run', async () => {
    const id = await draftWith(await sheet(NO_REVISION));
    const read = storage.readBytes.bind(storage);
    const meanwhile = vi.spyOn(storage, 'readBytes').mockImplementationOnce(async (key, max) => {
      await addFile(id, 'supporting');
      return read(key, max);
    });

    await ran('engineer', id);

    meanwhile.mockRestore();
    expect(await stored(id)).toEqual([]);
  });
});

describe('who the checks answer', () => {
  it('keeps a draft and its findings from every other company', async () => {
    const id = await draftWith(await sheet(NO_REVISION));
    await ran('engineer', id);

    for (const who of ['resident', 'developer'] as const) {
      expect((await call(who, 'GET', path(id))).statusCode, who).toBe(404);
      expect([403, 404], who).toContain((await call(who, 'POST', path(id))).statusCode);
    }
  });

  it('lets the contractor read the settings and not set them', async () => {
    const answer = await call('engineer', 'GET', '/precheck-settings');

    expect(answer.statusCode, answer.body).toBe(200);
    expect((await save('engineer', titleBlock('warn'))).statusCode).toBe(403);
    // Who keeps the register of their own drawings still does not set what they are held to.
    expect((await save('checker', titleBlock('warn'))).statusCode).toBe(403);
  });

  it('keeps what a run found from being changed, even by the owner of the tables', async () => {
    await expect(run(`update submittal_precheck_results set result = 'pass'`, [])).rejects.toThrow(
      /never changed/,
    );
    const seen = await fixture.asParty(IDS.consultant, (tx) =>
      tx.execute(sql`select 1 from submittal_precheck_results where run_kind = 'dry_run'`),
    );
    expect(seen.rows).toEqual([]);
  });
});
