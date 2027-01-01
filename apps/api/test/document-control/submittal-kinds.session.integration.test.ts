/**
 * The kinds added by M02-6a run the same record, chain and reader rules as a material submittal.
 * Real application, real sessions; only the identity provider, the uploaded bytes and the copy job
 * are stand-ins.
 */
import type { SubmittalDetail } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import { seedWorkPackage } from '../support/work-package.js';
import {
  addFile,
  call,
  command,
  commanded,
  create,
  decide,
  decided,
  join,
  read,
  run,
  startStory,
  stopStory,
  userOf,
} from './submittal-story.fixture.js';

let activity: string;
let trade: string;

beforeAll(async () => {
  await startStory();
  await join('librarian');
  await join('hse');
  const owner = { tenantId: IDS.tenantA, projectId: IDS.projectA1, userId: userOf('engineer') };
  activity = await seedWorkPackage(run, owner, { nodeType: 'activity' });
  trade = await seedWorkPackage(run, owner);
  const added = await call('librarian', 'POST', '/spec-sections', {
    body: { sectionNo: '09 30 00', titleEn: 'Tiling' },
  });
  expect(added.statusCode, added.body).toBe(201);
});
afterAll(stopStory);

/** What each kind is created with, and the files it cannot be sent without. */
const KINDS = [
  ['method_statement', () => ({ activityNodeId: activity }), ['primary', 'hazard_summary']],
  ['rams', () => ({ activityNodeId: activity }), ['primary', 'hazard_summary']],
  ['drawing', () => ({ drawingRef: 'A-101' }), ['primary']],
  ['specification', () => ({}), ['primary']],
  ['material_sample', () => ({ sampleDescription: 'Honed, warm grey' }), ['sample_submitted']],
] as const;

/** Every review open on the consultant's side: one, and for MS and RAMS the HSE review too. */
async function answeredByConsultant(id: string, body: object): Promise<void> {
  for (const who of ['resident', 'hse'] as const) {
    const step = (await read(who, id)).reviewSteps.find((each) => each.choices.length > 0);
    if (step !== undefined) expect((await decide(who, id, body, step)).statusCode, who).toBe(200);
  }
}

/** The least a sample needs: a mock-up used anywhere asks for no data sheet and no place. */
async function describeSample(id: string): Promise<void> {
  const saved = await call('engineer', 'PUT', `/material-samples/${id}`, {
    body: {
      categoryCode: 'tiles',
      systemCode: 'architectural_finishes',
      sampleKind: 'mock_up',
      responsibleOrganisationId: IDS.contractor,
      materialNameEn: 'Lobby floor tile',
      manufacturer: 'Gulf Ceramics',
      model: 'GC-600',
      photosPriceFreeConfirmed: true,
      appliesProjectWide: true,
    },
    version: (await read('engineer', id)).rowVersion,
  });
  expect(saved.statusCode, saved.body).toBe(200);
}

describe.each(KINDS)('a %s submittal', (kind, fields, roles) => {
  it('is sent when complete, reviewed, and read by the other side only after it is sent', async () => {
    const id = await create({ kind, countryOfOrigin: undefined, ...fields() });

    const early = await command('engineer', id, 'submit');
    expect(early.statusCode, early.body).toBe(400);
    // A material sample is also asked for its details (M16-1a).
    const details = kind === 'material_sample' ? ['sample'] : [];
    expect(early.json<{ errors: { path: string }[] }>().errors.map((e) => e.path)).toEqual([
      ...roles.map((role) => `files.${role}`),
      ...details,
    ]);
    if (kind === 'material_sample') await describeSample(id);

    for (const role of roles) await addFile(id, role);
    for (const who of ['resident', 'developer', 'stranger'] as const) {
      expect((await call(who, 'GET', `/submittals/${id}`)).statusCode, who).toBe(404);
    }
    const sent = await commanded('engineer', id, 'submit');
    expect(sent).toMatchObject({ kind, state: 'in_review' });
    expect(sent.ref).not.toBeNull();

    await decided('checker', id, { outcome: 'approved' });
    await answeredByConsultant(id, { outcome: 'approved' });
    expect((await read('engineer', id)).state).toBe('approved');
    expect((await read('developer', id)).state).toBe('approved');
    expect((await call('stranger', 'GET', `/submittals/${id}`)).statusCode).toBe(404);
  });
});

