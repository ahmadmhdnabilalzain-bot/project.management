/** The baseline file of the programme through a real session, as M04 reads it (design §6). */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BaselineImportRepository } from '../src/modules/progress/baseline/import.repository.js';
import { readProgramme } from '../src/modules/progress/baseline/programme.js';
import {
  activity,
  BASE,
  fixture,
  NODE,
  people,
  PROJECT,
  read,
  run,
  send,
  signedIn,
  startProgrammeApp,
  stopProgrammeApp,
  TENANT,
} from './support/programme-app.js';

const FILE = `${BASE}/baseline.csv`;
const PACKAGE = randomUUID();
const PILES = randomUUID();

beforeAll(startProgrammeApp);
beforeAll(async () => {
  for (const [id, parent, type, code, depth] of [
    [PACKAGE, NODE, 'package', 'SUB', 1],
    [PILES, PACKAGE, 'activity', 'PIL', 2],
  ]) {
    await run(
      `insert into wbs_nodes
         (id, tenant_id, project_id, parent_id, node_type, code, name_en, path, depth,
          created_by, updated_by)
       values ($1, $2, $3, $4, $5, $6, $6, '/ROOT/' || $6, $7, $8, $8)`,
      [id, TENANT, PROJECT, parent, type, code, depth, people.main.userId],
    );
  }
  // The file names a company by its legal name, which every seat of the fixture shares.
  await run(`update organisations set legal_name_en = 'Main Build LLC' where id = $1`, [
    people.main.organisationId,
  ]);
  const main = await signedIn('main');
  expect((await send(main, BASE, { projectStart: '2027-01-04' })).statusCode).toBe(201);
  const programme = await read(main);
  const calendarId = programme.calendars[0]?.id ?? '';
  const first = randomUUID();
  const second = randomUUID();
  const changed = await send(
    main,
    `${BASE}/changes`,
    {
      upsertActivities: [
        activity(first, 'A10', calendarId, { wbsNodeId: PILES, durationDays: 5 }),
        activity(second, 'A20', calendarId, { wbsNodeId: PILES, durationDays: 5 }),
      ],
      upsertLinks: [{ predecessorId: first, successorId: second, type: 'FS', lagDays: 0 }],
    },
    { ifMatch: programme.rowVersion },
  );
  expect(changed.statusCode, changed.body).toBe(200);
});
afterAll(stopProgrammeApp);

describe('the baseline file of the programme', () => {
  it('is_a_file_the_M04_import_takes_without_a_fault', async () => {
    const main = await signedIn('main');

    const response = await main.request('GET', FILE);

    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(response.headers['content-disposition']).toBe(
      'attachment; filename="baseline-programme.csv"',
    );
    // On the wire, not only in the string: Excel reads the bytes.
    expect([...response.rawPayload.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const plan = await fixture
      .createAppDatabase(1)
      .withScope({ tenantId: TENANT, projectId: PROJECT }, async (tx) => {
        const imports = new BaselineImportRepository();
        return readProgramme(new TextEncoder().encode(response.body), {
          nodes: await imports.nodes(tx, PROJECT),
          organisations: await imports.organisations(tx, PROJECT),
        });
      });
    expect(plan.errors, response.body).toEqual([]);
    expect(plan.nodes.map((node) => [node.code, node.existingId])).toEqual([
      ['SUB', PACKAGE],
      ['PIL', PILES],
    ]);
    expect(plan.nodes[1]?.leaf).toMatchObject({
      plannedStart: '2027-01-04',
      plannedFinish: '2027-01-15',
      totalFloatDays: 0,
      responsibleOrgId: people.main.organisationId,
    });
  });

  it.each([
    ['consultant', 403],
    ['developer', 403],
    ['secondMain', 404],
    ['otherContractor', 404],
    ['outsider', 404],
  ] as const)('is_not_given_to_the_%s', async (party, status) => {
    const response = await (await signedIn(party)).request('GET', FILE);

    expect(response.statusCode, response.body).toBe(status);
    expect(response.body).not.toContain('wbs_code');
  });

  it('is_refused_with_the_node_to_look_at', async () => {
    const main = await signedIn('main');
    await run(`update programme_activity set wbs_node_id = $1 where code = 'A10'`, [PACKAGE]);

    const response = await main.request('GET', FILE);

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json<{ code: string; params: object }>()).toMatchObject({
      code: 'PROGRAMME_BASELINE_NOT_LEAF',
      params: { nodes: 'SUB' },
    });
  });
});
