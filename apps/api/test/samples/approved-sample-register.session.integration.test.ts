/**
 * The register of approved samples (M16-2a) over the real application and real sessions: a sample
 * enters it when the consultant approves, the whole project reads it, the parties to it change it.
 */
import type { ApprovedSample, ApprovedSampleDetail, ApprovedSamplePage } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  call,
  commanded,
  COMMENT,
  decided,
  run,
  startStory,
  stopStory,
  userOf,
  type Person,
} from '../document-control/submittal-story.fixture.js';
import { IDS } from '../grants/grants-fixture.js';
import { codeOf, complete, fields, location, save, started } from './material-samples.fixture.js';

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

const REASON = 'The maker no longer produces this range.';

/** A sample sent by the contractor and answered by the consultant. */
async function answered(
  outcome: 'approved' | 'approved_with_comments' | 'revise_and_resubmit' = 'approved',
  changed: Parameters<typeof started>[0] = {},
): Promise<string> {
  const { submittalId } = await started(changed);
  await complete(submittalId);
  await commanded('engineer', submittalId, 'submit');
  await decided('checker', submittalId, { outcome: 'approved' });
  await decided('resident', submittalId, {
    outcome,
    ...(outcome === 'approved' ? {} : { comment: COMMENT }),
  });
  return submittalId;
}

