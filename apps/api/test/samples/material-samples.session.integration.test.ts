/**
 * Material samples (M16-1a) over the real application and real sessions: the contractor prepares
 * and sends, the consultant reviews, the client reads, a second contractor sees nothing. Only the
 * identity provider, the uploaded bytes and the copy job are stand-ins.
 */
import { randomUUID } from 'node:crypto';
import type { MaterialSample, MaterialSampleFieldsInput } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addFile,
  call,
  commanded,
  command,
  create,
  decided,
  read,
  run,
  startStory,
  stopStory,
  userOf,
  type Person,
} from '../document-control/submittal-story.fixture.js';
import { IDS } from '../grants/grants-fixture.js';

const location = randomUUID();

beforeAll(async () => {
  await startStory();
  await run(
    `insert into location_nodes
       (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
     values ($1, $2, $3, 'plot', 'TA', 'Tower A', '/TA', 0, $4, $4)`,
    [location, IDS.tenantA, IDS.projectA1, userOf('engineer')],
  );
});
afterAll(stopStory);

const fields = (changed: Partial<MaterialSampleFieldsInput> = {}): MaterialSampleFieldsInput => ({
  categoryCode: 'tiles',
  systemCode: 'architectural_finishes',
  sampleKind: 'physical_sample',
  responsibleOrganisationId: IDS.contractor,
  materialNameEn: 'Porcelain floor tile',
  manufacturer: 'Gulf Ceramics',
  model: 'GC-600 Matt',
  photosPriceFreeConfirmed: true,
  usageLocationNodeIds: [location],
  ...changed,
});

const creation = (sample: MaterialSampleFieldsInput) => ({
  submittal: {
    kind: 'material_sample',
    titleEn: 'Lobby tile sample',
    disciplineCode: 'ARC',
    specSection: '09 30 00',
  },
  sample,
});

