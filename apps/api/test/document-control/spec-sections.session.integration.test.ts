/**
 * The index of specification sections and its register (M02-6a, design 02 §2.5.1b). Real
 * application, real sessions for the contractor, the consultant, the client and a second
 * contractor; only the identity provider, the uploaded bytes and the copy job are stand-ins.
 */
import type { SpecSection, SpecSectionPage, SpecSectionRow, SubmittalDetail } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addFile,
  call,
  commanded,
  create,
  decided,
  fixture,
  join,
  startStory,
  stopStory,
} from './submittal-story.fixture.js';
import { IDS } from '../grants/grants-fixture.js';

beforeAll(async () => {
  await startStory();
  for (const who of ['librarian', 'structural', 'outsider'] as const) await join(who);
});
afterAll(stopStory);

const CSV = [
  'section_no,title_en,title_ar,division',
  '03 30 00,Cast-in-place concrete,,Concrete',
  '09 30 13,Ceramic tiling,البلاط الخزفي,Finishes',
].join('\n');

async function register(who: Parameters<typeof call>[0], query = ''): Promise<SpecSectionRow[]> {
  const response = await call(who, 'GET', `/spec-sections${query}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<SpecSectionPage>().data;
}

const section = async (who: Parameters<typeof call>[0], sectionNo: string) => {
  const row = (await register(who)).find((entry) => entry.sectionNo === sectionNo);
  if (row === undefined) throw new Error(`No section ${sectionNo}.`);
  return row;
};

const specification = (sectionNo: string) =>
  create({
    kind: 'specification',
    titleEn: 'Tiling specification',
    specSection: sectionNo,
    countryOfOrigin: undefined,
  });

describe('the section index', () => {
  it('is loaded from a file, and a second load changes nothing', async () => {
    const first = await call('librarian', 'POST', '/spec-sections/import', { body: { csv: CSV } });
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json()).toEqual({ added: 2, updated: 0, unchanged: 0, ignoredColumns: [] });

    const again = await call('librarian', 'POST', '/spec-sections/import', { body: { csv: CSV } });
    expect(again.json()).toMatchObject({ added: 0, updated: 0, unchanged: 2 });

    const renamed = CSV.replace('Ceramic tiling', 'Porcelain tiling');
    const third = await call('librarian', 'POST', '/spec-sections/import', {
      body: { csv: renamed },
    });
    expect(third.json()).toMatchObject({ added: 0, updated: 1, unchanged: 1 });
    expect(await section('resident', '09 30 13')).toMatchObject({
      titleEn: 'Porcelain tiling',
      titleAr: 'البلاط الخزفي',
      source: 'imported',
    });
  });

  it('refuses a file with a wrong line as a whole', async () => {
    const csv = 'section_no,title_en\n26 00 00,Electrical\n27 00 00,\n';
    const refused = await call('librarian', 'POST', '/spec-sections/import', { body: { csv } });
    expect(refused.statusCode, refused.body).toBe(400);
    expect(refused.json()).toMatchObject({ errors: [{ path: 'csv.line.3.titleEn' }] });
    expect((await register('librarian')).map((row) => row.sectionNo)).not.toContain('26 00 00');
  });

  it('adds one section, refuses its number twice, and retires it on the version read', async () => {
    const body = { sectionNo: '22 00 00', titleEn: 'Plumbing' };
    const added = await call('librarian', 'POST', '/spec-sections', { body });
    expect(added.statusCode, added.body).toBe(201);
    const twice = await call('librarian', 'POST', '/spec-sections', { body });
    expect(twice.statusCode, twice.body).toBe(422);
    expect(twice.json()).toMatchObject({ code: 'SPEC_SECTION_DUPLICATE' });

    const { id, rowVersion } = added.json<SpecSection>();
    const path = `/spec-sections/${id}`;
    const retire = { status: 'retired' };
    expect((await call('librarian', 'PATCH', path, { body: retire })).statusCode).toBe(428);
    const stale = await call('librarian', 'PATCH', path, { body: retire, version: rowVersion + 1 });
    expect(stale.statusCode, stale.body).toBe(409);
    const retired = await call('librarian', 'PATCH', path, { body: retire, version: rowVersion });
    expect(retired.statusCode, retired.body).toBe(200);
    expect(retired.json()).toMatchObject({ status: 'retired', rowVersion: rowVersion + 1 });
  });

  it('is changed only by a document manager of the client side or the lead consultant', async () => {
    const [first] = await register('resident');
    const body = { sectionNo: '31 00 00', titleEn: 'Earthworks' };
    // A contractor's document controller manages their own drawings, not the project's index.
    for (const who of ['developer', 'engineer', 'checker', 'outsider'] as const) {
      const added = await call(who, 'POST', '/spec-sections', { body });
      expect(added.statusCode, `${who}: ${added.body}`).toBe(403);
      const loaded = await call(who, 'POST', '/spec-sections/import', { body: { csv: CSV } });
      expect(loaded.statusCode, `${who}: ${loaded.body}`).toBe(403);
      const changed = await call(who, 'PATCH', `/spec-sections/${first?.id ?? ''}`, {
        body: { titleEn: 'Changed' },
        version: 1,
      });
      expect(changed.statusCode, `${who}: ${changed.body}`).toBe(403);
    }
  });

  it('is read by every company on the project, page by page and by search', async () => {
    const page = await call('stranger', 'GET', '/spec-sections?limit=1');
    expect(page.statusCode, page.body).toBe(200);
    const { data, page: at } = page.json<SpecSectionPage>();
    expect(data.map((row) => row.sectionNo)).toEqual(['03 30 00']);
    const next = await register('stranger', `?limit=1&cursor=${at.nextCursor ?? ''}`);
    expect(next.map((row) => row.sectionNo)).toEqual(['09 30 13']);
    expect((await register('developer', '?q=porcelain')).map((row) => row.sectionNo)).toEqual([
      '09 30 13',
    ]);
  });
});

describe('a specification submittal', () => {
  it('names a section of the index', async () => {
    const refused = await call('engineer', 'POST', '/submittals', {
      body: { kind: 'specification', titleEn: 'Roofing', specSection: '07 50 00' },
    });
    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json()).toMatchObject({ code: 'SPEC_SECTION_UNKNOWN' });
    // A retired number is no longer of the index.
    const retired = await call('engineer', 'POST', '/submittals', {
      body: { kind: 'specification', titleEn: 'Plumbing', specSection: '22 00 00' },
    });
    expect(retired.statusCode, retired.body).toBe(422);
  });

  it('shows in the register, counted only for who may read it', async () => {
    const { id: sectionId } = await section('engineer', '09 30 13');
    const id = await specification('09 30 13');
    const mas = await create({ specSection: '09 30 13' });

    expect(await section('engineer', '09 30 13')).toMatchObject({
      submittalCount: 1,
      relatedCount: 1,
      progress: 'draft',
      outcomeCode: null,
    });
    // Drafts are the contractor's own: to everyone else the section has nothing yet.
    for (const who of ['resident', 'developer', 'stranger'] as const) {
      expect(await section(who, '09 30 13'), who).toMatchObject({
        submittalCount: 0,
        relatedCount: 0,
        progress: 'not_submitted',
      });
    }
    const filtered = await call(
      'engineer',
      'GET',
      `/submittals?filter[specSectionId]=${sectionId}`,
    );
    expect(filtered.statusCode, filtered.body).toBe(200);
    expect(
      filtered
        .json<{ data: { id: string }[] }>()
        .data.map((row) => row.id)
        .sort(),
    ).toEqual([id, mas].sort());

    await addFile(id, 'primary');
    const sent = await commanded('engineer', id, 'submit');
    expect(sent.state).toBe('in_review');
    await decided('checker', id, { outcome: 'approved' });
    await decided('resident', id, {
      outcome: 'revise_and_resubmit',
      comment: 'State the slip resistance class.',
    });
    for (const who of ['engineer', 'resident', 'developer'] as const) {
      expect(await section(who, '09 30 13'), who).toMatchObject({
        submittalCount: 1,
        progress: 'returned',
        outcomeCode: 'C',
      });
    }
    expect(await section('stranger', '09 30 13')).toMatchObject({
      submittalCount: 0,
      progress: 'not_submitted',
      outcomeCode: null,
      openPointCount: 0,
    });

    // A newer specification of the section is its status, for who may read it.
    await specification('09 30 13');
    expect(await section('engineer', '09 30 13')).toMatchObject({
      submittalCount: 2,
      progress: 'draft',
    });
    expect(await section('resident', '09 30 13')).toMatchObject({
      submittalCount: 1,
      progress: 'returned',
    });
  });

  it('is counted for a reader only in the trades they read', async () => {
    expect((await section('resident', '09 30 13')).submittalCount).toBe(1);
    expect(await section('structural', '09 30 13')).toMatchObject({
      submittalCount: 0,
      relatedCount: 0,
      progress: 'not_submitted',
    });
  });

  it('is tied to a section that was added after it was drafted', async () => {
    const id = await create({ specSection: '23 00 00' });
    await addFile(id, 'datasheet');
    await addFile(id, 'compliance_statement');
    const body = { sectionNo: '23 00 00', titleEn: 'Air conditioning' };
    expect((await call('librarian', 'POST', '/spec-sections', { body })).statusCode).toBe(201);
    expect((await section('engineer', '23 00 00')).relatedCount).toBe(0);

    await commanded('engineer', id, 'submit');

    expect((await section('engineer', '23 00 00')).relatedCount).toBe(1);
  });

  it('is refused at sending when its section was retired after it was drafted', async () => {
    const added = await call('librarian', 'POST', '/spec-sections', {
      body: { sectionNo: '10 00 00', titleEn: 'Specialities' },
    });
    const { id: sectionId, rowVersion } = added.json<SpecSection>();
    const id = await specification('10 00 00');
    await addFile(id, 'primary');
    await call('librarian', 'PATCH', `/spec-sections/${sectionId}`, {
      body: { status: 'retired' },
      version: rowVersion,
    });
    const read = await call('engineer', 'GET', `/submittals/${id}`);
    const sent = await call('engineer', 'POST', `/submittals/${id}/submit`, {
      version: read.json<SubmittalDetail>().rowVersion,
    });
    expect(sent.statusCode, sent.body).toBe(422);
    expect(sent.json()).toMatchObject({ code: 'SPEC_SECTION_UNKNOWN' });
  });
});

describe('a section number written another way', () => {
  it('is the same number: not added twice, updated by a file, found by a submittal', async () => {
    const body = { sectionNo: '31 10 00', titleEn: 'Site clearing' };
    const added = await call('librarian', 'POST', '/spec-sections', { body });
    expect(added.statusCode, added.body).toBe(201);

    const twice = await call('librarian', 'POST', '/spec-sections', {
      body: { ...body, sectionNo: '31.10.00' },
    });
    expect(twice.json()).toMatchObject({ code: 'SPEC_SECTION_DUPLICATE' });

    const csv = 'section_no,title_en\n311000,Clearing and grubbing\n';
    const imported = await call('librarian', 'POST', '/spec-sections/import', { body: { csv } });
    expect(imported.json(), imported.body).toMatchObject({ added: 0, updated: 1 });

    const id = await specification('31.1000');
    const section = `filter[specSectionId]=${added.json<SpecSection>().id}`;
    const found = await call('engineer', 'GET', `/submittals?${section}`);
    expect(found.json<{ data: { id: string }[] }>().data.map((row) => row.id)).toEqual([id]);
  });
});

describe('a section number typed with other spaces', () => {
  it('is kept with ordinary ones, so it is found and not added twice', async () => {
    const body = { sectionNo: '33\u202f20\u200700', titleEn: 'Wells' };
    const added = await call('librarian', 'POST', '/spec-sections', { body });
    expect(added.statusCode, added.body).toBe(201);
    expect(added.json<SpecSection>().sectionNo).toBe('33 20 00');

    const twice = await call('librarian', 'POST', '/spec-sections', {
      body: { ...body, sectionNo: '332000' },
    });

    expect(twice.json()).toMatchObject({ code: 'SPEC_SECTION_DUPLICATE' });
  });
});

describe('the index in the database', () => {
  const add = (org: string) =>
    fixture.asParty(org, (tx) =>
      tx.execute(sql`
        insert into spec_sections (tenant_id, project_id, owner_org_id, section_no, title_en, source)
        values (${IDS.tenantA}, ${IDS.projectA1}, ${org}, ${`99 ${org.slice(0, 2)}`}, 'Direct', 'manual')
      `),
    );
  const retitle = (org: string) =>
    fixture.asParty(org, (tx) => tx.execute(sql`update spec_sections set title_en = 'Rewritten'`));

  it('is written by the lead consultant and the client side only', async () => {
    await expect(add(IDS.consultant)).resolves.toBeDefined();
    await expect(add(IDS.client)).resolves.toBeDefined();

    const refusedByRowSecurity = { cause: { code: '42501' } };

    await expect(add(IDS.contractor)).rejects.toMatchObject(refusedByRowSecurity);
    await expect(retitle(IDS.contractor)).rejects.toMatchObject(refusedByRowSecurity);
    await expect(retitle(IDS.consultant)).resolves.toBeDefined();
  });
});