async function page(who: Person, query = ''): Promise<ApprovedSamplePage> {
  const response = await call(who, 'GET', `/approved-samples${query}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<ApprovedSamplePage>();
}

const entryOf = async (submittalId: string): Promise<ApprovedSample | undefined> =>
  (await page('engineer')).data.find((entry) => entry.submittalId === submittalId);

async function entry(submittalId: string): Promise<ApprovedSample> {
  const found = await entryOf(submittalId);
  if (!found) throw new Error(`No register entry for ${submittalId}`);
  return found;
}

const read = async (who: Person, id: string): Promise<ApprovedSampleDetail> => {
  const response = await call(who, 'GET', `/approved-samples/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  expect(response.headers.etag).toBe(
    `"${String(response.json<ApprovedSampleDetail>().rowVersion)}"`,
  );
  return response.json<ApprovedSampleDetail>();
};

const withdraw = (who: Person, id: string, version?: number, reason = REASON) =>
  call(who, 'POST', `/approved-samples/${id}/withdrawal`, {
    body: { reason },
    ...(version === undefined ? {} : { version }),
  });

const areas = (who: Person, id: string, version: number, locationNodeIds: string[]) =>
  call(who, 'PUT', `/approved-samples/${id}/areas`, {
    body: { appliesProjectWide: locationNodeIds.length === 0, locationNodeIds },
    version,
  });

describe('an approval enters the register', () => {
  it('with the facts of the sample, who approved it and the letter', async () => {
    const submittalId = await answered('approved', {
      responsibleOrganisationId: IDS.subcontractor,
    });
    const listed = await entry(submittalId);

    expect(listed).toMatchObject({
      status: 'current',
      categoryCode: 'tiles',
      disciplineCode: 'ARC',
      responsibleOrganisation: { nameEn: 'Subcontractor' },
      appliesProjectWide: false,
      locations: [{ id: location, code: 'TA', nameEn: 'Tower A', nameAr: null }],
      replaces: null,
      supersededBy: null,
      withdrawnReason: null,
      current: {
        versionNo: 1,
        revisionNo: 1,
        outcome: 'approved',
        manufacturer: 'Gulf Ceramics',
        model: 'GC-600 Matt',
        specSection: '09 30 00',
        approvedBy: { nameEn: 'Consultant' },
      },
    });
    expect(listed.ref).not.toBe('');
    expect(listed.current.outcomeLetter).not.toBe('');
  });

  it('when the consultant approves with comments, under its own letter', async () => {
    const approved = await entry(await answered('approved'));
    const commented = await entry(await answered('approved_with_comments'));

    expect(commented.current.outcome).toBe('approved_with_comments');
    expect(commented.current.outcomeLetter).not.toBe(approved.current.outcomeLetter);
  });

  it('never when the consultant sends it back', async () => {
    const submittalId = await answered('revise_and_resubmit');

    expect(await entryOf(submittalId)).toBeUndefined();
  });

  it('is refused by the database without an approved revision', async () => {
    const { submittalId } = await started();

    await expect(
      run(
        `insert into approved_samples (tenant_id, project_id, submittal_id, ref, category_code,
           system_code, responsible_org_id, submitted_by_org_id, applies_project_wide,
           current_version_id)
         values ($1, $2, $3, 'X-1', 'tiles', 'other', $4, $4, true, gen_random_uuid())`,
        [IDS.tenantA, IDS.projectA1, submittalId, IDS.contractor],
      ),
    ).rejects.toThrow('a register entry needs an approved sample');
  });
});

describe('the register', () => {
  it('is read by the whole project, with the actions each caller has', async () => {
    const { id } = await entry(await answered());

    expect((await read('resident', id)).actions).toEqual(['edit', 'withdraw']);
    expect((await read('engineer', id)).actions).toEqual(['edit']);
    expect((await read('developer', id)).actions).toEqual([]);
    // Another contractor reads what was approved, though not the review behind it.
    expect((await read('stranger', id)).actions).toEqual([]);
    expect((await read('developer', id)).versions).toHaveLength(1);
    expect((await page('stranger')).data.map((found) => found.id)).toContain(id);
  });

  it('is filtered by standing and read page by page in reference order', async () => {
    await answered();
    const all = (await page('engineer')).data;
    const refs = all.map((found) => found.ref);

    expect(refs).toEqual([...refs].sort());
    const after = (await page('engineer', `?after=${encodeURIComponent(refs[0] ?? '')}`)).data;
    expect(after.map((found) => found.ref)).toEqual(refs.slice(1));
    expect((await page('engineer', '?status=withdrawn')).data).toEqual(
      all.filter((found) => found.status === 'withdrawn'),
    );
  });
});

describe('a withdrawal', () => {
  it('is the consultant’s, with a reason, on the version read', async () => {
    const { id, rowVersion } = await entry(await answered());

    for (const who of ['engineer', 'developer', 'stranger'] as const) {
      const refused = await withdraw(who, id, rowVersion);
      expect(refused.statusCode, `${who}: ${refused.body}`).toBe(403);
    }
    expect((await withdraw('resident', id)).statusCode).toBe(428);
    expect((await withdraw('resident', id, rowVersion + 1)).statusCode).toBe(409);
    expect((await withdraw('resident', id, rowVersion, 'Too short')).statusCode).toBe(400);
    const priced = await withdraw('resident', id, rowVersion, 'It costs AED 45 per tile now.');
    expect(codeOf(priced), priced.body).toBe('MONEY_IN_TEXT');

    const done = await withdraw('resident', id, rowVersion);
    expect(done.statusCode, done.body).toBe(200);
    const withdrawn = done.json<ApprovedSampleDetail>();
    expect(withdrawn).toMatchObject({ status: 'withdrawn', withdrawnReason: REASON, actions: [] });
    expect(withdrawn.rowVersion).toBeGreaterThan(rowVersion);
    expect(withdrawn.withdrawnAt).not.toBeNull();
    const again = await withdraw('resident', id, withdrawn.rowVersion);
    expect(codeOf(again), again.body).toBe('APPROVED_SAMPLE_NOT_CURRENT');
  });

  it('is not found for an entry that does not exist', async () => {
    const response = await withdraw('resident', crypto.randomUUID(), 1);

    expect(response.statusCode, response.body).toBe(404);
  });
});

describe('the places an approval applies to', () => {
  it('are changed by a party to it, and stay as set', async () => {
    const { id, rowVersion } = await entry(await answered());

    for (const who of ['developer', 'stranger'] as const) {
      const refused = await areas(who, id, rowVersion, []);
      expect(refused.statusCode, `${who}: ${refused.body}`).toBe(403);
    }
    const unknown = await areas('engineer', id, rowVersion, [crypto.randomUUID()]);
    expect(codeOf(unknown), unknown.body).toBe('REFERENCE_INVALID');
    const wide = await areas('engineer', id, rowVersion, []);
    expect(wide.statusCode, wide.body).toBe(200);
    expect(wide.json()).toMatchObject({ appliesProjectWide: true, locations: [] });
    expect((await areas('engineer', id, rowVersion, [location])).statusCode).toBe(409);
    const narrowed = await areas('resident', id, wide.json<ApprovedSample>().rowVersion, [
      location,
    ]);
    expect(narrowed.json()).toMatchObject({
      appliesProjectWide: false,
      locations: [{ id: location }],
    });
  });
});

describe('a sample that takes the place of another', () => {
  it('supersedes it when it is approved, not before', async () => {
    const oldId = await answered();
    const old = await entry(oldId);
    const { submittalId } = await started({ replacesSubmittalId: oldId });
    await complete(submittalId);
    await commanded('engineer', submittalId, 'submit');
    await decided('checker', submittalId, { outcome: 'approved' });
    expect((await entry(oldId)).status).toBe('current');

    await decided('resident', submittalId, { outcome: 'approved' });

    const replacement = await entry(submittalId);
    expect(replacement.replaces).toEqual({ id: old.id, ref: old.ref });
    expect(await entry(oldId)).toMatchObject({
      status: 'superseded',
      supersededBy: { id: replacement.id, ref: replacement.ref },
    });
  });

  it('names only an entry that is current', async () => {
    const withdrawnId = await answered();
    const withdrawn = await entry(withdrawnId);
    await withdraw('resident', withdrawn.id, withdrawn.rowVersion);
    const { submittalId } = await started();
    const never = await started();

    const gone = await save('engineer', submittalId, fields({ replacesSubmittalId: withdrawnId }));
    expect(codeOf(gone), gone.body).toBe('APPROVED_SAMPLE_NOT_CURRENT');
    for (const replacesSubmittalId of [never.submittalId, crypto.randomUUID()]) {
      const refused = await save('engineer', submittalId, fields({ replacesSubmittalId }));
      expect(codeOf(refused), refused.body).toBe('REFERENCE_INVALID');
    }
  });
});