async function started(changed: Partial<MaterialSampleFieldsInput> = {}): Promise<MaterialSample> {
  const response = await call('engineer', 'POST', '/material-samples', {
    body: creation(fields(changed)),
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<MaterialSample>();
}

const get = (who: Person, id: string) => call(who, 'GET', `/material-samples/${id}`);

async function sampleOf(who: Person, id: string): Promise<MaterialSample> {
  const response = await get(who, id);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<MaterialSample>();
}

async function save(who: Person, id: string, sample: MaterialSampleFieldsInput, version?: number) {
  return call(who, 'PUT', `/material-samples/${id}`, {
    body: sample,
    version: version ?? (await read('engineer', id)).rowVersion,
  });
}

const log = (who: Person, id: string, key?: string) =>
  call(who, 'POST', `/submittals/${id}/sample-log`, {
    body: { description: 'Two tiles', receivedOn: '2027-01-01', location: 'Site office' },
    ...(key === undefined ? {} : { key }),
  });

const codeOf = (response: { json: <T>() => T }) => response.json<{ code: string }>().code;

async function complete(id: string): Promise<void> {
  await addFile(id, 'sample_submitted');
  await addFile(id, 'datasheet');
}

describe('a draft sample', () => {
  it('is created with its submittal in one request, once', async () => {
    const key = randomUUID();
    const body = creation(fields());
    const first = await call('engineer', 'POST', '/material-samples', { body, key });
    const again = await call('engineer', 'POST', '/material-samples', { body, key });

    expect(first.statusCode, first.body).toBe(201);
    const created = first.json<MaterialSample>();
    expect(first.headers.location).toMatch(new RegExp(`/material-samples/${created.submittalId}$`));
    expect(first.headers.etag).toBe(`"${String(created.rowVersion)}"`);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.json()).toEqual(created);
    expect(created.sample).toMatchObject({ manufacturer: 'Gulf Ceramics', boqItemRef: null });
    expect(created.sample.usageLocationNodeIds).toEqual([location]);
    expect(await read('engineer', created.submittalId)).toMatchObject({
      kind: 'material_sample',
      state: 'draft',
    });
    expect(await sampleOf('engineer', created.submittalId)).toEqual(created);
  });

  it('is read and written by its company alone', async () => {
    const { submittalId } = await started();
    for (const who of ['resident', 'developer', 'stranger'] as const) {
      expect((await get(who, submittalId)).statusCode, who).toBe(404);
      const version = (await read('engineer', submittalId)).rowVersion;
      const written = await save(who, submittalId, fields(), version);
      expect([403, 404], `${who}: ${written.body}`).toContain(written.statusCode);
      const logged = await log(who, submittalId);
      expect([403, 404], `${who}: ${logged.body}`).toContain(logged.statusCode);
    }
    for (const who of ['resident', 'developer'] as const) {
      const refused = await call(who, 'POST', '/material-samples', { body: creation(fields()) });
      expect(refused.statusCode, `${who}: ${refused.body}`).toBe(403);
    }
  });

  it('is saved as a whole, on the version that was read', async () => {
    const { submittalId, rowVersion } = await started();
    const saved = await save('engineer', submittalId, fields({ model: 'GC-600 Gloss' }));

    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json<MaterialSample>().sample.model).toBe('GC-600 Gloss');
    expect(saved.json<MaterialSample>().rowVersion).toBeGreaterThan(rowVersion);
    const stale = await save('engineer', submittalId, fields(), rowVersion);
    expect(stale.statusCode, stale.body).toBe(409);
    const unnamed = await call('engineer', 'PUT', `/material-samples/${submittalId}`, {
      body: fields(),
    });
    expect(unnamed.statusCode, unnamed.body).toBe(428);
  });

  it('refuses a reference that is not of this project, and an amount in its text', async () => {
    const { submittalId } = await started();
    const other = await create();
    for (const changed of [
      { responsibleOrganisationId: IDS.tenantA },
      { responsibleOrganisationId: IDS.client },
      { usageLocationNodeIds: [randomUUID()] },
      { relatedMasSubmittalId: randomUUID() },
      { relatedMasSubmittalId: submittalId },
    ]) {
      const refused = await save('engineer', submittalId, fields(changed));
      expect(refused.statusCode, refused.body).toBe(422);
      expect(codeOf(refused), JSON.stringify(changed)).toBe('REFERENCE_INVALID');
    }
    const priced = await save('engineer', submittalId, fields({ model: 'AED 45 per tile' }));
    expect(codeOf(priced), priced.body).toBe('MONEY_IN_TEXT');
    const related = await save('engineer', submittalId, fields({ relatedMasSubmittalId: other }));
    expect(related.statusCode, related.body).toBe(200);
  });

  it('is not found on a submittal of another kind', async () => {
    const id = await create();
    expect((await get('engineer', id)).statusCode).toBe(404);
    expect((await save('engineer', id, fields())).statusCode).toBe(404);
    expect((await log('engineer', id)).statusCode).toBe(404);
  });
});

