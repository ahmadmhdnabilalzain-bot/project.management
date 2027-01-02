/**
 * Replacing an approval, and what a person limited to one place may change (M16-2a), over real
 * sessions.
 */
import { randomUUID } from 'node:crypto';
import type { MaterialSample } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  call,
  command,
  commanded,
  decided,
  run,
  userOf,
  OTHER_CONTRACTOR,
  stopStory,
} from '../document-control/submittal-story.fixture.js';
import {
  codeOf,
  complete,
  creation,
  fields,
  location,
  save,
  started,
} from './material-samples.fixture.js';
import {
  addPlace,
  answered,
  areas,
  entry,
  read,
  withdraw,
  startRegisterStory,
} from './approved-sample-register.fixture.js';
import { IDS } from '../grants/grants-fixture.js';

beforeAll(startRegisterStory);
afterAll(stopStory);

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

  it('cannot be named by a company that cannot read that review', async () => {
    const oldId = await answered();

    const refused = await call('stranger', 'POST', '/material-samples', {
      body: creation(
        fields({ responsibleOrganisationId: OTHER_CONTRACTOR, replacesSubmittalId: oldId }),
      ),
    });

    expect(codeOf(refused), refused.body).toBe('REFERENCE_INVALID');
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

/** Narrows the resident engineer to Tower A for one test, then gives the whole site back. */
async function limitedToTowerA(work: () => Promise<void>): Promise<void> {
  const limit = (locations: 'all' | string[]) =>
    run(
      `update project_member_roles set abac_conditions = $1
        where project_member_id in (select id from project_members where user_id = $2)`,
      [JSON.stringify({ disciplines: 'all', locations }), userOf('resident')],
    );
  await limit([location]);
  try {
    await work();
  } finally {
    await limit('all');
  }
}

describe('a person limited to one place', () => {
  const towerB = randomUUID();
  beforeAll(() => addPlace(towerB, 'TB', 'Tower B'));

  it('cannot widen an approval beyond that place', async () => {
    const { id, rowVersion } = await entry(await answered());

    await limitedToTowerA(async () => {
      for (const places of [[], [towerB], [location, towerB]]) {
        const refused = await areas('resident', id, rowVersion, places);
        expect(refused.statusCode, `${String(places)}: ${refused.body}`).toBe(403);
      }
      const kept = await areas('resident', id, rowVersion, [location]);
      expect(kept.statusCode, kept.body).toBe(200);
    });
  });

  it('cannot change an approval that reaches further than that place', async () => {
    const { id, rowVersion } = await entry(
      await answered('approved', { usageLocationNodeIds: [location, towerB] }),
    );

    await limitedToTowerA(async () => {
      expect((await read('resident', id)).actions).toEqual([]);
      expect((await withdraw('resident', id, rowVersion)).statusCode).toBe(403);
      expect((await areas('resident', id, rowVersion, [location])).statusCode).toBe(403);
    });
  });
});

describe('what may take the place of an approval', () => {
  it('is a sample of the same discipline and category', async () => {
    const oldId = await answered();
    const { submittalId } = await started();

    const category = fields({ categoryCode: 'stone', replacesSubmittalId: oldId });
    expect(codeOf(await save('engineer', submittalId, category))).toBe('REFERENCE_INVALID');

    const saved = await save('engineer', submittalId, fields({ replacesSubmittalId: oldId }));
    expect(saved.statusCode, saved.body).toBe(200);
    const { ref } = await entry(oldId);
    expect(saved.json<MaterialSample>().names.replaces).toBe(ref);
  });

  it('is judged again when the draft is sent', async () => {
    const oldId = await answered();
    const { submittalId } = await started({ replacesSubmittalId: oldId });
    await complete(submittalId);
    // The draft's discipline changes after the sample details were saved.
    await run(`update submittal_revisions set discipline_code = 'STR' where submittal_id = $1`, [
      submittalId,
    ]);

    const refused = await command('engineer', submittalId, 'submit', {
      version: (await call('engineer', 'GET', `/submittals/${submittalId}`)).json<{
        rowVersion: number;
      }>().rowVersion,
    });

    expect(codeOf(refused), refused.body).toBe('REFERENCE_INVALID');
  });
});

describe('the places a replacement covers', () => {
  const towerC = randomUUID();
  beforeAll(() => addPlace(towerC, 'TC', 'Tower C'));

  const replacing = async (
    oldSample: Parameters<typeof fields>[0],
    newSample: Parameters<typeof fields>[0],
  ) => {
    const oldId = await answered('approved', oldSample);
    const { submittalId } = await started();
    return save('engineer', submittalId, fields({ ...newSample, replacesSubmittalId: oldId }));
  };

  it('take in every place of the approval it replaces', async () => {
    const both = { usageLocationNodeIds: [location, towerC] };
    const one = { usageLocationNodeIds: [location] };
    const wide = { appliesProjectWide: true, usageLocationNodeIds: [] };

    for (const [old, next] of [
      [both, one],
      [wide, both],
    ] as const) {
      const refused = await replacing(old, next);
      expect(codeOf(refused), refused.body).toBe('REFERENCE_INVALID');
    }
    for (const [old, next] of [
      [both, both],
      [both, wide],
      [wide, wide],
    ] as const) {
      const saved = await replacing(old, next);
      expect(saved.statusCode, saved.body).toBe(200);
    }
  });
});

describe('two replacements of one approval, approved one after the other', () => {
  it('leave only the later one current', async () => {
    const oldId = await answered();
    const drafts = [
      await started({ replacesSubmittalId: oldId }),
      await started({ replacesSubmittalId: oldId }),
    ];
    for (const { submittalId } of drafts) {
      await complete(submittalId);
      await commanded('engineer', submittalId, 'submit');
      await decided('checker', submittalId, { outcome: 'approved' });
    }
    const [first, second] = drafts.map((draft) => draft.submittalId) as [string, string];

    await decided('resident', first, { outcome: 'approved' });
    await decided('resident', second, { outcome: 'approved' });

    const latest = await entry(second);
    const middle = await entry(first);
    expect(latest).toMatchObject({ status: 'current', replaces: { id: middle.id } });
    expect(middle).toMatchObject({ status: 'superseded', supersededBy: { id: latest.id } });
    expect(await entry(oldId)).toMatchObject({
      status: 'superseded',
      supersededBy: { id: middle.id },
    });
  });
});

describe('a suspended company', () => {
  it('reads nothing of the register', async () => {
    const found = await entry(await answered());
    const standing = (status: string) =>
      run(`update participants set status = $2 where organisation_id = $1`, [
        IDS.consultant,
        status,
      ]);
    await standing('suspended');
    try {
      for (const path of ['/approved-samples', `/approved-samples/${found.id}`]) {
        const refused = await call('resident', 'GET', path);
        expect(refused.statusCode, refused.body).toBe(403);
      }
    } finally {
      await standing('active');
    }
  });
});
