// One refusal for each rule of the daily report that the route's permission alone does not carry:
// own-company reading, read-only participation, what is still open and what belongs to what. Real
// sessions; the last group suspends a company, so it runs last.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Dsr, dsrSchema } from '@pm/contracts';
import { dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import {
  type Caller,
  LOCATION,
  type SessionWorld,
  startSessionWorld,
} from './support/daily-report-session.js';

const TODAY = dubaiDateOf(new Date());
const line = () => ({
  clientId: randomUUID(),
  disciplineCode: 'CIV',
  locationId: LOCATION,
  workTypeText: 'Blockwork',
  description: 'Level two.',
  lang: 'en',
});

const WEATHER = {
  typed: {
    minTempC: 20,
    maxTempC: 28,
    maxHumidityPct: null,
    maxWindKmh: null,
    rainMm: null,
    events: [],
    reason: 'Seen on site.',
  },
};

let w: SessionWorld;
let engineer: Caller;
let manager: Caller;
let writer: Caller;
/** Of the compiling company; may read its reports and change none. */
let planner: Caller;
/** An own-company role of a company that writes no section in the report. */
let outsider: Caller;
/** Of the section writer's company; may read its reports and change none. */
let onlooker: Caller;
/** Of the compiling company, limited to a building that is not the one of the report. */
let elsewhere: Caller;
let report: Dsr;
let own: string;
let theirs: string;

const dsr = (response: { statusCode: number; body: string; json: () => unknown }): Dsr => {
  expect(response.statusCode, response.body).toBeLessThan(300);
  return dsrSchema.parse(response.json());
};

const refused = async (response: ReturnType<Caller>): Promise<[number, string]> => {
  const answer = await response;
  return [answer.statusCode, answer.json<{ code: string }>().code];
};

const read = async (): Promise<Dsr> => dsr(await engineer('GET', `daily-reports/${report.id}`));

const section = async (id: string) => {
  const found = (await read()).sections.find((one) => one.id === id);
  if (found === undefined) throw new Error('No such section.');
  return found;
};

beforeAll(async () => {
  w = await startSessionWorld();
  engineer = (...args) => w.call('engineer', ...args);
  manager = (...args) => w.call('manager', ...args);
  writer = (...args) => w.call('sectionWriter', ...args);
  planner = await w.join('manager', 'planner');
  outsider = await w.join('otherContractor', 'site_engineer');
  onlooker = await w.join('sectionWriter', 'planner');
  elsewhere = await w.join('manager', 'foreman', ['/B']);
  report = dsr(await engineer('PUT', `daily-reports/by-key/${TODAY}`, {}));
  own = report.sections[0]?.id ?? '';
  const opened = dsr(
    await engineer('POST', `daily-reports/${report.id}/sections`, {
      organisationId: w.members.sectionWriter.organisationId,
    }),
  );
  theirs = opened.sections.find((one) => !one.isCompilerSection)?.id ?? '';
});

afterAll(async () => {
  await w.stop();
});

describe('while the report is a draft', () => {
  it('opens a section only for a company that does work on the project', async () => {
    const open = (organisationId: string) =>
      refused(engineer('POST', `daily-reports/${report.id}/sections`, { organisationId }));

    expect(await open(w.members.resident.organisationId)).toEqual([400, 'VALIDATION_FAILED']);
    expect(await open(w.members.developer.organisationId)).toEqual([400, 'VALIDATION_FAILED']);
    expect(await open(w.members.stranger.organisationId)).toEqual([400, 'VALIDATION_FAILED']);
  });

  it('is changed by nobody who may only read it', async () => {
    const current = await read();

    expect(
      await refused(
        planner(
          'PATCH',
          `daily-reports/${report.id}`,
          { siteStatus: 'working' },
          current.rowVersion,
        ),
      ),
    ).toEqual([403, 'FORBIDDEN']);
  });

  it('keeps a work line to its own section, and evidence to its own files and lines', async () => {
    dsr(await writer('POST', `dsr-sections/${theirs}/work-lines`, line()));
    const other = (await section(theirs)).workLines[0];

    expect(
      await refused(
        engineer('DELETE', `dsr-sections/${own}/work-lines/${other?.id ?? ''}`, undefined, 1),
      ),
    ).toEqual([404, 'NOT_FOUND']);
    expect(
      await refused(
        engineer('POST', `dsr-sections/${own}/evidence`, { attachmentId: randomUUID() }),
      ),
    ).toEqual([400, 'VALIDATION_FAILED']);
  });

  it('has a section written only by who may edit it', async () => {
    expect(await refused(onlooker('POST', `dsr-sections/${theirs}/work-lines`, line()))).toEqual([
      403,
      'FORBIDDEN',
    ]);
  });

  it('is sent only when every section is handed over and its own says something', async () => {
    const day = dubaiDateOf(new Date(Date.now() - 86_400_000));
    const opened = dsr(
      await engineer('PUT', `daily-reports/by-key/${day}`, { lateReason: 'Gate was closed.' }),
    );
    const path = `daily-reports/${opened.id}`;
    const send = async () => {
      const current = dsr(await engineer('GET', path));
      return refused(engineer('POST', `${path}/submit`, undefined, current.rowVersion));
    };
    const stated = dsr(
      await engineer(
        'PATCH',
        path,
        { siteStatus: 'working', typedManpower: [{ tradeCode: 'mason', headcount: 3 }] },
        opened.rowVersion,
      ),
    );
    dsr(await engineer('PUT', `${path}/weather`, WEATHER, stated.rowVersion));

    expect(await send()).toEqual([422, 'DSR_SECTION_EMPTY']);

    const compiler = opened.sections[0]?.id ?? '';
    dsr(await engineer('POST', `dsr-sections/${compiler}/work-lines`, line()));

    dsr(
      await engineer('POST', `${path}/sections`, {
        organisationId: w.members.sectionWriter.organisationId,
      }),
    );
    expect(await send()).toEqual([422, 'DSR_SECTION_OPEN']);
  });

  it('opens a place only for who may write there', async () => {
    await w.fixture.adminPool.query(
      `update site_project_settings set dsr_granularity = 'location'`,
    );
    const day = dubaiDateOf(new Date(Date.now() - 2 * 86_400_000));
    const body = { locationId: LOCATION, lateReason: 'Gate was closed.' };

    const answer = await refused(elsewhere('PUT', `daily-reports/by-key/${day}`, body));
    await w.fixture.adminPool.query(`update site_project_settings set dsr_granularity = 'site'`);

    expect(answer).toEqual([404, 'NOT_FOUND']);
  });

  it('has a section returned only after it was handed over', async () => {
    const version = (await section(theirs)).rowVersion;

    expect(
      await refused(manager('POST', `dsr-sections/${theirs}/return`, undefined, version)),
    ).toEqual([422, 'DSR_NOT_EDITABLE']);
  });

  it('has a section returned only by who may review it', async () => {
    const version = (await section(theirs)).rowVersion;
    dsr(await writer('POST', `dsr-sections/${theirs}/submit`, undefined, version));
    const sent = (await section(theirs)).rowVersion;

    expect(
      await refused(engineer('POST', `dsr-sections/${theirs}/return`, undefined, sent)),
    ).toEqual([403, 'FORBIDDEN']);
  });

  it('takes a work line only with a known place, a kind of work and a unit for a quantity', async () => {
    const add = (change: object) =>
      refused(engineer('POST', `dsr-sections/${own}/work-lines`, { ...line(), ...change }));

    expect(await add({ locationId: randomUUID() })).toEqual([400, 'VALIDATION_FAILED']);
    expect(await add({ wbsNodeId: randomUUID() })).toEqual([400, 'VALIDATION_FAILED']);
    expect(await add({ workTypeText: undefined })).toEqual([400, 'VALIDATION_FAILED']);
    expect(await add({ quantityDone: '4' })).toEqual([400, 'VALIDATION_FAILED']);
  });

  it('holds one report of a company for each place and day, whatever the setting becomes', async () => {
    await w.fixture.adminPool.query(
      `update site_project_settings set dsr_granularity = 'location'`,
    );

    const second = manager('PUT', `daily-reports/by-key/${TODAY}`, { locationId: LOCATION });

    expect(await refused(second)).toEqual([422, 'DSR_DUPLICATE']);
    await w.fixture.adminPool.query(`update site_project_settings set dsr_granularity = 'site'`);
  });

  it('never returns the compiling company its own section', async () => {
    dsr(await engineer('POST', `dsr-sections/${own}/work-lines`, line()));
    const version = (await section(own)).rowVersion;
    dsr(await engineer('POST', `dsr-sections/${own}/submit`, undefined, version));
    const sent = (await section(own)).rowVersion;

    expect(await refused(manager('POST', `dsr-sections/${own}/return`, undefined, sent))).toEqual([
      422,
      'DSR_NOT_EDITABLE',
    ]);
    dsr(await engineer('PUT', `daily-reports/by-key/${TODAY}`, {}));
  });
});

describe('once sent', () => {
  beforeAll(async () => {
    const stated = dsr(
      await engineer(
        'PATCH',
        `daily-reports/${report.id}`,
        { siteStatus: 'working', typedManpower: [{ tradeCode: 'mason', headcount: 3 }] },
        (await read()).rowVersion,
      ),
    );
    const path = `daily-reports/${report.id}/weather`;
    const weathered = dsr(await engineer('PUT', path, WEATHER, stated.rowVersion));
    const send = `daily-reports/${report.id}/submit`;
    report = dsr(await engineer('POST', send, undefined, weathered.rowVersion));
  });

  it('is nothing to an own-company role of a company with no part in it', async () => {
    const list = await outsider('GET', `daily-reports?from=${TODAY}&to=${TODAY}`);

    expect(await refused(outsider('GET', `daily-reports/${report.id}`))).toEqual([
      404,
      'NOT_FOUND',
    ]);
    expect(list.json<{ items: unknown[] }>().items).toEqual([]);
  });

  it('is changed by nobody', async () => {
    const path = `daily-reports/${report.id}`;

    expect(
      await refused(manager('PATCH', path, { siteStatus: 'stopped' }, report.rowVersion)),
    ).toEqual([422, 'DSR_NOT_EDITABLE']);
  });

  it('has no section returned any more', async () => {
    const version = (await section(theirs)).rowVersion;

    expect(
      await refused(manager('POST', `dsr-sections/${theirs}/return`, undefined, version)),
    ).toEqual([422, 'DSR_NOT_EDITABLE']);
  });
});

describe('a company that is suspended on the project', () => {
  const suspend = (organisationId: string) =>
    w.fixture.adminPool.query(
      `update participants set status = 'suspended' where organisation_id = $1`,
      [organisationId],
    );

  it('writes nothing, as a writer of a section or as the compiler', async () => {
    const day = dubaiDateOf(new Date(Date.now() - 86_400_000));
    const fresh = dsr(
      await engineer('PUT', `daily-reports/by-key/${day}`, { lateReason: 'Gate was closed.' }),
    );
    const opened = dsr(
      await engineer('POST', `daily-reports/${fresh.id}/sections`, {
        organisationId: w.members.sectionWriter.organisationId,
      }),
    );
    const their = opened.sections.find((one) => !one.isCompilerSection);
    await suspend(w.members.sectionWriter.organisationId);

    const written = await refused(
      writer('POST', `dsr-sections/${their?.id ?? ''}/work-lines`, line()),
    );
    await suspend(w.members.manager.organisationId);
    const changed = await refused(
      manager('PATCH', `daily-reports/${fresh.id}`, { siteStatus: 'working' }, opened.rowVersion),
    );
    const returned = await refused(
      manager('POST', `dsr-sections/${their?.id ?? ''}/return`, undefined, their?.rowVersion ?? 1),
    );
    const again = await refused(engineer('PUT', `daily-reports/by-key/${day}`, {}));

    expect([written, changed, returned, again].map(([status]) => status)).toEqual([
      403, 403, 403, 403,
    ]);
  });
});