describe('the activity a method statement is written for', () => {
  it('is offered in its own list, apart from the work packages', async () => {
    const offered = async (query: string) => {
      const listed = await call('engineer', 'GET', `/submittal-work-packages${query}`);
      expect(listed.statusCode, listed.body).toBe(200);
      return listed.json<{ data: { id: string }[] }>().data.map((row) => row.id);
    };
    expect(await offered('')).toEqual([trade]);
    expect(await offered('?nodeType=activity')).toEqual([activity]);
  });

  it('is an activity of the project, not a work package or an unknown id', async () => {
    for (const activityNodeId of [trade, IDS.projectA1]) {
      const refused = await call('engineer', 'POST', '/submittals', {
        body: { kind: 'method_statement', titleEn: 'Excavation', activityNodeId },
      });
      expect(refused.statusCode, refused.body).toBe(422);
    }
  });

  it('goes with the next revision, and with the section', async () => {
    const id = await create({
      kind: 'method_statement',
      activityNodeId: activity,
      countryOfOrigin: undefined,
    });
    await addFile(id, 'primary');
    await addFile(id, 'hazard_summary');
    await commanded('engineer', id, 'submit');
    await decided('checker', id, { outcome: 'approved' });
    await answeredByConsultant(id, { outcome: 'revise_and_resubmit', comment: 'Add the shoring.' });
    const draft: SubmittalDetail = await commanded('engineer', id, 'revisions');
    expect(draft).toMatchObject({ revisionNo: 2, activityNodeId: activity });
    const kept = await run(
      `select spec_section_id from submittal_revisions where submittal_id = $1
        order by revision_no`,
      [id],
    );
    const [first, second] = kept.rows as { spec_section_id: string | null }[];
    expect(first?.spec_section_id).not.toBeNull();
    expect(second?.spec_section_id).toBe(first?.spec_section_id);
  });
});

describe('a shop drawing', () => {
  it('is not sent before the canonical copy of its sheet is made', async () => {
    const id = await create({
      kind: 'shop_drawing',
      drawingRef: 'S-201',
      wbsNodeId: trade,
      countryOfOrigin: undefined,
    });
    await addFile(id, 'primary', false);

    const refused = await command('engineer', id, 'submit');

    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json<{ code: string }>().code).toMatch(/^SUBMITTAL_COPY_/);
    expect((await read('engineer', id)).state).toBe('draft');
  });
});

describe('a method statement whose activity was archived after it was written', () => {
  it('is not sent, and says so', async () => {
    const owner = { tenantId: IDS.tenantA, projectId: IDS.projectA1, userId: userOf('engineer') };
    const gone = await seedWorkPackage(run, owner, { nodeType: 'activity' });
    const id = await create({
      kind: 'method_statement',
      activityNodeId: gone,
      countryOfOrigin: undefined,
    });
    await addFile(id, 'primary');
    await addFile(id, 'hazard_summary');
    await run('update wbs_nodes set deleted_at = now() where id = $1', [gone]);

    const refused = await command('engineer', id, 'submit');

    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json<{ code: string }>().code).toBe('REFERENCE_INVALID');
    expect((await read('engineer', id)).state).toBe('draft');
  });
});

describe('a shop drawing whose copy for review is not made yet', () => {
  it('is not sent: the reviewer reads, stamps and signs that copy', async () => {
    const owner = { tenantId: IDS.tenantA, projectId: IDS.projectA1, userId: userOf('engineer') };
    const id = await create({
      kind: 'shop_drawing',
      wbsNodeId: await seedWorkPackage(run, owner),
      drawingRef: 'A-101',
      countryOfOrigin: undefined,
    });
    const drawing = await addFile(id, 'primary', false);

    const refused = await command('engineer', id, 'submit');

    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json()).toMatchObject({
      code: 'SUBMITTAL_COPY_NOT_READY',
      errors: [{ path: `files.${drawing}` }],
    });
    expect((await read('engineer', id)).state).toBe('draft');
  });
});
