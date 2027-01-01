// A report covers every trade: a person limited to one discipline opens it and writes their own
// company's section, and the lines carry the discipline the limit is about. Real sessions, on a
// project that reports by place.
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
const line = (disciplineCode?: string) => ({
  clientId: randomUUID(),
  locationId: LOCATION,
  workTypeText: 'Blockwork',
  description: 'Level two.',
  lang: 'en',
  ...(disciplineCode === undefined ? {} : { disciplineCode }),
});

let w: SessionWorld;
/** Limited to civil work. */
let engineer: Caller;
/** Limited to nothing. */
let manager: Caller;
let report: Dsr;
let own: string;

const dsr = (response: { statusCode: number; body: string; json: () => unknown }): Dsr => {
  expect(response.statusCode, response.body).toBeLessThan(300);
  return dsrSchema.parse(response.json());
};

const lines = async () =>
  dsr(await manager('GET', `daily-reports/${report.id}`)).sections[0]?.workLines ?? [];

const add = (who: Caller, disciplineCode?: string) =>
  who('POST', `dsr-sections/${own}/work-lines`, line(disciplineCode));

beforeAll(async () => {
  w = await startSessionWorld();
  await w.fixture.adminPool.query(`update site_project_settings set dsr_granularity = 'location'`);
  engineer = (...request) => w.call('engineer', ...request);
  manager = (...request) => w.call('manager', ...request);
}, 300_000);

afterAll(async () => {
  await w.stop();
});

describe('a limit by discipline', () => {
  it('does not stop a person opening the report of a place', async () => {
    report = dsr(await engineer('PUT', `daily-reports/by-key/${TODAY}`, { locationId: LOCATION }));
    own = report.sections[0]?.id ?? '';

    expect(report.locationId).toBe(LOCATION);
  });

  it('takes a line of their own discipline and keeps it', async () => {
    dsr(await add(engineer, 'CIV'));

    expect((await lines()).map((one) => one.disciplineCode)).toEqual(['CIV']);
  });

  it('refuses a line of another discipline, or of none', async () => {
    expect((await add(engineer, 'MEP')).statusCode).toBe(403);
    expect((await add(engineer)).statusCode).toBe(403);
    expect(await lines()).toHaveLength(1);
  });

  it('takes any line from a person without the limit', async () => {
    dsr(await add(manager, 'MEP'));
    dsr(await add(manager));

    expect((await lines()).map((one) => one.disciplineCode).sort()).toEqual(['CIV', 'MEP', null]);
  });

  it('refuses a change to or from another discipline, and a removal of its line', async () => {
    const all = await lines();
    const mine = all.find((one) => one.disciplineCode === 'CIV');
    const other = all.find((one) => one.disciplineCode === 'MEP');
    const change = (target: typeof mine, disciplineCode: string) =>
      engineer(
        'PUT',
        `dsr-sections/${own}/work-lines/${target?.id ?? ''}`,
        { ...line(disciplineCode), clientId: undefined },
        target?.rowVersion,
      );

    expect((await change(mine, 'MEP')).statusCode).toBe(403);
    expect((await change(other, 'CIV')).statusCode).toBe(403);
    const removal = engineer(
      'DELETE',
      `dsr-sections/${own}/work-lines/${other?.id ?? ''}`,
      undefined,
      other?.rowVersion,
    );
    expect((await removal).statusCode).toBe(403);
    dsr(await change(mine, 'CIV'));
    expect(await lines()).toHaveLength(3);
  });
});
