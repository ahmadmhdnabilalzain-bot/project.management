// The two looks at a sent report, made through the routes alone: whoever it waits for finds the step
// on the report, and nobody else is told of it. Real sessions.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Dsr, dsrSchema } from '@pm/contracts';
import { dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import {
  type Caller,
  LOCATION,
  type Party,
  type SessionWorld,
  startSessionWorld,
} from './support/daily-report-session.js';

const TODAY = dubaiDateOf(new Date());
const LINE = {
  clientId: randomUUID(),
  disciplineCode: 'CIV',
  locationId: LOCATION,
  workTypeText: 'Blockwork',
  description: 'Level two.',
  lang: 'en',
};
const TYPED = {
  minTempC: 20,
  maxTempC: 28,
  maxHumidityPct: null,
  maxWindKmh: null,
  rainMm: null,
  events: [],
  reason: 'Seen on site.',
};

let w: SessionWorld;
let reportId: string;

const as =
  (who: Party): Caller =>
  (...request) =>
    w.call(who, ...request);

const dsr = (response: { statusCode: number; body: string; json: () => unknown }): Dsr => {
  expect(response.statusCode, response.body).toBeLessThan(300);
  return dsrSchema.parse(response.json());
};

const read = async (who: Party) => dsr(await as(who)('GET', `daily-reports/${reportId}`));

/** Which of the people who may read the report are told a step waits for them. */
const asked = async (): Promise<readonly Party[]> => {
  const told: Party[] = [];
  for (const who of ['engineer', 'manager', 'resident'] as const) {
    if ((await read(who)).openStep !== null) told.push(who);
  }
  return told;
};

const approve = async (who: Party) => {
  const step = (await read(who)).openStep;
  const path = `workflow/steps/${step?.stepId ?? ''}/decisions`;
  const answer = await as(who)('POST', path, { outcome: 'approved' }, step?.rowVersion);
  expect(answer.statusCode, answer.body).toBe(200);
};

beforeAll(async () => {
  w = await startSessionWorld();
  const engineer = as('engineer');
  const opened = dsr(await engineer('PUT', `daily-reports/by-key/${TODAY}`, {}));
  reportId = opened.id;
  dsr(await engineer('POST', `dsr-sections/${opened.sections[0]?.id ?? ''}/work-lines`, LINE));
  let report = await read('engineer');
  report = dsr(
    await engineer(
      'PATCH',
      `daily-reports/${reportId}`,
      { siteStatus: 'working', typedManpower: [{ tradeCode: 'mason', headcount: 4 }] },
      report.rowVersion,
    ),
  );
  report = dsr(
    await engineer('PUT', `daily-reports/${reportId}/weather`, { typed: TYPED }, report.rowVersion),
  );
  dsr(await engineer('POST', `daily-reports/${reportId}/submit`, undefined, report.rowVersion));
}, 300_000);

afterAll(async () => {
  await w.stop();
});

describe('who a sent report waits for', () => {
  it('is first the project manager of the company that sent it', async () => {
    expect(await asked()).toEqual(['manager']);
    await approve('manager');
  });

  it('is then the resident engineer, who counter-signs it', async () => {
    expect(await asked()).toEqual(['resident']);
    await approve('resident');

    expect((await read('resident')).status).toBe('countersigned');
    expect(await asked()).toEqual([]);
  });
});
