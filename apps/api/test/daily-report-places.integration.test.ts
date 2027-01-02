// A project that reports by place: who counter-signs and adds photos, and which places one report
// already covers. Real sessions.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Dsr, dsrSchema } from '@pm/contracts';
import { dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import {
  type Caller,
  LOCATION,
  PROJECT,
  type SessionWorld,
  startSessionWorld,
  TENANT,
} from './support/daily-report-session.js';

const TODAY = dubaiDateOf(new Date());
const L1 = randomUUID();
const L10 = randomUUID();
const OTHER_L1 = randomUUID();
const OTHER = randomUUID();

let w: SessionWorld;

const dsr = (response: { statusCode: number; body: string; json: () => unknown }): Dsr => {
  expect(response.statusCode, response.body).toBeLessThan(300);
  return dsrSchema.parse(response.json());
};

const manager: Caller = (...request) => w.call('manager', ...request);
const open = (locationId: string) =>
  manager('PUT', `daily-reports/by-key/${TODAY}`, { locationId });

beforeAll(async () => {
  w = await startSessionWorld({ bucket: 'pm-report-places' });
  const add = (id: string, parent: string | null, code: string, path: string) =>
    w.fixture.adminPool.query(
      `insert into location_nodes
         (id, tenant_id, project_id, parent_id, node_type, code, name_en, path, depth, sort_order,
          created_by, updated_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0, $10, $10)`,
      [
        id,
        TENANT,
        PROJECT,
        parent,
        parent === null ? 'zone' : 'floor',
        code,
        `Level ${code}`,
        path,
        parent === null ? 0 : 1,
        w.members.manager.userId,
      ],
    );
  await add(L1, LOCATION, 'L1', '/A/L1');
  await add(L10, LOCATION, 'L10', '/A/L10');
  await add(OTHER, null, 'B', '/B');
  await add(OTHER_L1, OTHER, 'L1', '/B/L1');
  await w.fixture.adminPool.query(
    `update site_project_settings set dsr_granularity = 'location' where project_id = $1`,
    [PROJECT],
  );
}, 300_000);

afterAll(async () => {
  await w.stop();
});

describe('the places a report covers', () => {
  it('takes a level apart from one whose code only starts the same', async () => {
    const first = dsr(await open(L1));
    const second = dsr(await open(L10));

    expect(second.id).not.toBe(first.id);
  });

  it('gives levels of the same code in two zones their own references', async () => {
    const first = dsr(await open(L1));
    const other = dsr(await open(OTHER_L1));

    expect(other.ref).not.toBe(first.ref);
    expect(other.ref.endsWith('-B-L1'), other.ref).toBe(true);
  });

  it('still refuses a zone over a level already reported', async () => {
    const answer = await open(LOCATION);

    expect(answer.statusCode, answer.body).toBe(422);
  });
});

describe('a report of one place, and an engineer limited to one discipline', () => {
  it('takes a photo from them', async () => {
    const report = dsr(await open(L1));
    const section = report.sections[0]?.id ?? '';

    const slot = await w.call('engineer', 'POST', 'attachments', {
      recordType: 'dsr_section',
      recordId: section,
      filename: 'slab.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 1000,
    });

    expect(slot.statusCode, slot.body).toBe(201);
  });

  it('takes a photo from a foreman who did not open it', async () => {
    const foreman = await w.join('manager', 'foreman');
    const report = dsr(await open(L1));

    const slot = await foreman('POST', 'attachments', {
      recordType: 'dsr_section',
      recordId: report.sections[0]?.id ?? '',
      filename: 'wall.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 1000,
    });

    expect(slot.statusCode, slot.body).toBe(201);
  });
});

describe('the counter-signature of a report of one place', () => {
  it('is decided by a resident engineer limited to one discipline', async () => {
    await w.fixture.adminPool.query(
      `update project_member_roles set abac_conditions = '{"disciplines":["CIV"],"locations":"all"}'
        where project_member_id in (select id from project_members where user_id = $1)`,
      [w.members.resident.userId],
    );
    let report = dsr(await open(L10));
    const path = () => `daily-reports/${report.id}`;
    report = dsr(
      await manager(
        'PATCH',
        path(),
        { siteStatus: 'working', typedManpower: [{ tradeCode: 'mason', headcount: 4 }] },
        report.rowVersion,
      ),
    );
    dsr(
      await manager('POST', `dsr-sections/${report.sections[0]?.id ?? ''}/work-lines`, {
        clientId: randomUUID(),
        disciplineCode: 'CIV',
        locationId: L10,
        workTypeText: 'Blockwork',
        description: 'Level ten.',
        lang: 'en',
      }),
    );
    report = dsr(
      await manager(
        'PUT',
        `${path()}/weather`,
        {
          typed: {
            minTempC: 20,
            maxTempC: 28,
            maxHumidityPct: null,
            maxWindKmh: null,
            rainMm: null,
            events: [],
            reason: 'Seen on site.',
          },
        },
        report.rowVersion,
      ),
    );
    dsr(await w.call('engineer', 'POST', `${path()}/submit`, undefined, report.rowVersion));
    const resident: Caller = (...request) => w.call('resident', ...request);
    for (const decider of [manager, resident]) {
      const step = dsr(await decider('GET', path())).openStep;
      const answer = await decider(
        'POST',
        `workflow/steps/${step?.stepId ?? ''}/decisions`,
        { outcome: 'approved' },
        step?.rowVersion,
      );
      expect(answer.statusCode, answer.body).toBe(200);
    }

    expect(dsr(await manager('GET', path())).status).toBe('countersigned');
  });
});

describe('a hindrance whose place was removed from the project', () => {
  it('is rewritten by nobody, and not judged by the wider place of its report', async () => {
    const report = dsr(await open(L1));
    const path = `dsr-sections/${report.sections[0]?.id ?? ''}/hindrances`;
    const gone = dsr(
      await manager('POST', path, {
        category: 'access',
        description: 'Stair closed.',
        startAt: new Date().toISOString(),
        causeClass: 'unknown',
        locationId: OTHER_L1,
      }),
    ).sections[0]?.hindrances.find((one) => one.locationId === OTHER_L1);
    await w.fixture.adminPool.query(`update location_nodes set deleted_at = now() where id = $1`, [
      OTHER_L1,
    ]);

    const removed = await manager('DELETE', `${path}/${gone?.id ?? ''}`, undefined, 1);

    expect(removed.statusCode, removed.body).toBe(403);
  });
});

describe('a hindrance of a report of one place, and an engineer limited to its zone', () => {
  const heldUp = (locationId: string | null) => ({
    category: 'access',
    description: 'Gate closed.',
    startAt: new Date().toISOString(),
    causeClass: 'unknown',
    locationId,
  });

  it('records one there, and neither records nor removes one in another zone', async () => {
    const limited = await w.join('manager', 'site_engineer', [LOCATION]);
    const report = dsr(await open(L1));
    const path = `dsr-sections/${report.sections[0]?.id ?? ''}/hindrances`;
    const elsewhere = dsr(await manager('POST', path, heldUp(OTHER)));
    const there = elsewhere.sections[0]?.hindrances.find((one) => one.locationId === OTHER);
    const theirs = dsr(await limited('POST', path, heldUp(L1))).sections[0]?.hindrances.find(
      (one) => one.locationId === L1,
    );

    const status = async (...request: Parameters<Caller>) => (await limited(...request)).statusCode;

    expect({
      ofThePlace: await status('POST', path, heldUp(null)),
      inThePlace: await status('POST', path, heldUp(L1)),
      outside: await status('POST', path, heldUp(OTHER)),
      removed: await status('DELETE', `${path}/${there?.id ?? ''}`, undefined, 1),
      movedIn: await status('PUT', `${path}/${there?.id ?? ''}`, heldUp(L1), 1),
      movedOut: await status('PUT', `${path}/${theirs?.id ?? ''}`, heldUp(OTHER), 1),
    }).toEqual({
      ofThePlace: 201,
      inThePlace: 201,
      outside: 403,
      removed: 403,
      movedIn: 403,
      movedOut: 403,
    });
  });
});

describe('a note of a report of one place, and an engineer limited to its zone', () => {
  const noted = (locationId: string | null) => ({ kind: 'general', text: 'Seen.', locationId });

  it('writes one there, and neither writes nor removes one in another zone', async () => {
    const limited = await w.join('manager', 'site_engineer', [LOCATION]);
    const report = dsr(await open(L1));
    const path = `dsr-sections/${report.sections[0]?.id ?? ''}/notes`;
    const there = dsr(await manager('POST', path, noted(OTHER))).sections[0]?.notes[0];
    const theirs = dsr(await limited('POST', path, { ...noted(L1), kind: 'safety' }));
    const own = theirs.sections[0]?.notes.find((one) => one.kind === 'safety');

    const status = async (...request: Parameters<Caller>) => (await limited(...request)).statusCode;

    expect({
      inThePlace: await status('POST', path, noted(L1)),
      outside: await status('POST', path, noted(OTHER)),
      removed: await status('DELETE', `${path}/${there?.id ?? ''}`, undefined, 1),
      movedOut: await status('PUT', `${path}/${own?.id ?? ''}`, noted(OTHER), 1),
    }).toEqual({ inThePlace: 201, outside: 403, removed: 403, movedOut: 403 });
  });
});