describe('sending a sample', () => {
  it('names everything that is missing', async () => {
    const { submittalId } = await started({
      photosPriceFreeConfirmed: false,
      usageLocationNodeIds: [],
    });

    const early = await command('engineer', submittalId, 'submit');

    expect(early.statusCode, early.body).toBe(400);
    expect(early.json<{ errors: { path: string }[] }>().errors.map((e) => e.path)).toEqual([
      'files.sample_submitted',
      'files.datasheet',
      'photosPriceFreeConfirmed',
      'usageLocationNodeIds',
    ]);
  });

  it('asks a draft made without details for them', async () => {
    const id = await create({ kind: 'material_sample', countryOfOrigin: undefined });
    await addFile(id, 'sample_submitted');

    const early = await command('engineer', id, 'submit');

    expect(early.json<{ errors: { path: string }[] }>().errors.map((e) => e.path)).toEqual([
      'sample',
    ]);
    expect((await get('engineer', id)).statusCode).toBe(404);
    expect((await save('engineer', id, fields())).statusCode).toBe(200);
  });

  it('is for the company that answers for the material, or for its subcontractor', async () => {
    const theirs = await started({ responsibleOrganisationId: IDS.subcontractor });
    await complete(theirs.submittalId);
    expect((await commanded('engineer', theirs.submittalId, 'submit')).state).toBe('in_review');

    const second = await run(
      `select organisation_id from participants
        where project_id = $1 and party_type = 'enabling_contractor'`,
      [IDS.projectA1],
    );
    const [{ organisation_id: otherContractor }] = second.rows as [{ organisation_id: string }];
    const wrong = await started({ responsibleOrganisationId: otherContractor });
    await complete(wrong.submittalId);

    const refused = await command('engineer', wrong.submittalId, 'submit');

    expect(refused.statusCode, refused.body).toBe(422);
    expect(codeOf(refused)).toBe('SAMPLE_SUBMITTER_NOT_RESPONSIBLE');
    expect((await read('engineer', wrong.submittalId)).state).toBe('draft');
  });
});

describe('a sample that was sent', () => {
  it('is read by the other side, no longer changed, and logged until the review ends', async () => {
    const { submittalId } = await started();
    await complete(submittalId);
    const key = randomUUID();
    const first = await log('engineer', submittalId, key);
    expect(first.statusCode, first.body).toBe(201);
    await commanded('engineer', submittalId, 'submit');
    expect((await log('engineer', submittalId)).statusCode).toBe(201);
    expect((await log('engineer', submittalId, key)).headers['idempotent-replayed']).toBe('true');
    await decided('checker', submittalId, { outcome: 'approved' });

    const changed = await save('engineer', submittalId, fields({ model: 'Other' }));
    expect(changed.statusCode, changed.body).toBe(422);
    expect(codeOf(changed)).toBe('RECORD_STATE_INVALID');
    const seen = await sampleOf('resident', submittalId);
    expect(seen.log.map((entry) => entry.location)).toEqual(['Site office', 'Site office']);
    for (const who of ['resident', 'developer'] as const) {
      expect((await log(who, submittalId)).statusCode, who).toBe(403);
    }
    expect((await get('stranger', submittalId)).statusCode).toBe(404);

    await decided('resident', submittalId, { outcome: 'approved' });
    expect((await sampleOf('developer', submittalId)).sample.manufacturer).toBe('Gulf Ceramics');
    const late = await log('engineer', submittalId);
    expect(codeOf(late), late.body).toBe('RECORD_STATE_INVALID');
    await expect(
      run(
        `update sample_revision_details set manufacturer = 'Another'
          where submittal_revision_id = $1`,
        [seen.revisionId],
      ),
    ).rejects.toThrow(/cannot change/);
  });

  it('carries its details to the next revision, which stays private until it is sent', async () => {
    const { submittalId } = await started();
    await complete(submittalId);
    await commanded('engineer', submittalId, 'submit');
    await decided('checker', submittalId, { outcome: 'approved' });
    await decided('resident', submittalId, {
      outcome: 'revise_and_resubmit',
      comment: 'Send the matt finish.',
    });

    await commanded('engineer', submittalId, 'revisions');

    const next = await sampleOf('engineer', submittalId);
    expect(next).toMatchObject({ revisionNo: 2, log: [] });
    expect(next.sample).toMatchObject({
      manufacturer: 'Gulf Ceramics',
      usageLocationNodeIds: [location],
      // New photos are confirmed again.
      photosPriceFreeConfirmed: false,
    });
    const changed = await save('engineer', submittalId, fields({ manufacturer: 'Emirates Tile' }));
    expect(changed.statusCode, changed.body).toBe(200);
    for (const who of ['resident', 'developer'] as const) {
      const theirs = await sampleOf(who, submittalId);
      expect(theirs, who).toMatchObject({ revisionNo: 1 });
      expect(theirs.sample.manufacturer, who).toBe('Gulf Ceramics');
    }
  });
});
