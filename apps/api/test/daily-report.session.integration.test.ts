import { randomUUID } from 'node:crypto';
import { dsrSchema, type Dsr } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lockReport } from '../src/modules/site/reports/report-lock.js';
import { ReportRepository } from '../src/modules/site/reports/report.repository.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import {
  LOCATION,
  PROJECT,
  type Method,
  type Party,
  type SessionWorld,
  startSessionWorld,
  TENANT,
} from './support/daily-report-session.js';

// Every route of the daily report, asked through a real session by every party (design 03).

let w: SessionWorld;
let report: Dsr;

const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(Date.now());

const OUTSIDE = [
  'sectionWriter',
  'otherContractor',
  'resident',
  'developer',
  'designLead',
  'stranger',
] as const satisfies readonly Party[];
type Expected = Record<(typeof OUTSIDE)[number], number>;

interface Ids {
  readonly report: string;
  readonly own: string;
  readonly theirs: string;
  readonly line: string;
  readonly machine: string;
  readonly hindrance: string;
  readonly note: string;
  readonly visitor: string;
}

const LINE = {
  disciplineCode: 'CIV',
  locationId: LOCATION,
  workTypeText: 'Blockwork',
  description: 'Partitions',
};

const MACHINE = { plantCategory: 'excavator', quantity: 1, status: 'working', hoursWorking: 8 };

const HINDRANCE = {
  category: 'access',
  description: 'Hoist closed.',
  startAt: new Date().toISOString(),
  causeClass: 'main_contractor',
};

const NOTE = { kind: 'general', text: 'Gate open at six.' };
const VISITOR = {
  visitorOrganisation: 'Lift maker',
  partyClass: 'supplier',
  headcount: 1,
  purpose: 'Measure the shaft.',
  timeIn: '2027-01-02T05:00:00.000Z',
};

/** Every route but `ensure`, on the compiler's report and section. */
const ROUTES: Readonly<Record<string, (ids: Ids) => readonly [Method, string, object?]>> = {
  get: ({ report: id }) => ['GET', `daily-reports/${id}`],
  update: ({ report: id }) => ['PATCH', `daily-reports/${id}`, { summaryText: 'Changed' }],
  putWeather: ({ report: id }) => ['PUT', `daily-reports/${id}/weather`, {}],
  openSection: ({ report: id }) => [
    'POST',
    `daily-reports/${id}/sections`,
    { organisationId: w.members.manager.organisationId },
  ],
  markNotReporting: ({ report: id }) => [
    'POST',
    `daily-reports/${id}/sections/not-reporting`,
    { organisationId: w.members.sectionWriter.organisationId, reason: 'Did not hand in.' },
  ],
  submit: ({ report: id }) => ['POST', `daily-reports/${id}/submit`],
  updateSection: ({ own }) => ['PATCH', `dsr-sections/${own}`, { summaryText: 'Changed' }],
  submitSection: ({ own }) => ['POST', `dsr-sections/${own}/submit`],
  returnSection: ({ theirs }) => ['POST', `dsr-sections/${theirs}/return`],
  amend: ({ report: id, own }) => [
    'POST',
    `daily-reports/${id}/amendments`,
    { sectionId: own, reason: 'Wrong', section: { summaryText: 'Changed' } },
  ],
  addLine: ({ own }) => ['POST', `dsr-sections/${own}/work-lines`, LINE],
  updateLine: ({ own, line }) => ['PUT', `dsr-sections/${own}/work-lines/${line}`, LINE],
  removeLine: ({ own, line }) => ['DELETE', `dsr-sections/${own}/work-lines/${line}`],
  addEquipment: ({ own }) => ['POST', `dsr-sections/${own}/equipment-lines`, MACHINE],
  updateEquipment: ({ own, machine }) => [
    'PUT',
    `dsr-sections/${own}/equipment-lines/${machine}`,
    MACHINE,
  ],
  removeEquipment: ({ own, machine }) => [
    'DELETE',
    `dsr-sections/${own}/equipment-lines/${machine}`,
  ],
  addHindrance: ({ own }) => ['POST', `dsr-sections/${own}/hindrances`, HINDRANCE],
  updateHindrance: ({ own, hindrance }) => [
    'PUT',
    `dsr-sections/${own}/hindrances/${hindrance}`,
    HINDRANCE,
  ],
  removeHindrance: ({ own, hindrance }) => [
    'DELETE',
    `dsr-sections/${own}/hindrances/${hindrance}`,
  ],
  addNote: ({ own }) => ['POST', `dsr-sections/${own}/notes`, NOTE],
  updateNote: ({ own, note }) => ['PUT', `dsr-sections/${own}/notes/${note}`, NOTE],
  removeNote: ({ own, note }) => ['DELETE', `dsr-sections/${own}/notes/${note}`],
  addVisitor: ({ own }) => ['POST', `dsr-sections/${own}/visitors`, VISITOR],
  updateVisitor: ({ own, visitor }) => ['PUT', `dsr-sections/${own}/visitors/${visitor}`, VISITOR],
  removeVisitor: ({ own, visitor }) => ['DELETE', `dsr-sections/${own}/visitors/${visitor}`],
  addBlockerLink: ({ own }) => [
    'POST',
    `dsr-sections/${own}/blocker-links`,
    { blockerId: randomUUID(), role: 'encountered' },
  ],
  updateBlockerLink: ({ own }) => ['PUT', `dsr-sections/${own}/blocker-links/${randomUUID()}`, {}],
  removeBlockerLink: ({ own }) => ['DELETE', `dsr-sections/${own}/blocker-links/${randomUUID()}`],
  addEvidence: ({ own }) => [
    'POST',
    `dsr-sections/${own}/evidence`,
    { attachmentId: randomUUID() },
  ],
};

const row = (
  sectionWriter: number,
  otherContractor: number,
  resident: number,
  developer: number,
  designLead: number,
): Expected => ({ sectionWriter, otherContractor, resident, developer, designLead, stranger: 404 });

/**
 * While it is a draft: a company with no part in it finds nothing. A seat without `dsr:view` (the
 * design lead) is answered at every stage as if there were no report.
 */
const DRAFT: Readonly<Record<string, Expected>> = {
  get: row(200, 404, 404, 404, 404),
  update: row(403, 404, 403, 403, 404),
  putWeather: row(403, 404, 403, 403, 404),
  openSection: row(403, 404, 403, 403, 404),
  markNotReporting: row(403, 404, 403, 403, 404),
  submit: row(403, 404, 403, 403, 404),
  updateSection: row(403, 404, 403, 403, 404),
  submitSection: row(403, 404, 403, 403, 404),
  returnSection: row(403, 404, 404, 403, 404),
  amend: row(403, 404, 403, 403, 404),
  addLine: row(403, 404, 403, 403, 404),
  updateLine: row(403, 404, 403, 403, 404),
  removeLine: row(403, 404, 403, 403, 404),
  addEquipment: row(403, 404, 403, 403, 404),
  updateEquipment: row(403, 404, 403, 403, 404),
  removeEquipment: row(403, 404, 403, 403, 404),
  addHindrance: row(403, 404, 403, 403, 404),
  updateHindrance: row(403, 404, 403, 403, 404),
  removeHindrance: row(403, 404, 403, 403, 404),
  addNote: row(403, 404, 403, 403, 404),
  updateNote: row(403, 404, 403, 403, 404),
  removeNote: row(403, 404, 403, 403, 404),
  addVisitor: row(403, 404, 403, 403, 404),
  updateVisitor: row(403, 404, 403, 403, 404),
  removeVisitor: row(403, 404, 403, 403, 404),
  addBlockerLink: row(403, 404, 403, 403, 404),
  updateBlockerLink: row(403, 404, 403, 403, 404),
  removeBlockerLink: row(403, 404, 403, 403, 404),
  addEvidence: row(403, 404, 403, 403, 404),
};

/** Once sent: every party that may view reports reads it, and still only its writers write. */
const SENT: Readonly<Record<string, Expected>> = {
  ...DRAFT,
  get: row(200, 200, 200, 200, 404),
  update: row(403, 403, 403, 403, 404),
  putWeather: row(403, 403, 403, 403, 404),
  openSection: row(403, 403, 403, 403, 404),
  markNotReporting: row(403, 403, 403, 403, 404),
  submit: row(403, 403, 403, 403, 404),
  updateSection: row(403, 403, 403, 403, 404),
  submitSection: row(403, 403, 403, 403, 404),
  returnSection: row(403, 403, 403, 403, 404),
  amend: row(403, 403, 403, 403, 404),
  addLine: row(403, 403, 403, 403, 404),
  updateLine: row(403, 403, 403, 403, 404),
  removeLine: row(403, 403, 403, 403, 404),
  addEquipment: row(403, 403, 403, 403, 404),
  updateEquipment: row(403, 403, 403, 403, 404),
  removeEquipment: row(403, 403, 403, 403, 404),
  addHindrance: row(403, 403, 403, 403, 404),
  updateHindrance: row(403, 403, 403, 403, 404),
  removeHindrance: row(403, 403, 403, 403, 404),
  addNote: row(403, 403, 403, 403, 404),
  updateNote: row(403, 403, 403, 403, 404),
  removeNote: row(403, 403, 403, 403, 404),
  addVisitor: row(403, 403, 403, 403, 404),
  updateVisitor: row(403, 403, 403, 403, 404),
  removeVisitor: row(403, 403, 403, 403, 404),
  addBlockerLink: row(403, 403, 403, 403, 404),
  updateBlockerLink: row(403, 403, 403, 403, 404),
  removeBlockerLink: row(403, 403, 403, 403, 404),
  addEvidence: row(403, 403, 403, 403, 404),
};

const dsr = (response: { statusCode: number; body: string; json: () => unknown }): Dsr => {
  expect(response.statusCode, response.body).toBeLessThan(300);
  return dsrSchema.parse(response.json());
};

const ids = (): Ids => {
  const own = report.sections.find((section) => section.isCompilerSection);
  const theirs = report.sections.find((section) => !section.isCompilerSection);
  const line = own?.workLines[0];
  const machine = own?.equipmentLines[0];
  const hindrance = own?.hindrances[0];
  const note = own?.notes[0];
  const visitor = own?.visitors[0];
  if (!own || !theirs || !line || !machine || !hindrance || !note || !visitor)
    throw new Error('The report is not seeded.');
  return {
    report: report.id,
    own: own.id,
    theirs: theirs.id,
    line: line.id,
    machine: machine.id,
    hindrance: hindrance.id,
    note: note.id,
    visitor: visitor.id,
  };
};

const nowhere = (): Ids => ({
  report: randomUUID(),
  own: randomUUID(),
  theirs: randomUUID(),
  line: randomUUID(),
  machine: randomUUID(),
  hindrance: randomUUID(),
  note: randomUUID(),
  visitor: randomUUID(),
});

const ask = async (who: Party, route: string, on: Ids) => {
  const request = ROUTES[route]?.(on);
  if (request === undefined) throw new Error(`No route ${route}.`);
  const [method, path, body] = request;
  const version = method === 'GET' ? undefined : 1;
  return (await w.call(who, method, path, body, version)).statusCode;
};

/** Every party's answer on every route, beside its answer for ids that name nothing. */
async function answers(on: Ids) {
  const real: Record<string, Record<string, number>> = {};
  const leaks: string[] = [];
  for (const route of Object.keys(ROUTES)) {
    const byParty: Record<string, number> = {};
    for (const who of OUTSIDE) {
      const status = await ask(who, route, on);
      byParty[who] = status;
      // A refusal must not say whether the record exists: 404 either way, or 403 by role alone.
      const unknown = await ask(who, route, nowhere());
      if (status === 404 && unknown !== 404) leaks.push(`${who} ${route}`);
    }
    real[route] = byParty;
  }
  return { real, leaks };
}

const list = async (who: Party) => {
  const response = await w.call(who, 'GET', `daily-reports?from=${TODAY}&to=${TODAY}`);
  const body = response.json<{ items?: { id: string }[] }>();
  return [response.statusCode, body.items?.some((item) => item.id === report.id) ?? false];
};

const lists = async (): Promise<Record<string, unknown>> => {
  const entries = OUTSIDE.map(async (who) => [who, await list(who)] as const);
  return Object.fromEntries(await Promise.all(entries));
};

/** Winds the clock past the lock day, which only a test may do, and locks the report. */
async function lockNow(): Promise<void> {
  const client = await w.fixture.adminPool.connect();
  try {
    await client.query('set session_replication_role = replica');
    await client.query(
      `update daily_site_reports set lock_due_at = now() - interval '1 minute' where id = $1`,
      [report.id],
    );
    await client.query('reset session_replication_role');
  } finally {
    client.release();
  }
  const database = w.fixture.createAppDatabase(1);
  const deps = { database, reports: new ReportRepository(), audit: new AuditWriter() };
  const due = {
    tenantId: TENANT,
    projectId: PROJECT,
    reportId: report.id,
    ownerOrgId: w.members.engineer.organisationId,
  };
  expect(await lockReport(deps, due, new Date())).toBe(true);
}

beforeAll(async () => {
  w = await startSessionWorld();
  const opened = dsr(await w.call('engineer', 'PUT', `daily-reports/by-key/${TODAY}`, {}));
  const own = opened.sections[0]?.id ?? '';
  dsr(await w.call('engineer', 'POST', `dsr-sections/${own}/work-lines`, LINE));
  dsr(await w.call('engineer', 'POST', `dsr-sections/${own}/equipment-lines`, MACHINE));
  dsr(await w.call('engineer', 'POST', `dsr-sections/${own}/hindrances`, HINDRANCE));
  dsr(await w.call('engineer', 'POST', `dsr-sections/${own}/notes`, NOTE));
  dsr(await w.call('engineer', 'POST', `dsr-sections/${own}/visitors`, VISITOR));
  const withSection = dsr(
    await w.call('engineer', 'POST', `daily-reports/${opened.id}/sections`, {
      organisationId: w.members.sectionWriter.organisationId,
    }),
  );
  const theirs = withSection.sections.find((section) => !section.isCompilerSection)?.id ?? '';
  dsr(await w.call('sectionWriter', 'POST', `dsr-sections/${theirs}/work-lines`, LINE));
  dsr(await w.call('sectionWriter', 'POST', `dsr-sections/${theirs}/equipment-lines`, MACHINE));
  dsr(await w.call('sectionWriter', 'POST', `dsr-sections/${theirs}/hindrances`, HINDRANCE));
  dsr(await w.call('sectionWriter', 'POST', `dsr-sections/${theirs}/notes`, NOTE));
  dsr(await w.call('sectionWriter', 'POST', `dsr-sections/${theirs}/visitors`, VISITOR));
  report = dsr(await w.call('engineer', 'GET', `daily-reports/${opened.id}`));
});

afterAll(async () => {
  await w.stop();
});

describe('a draft report, through real sessions', () => {
  it('answers each party on each route', async () => {
    const { real, leaks } = await answers(ids());

    expect(real).toEqual(DRAFT);
    expect(leaks).toEqual([]);
  });

  it("finds no machine of another company's section under one's own", async () => {
    const { own, theirs } = ids();
    const other = report.sections.find((one) => one.id === theirs)?.equipmentLines[0];
    const path = `dsr-sections/${own}/equipment-lines/${other?.id ?? ''}`;

    const rewritten = await w.call('engineer', 'PUT', path, MACHINE, 1);
    const removed = await w.call('engineer', 'DELETE', path, undefined, 1);

    expect([rewritten.statusCode, removed.statusCode]).toEqual([404, 404]);
  });

  it("finds no note of another company's section under one's own", async () => {
    const { own, theirs } = ids();
    const other = report.sections.find((one) => one.id === theirs)?.notes[0];
    const path = `dsr-sections/${own}/notes/${other?.id ?? ''}`;

    const rewritten = await w.call('engineer', 'PUT', path, NOTE, 1);
    const removed = await w.call('engineer', 'DELETE', path, undefined, 1);

    expect([rewritten.statusCode, removed.statusCode]).toEqual([404, 404]);
  });

  it("finds no visit of another company's section under one's own", async () => {
    const { own, theirs } = ids();
    const other = report.sections.find((one) => one.id === theirs)?.visitors[0];
    const path = `dsr-sections/${own}/visitors/${other?.id ?? ''}`;

    const rewritten = await w.call('engineer', 'PUT', path, VISITOR, 1);
    const removed = await w.call('engineer', 'DELETE', path, undefined, 1);

    expect([rewritten.statusCode, removed.statusCode]).toEqual([404, 404]);
  });

  it("finds no hindrance of another company's section under one's own", async () => {
    const { own, theirs } = ids();
    const other = report.sections.find((one) => one.id === theirs)?.hindrances[0];
    const path = `dsr-sections/${own}/hindrances/${other?.id ?? ''}`;

    const rewritten = await w.call('engineer', 'PUT', path, HINDRANCE, 1);
    const removed = await w.call('engineer', 'DELETE', path, undefined, 1);

    expect([rewritten.statusCode, removed.statusCode]).toEqual([404, 404]);
  });

  it('is listed only to the companies that write in it', async () => {
    expect(await lists()).toEqual({
      sectionWriter: [200, true],
      otherContractor: [200, false],
      resident: [200, false],
      developer: [200, false],
      designLead: [404, false],
      stranger: [404, false],
    });
  });

  it('opens a day only for a company that reports on the project', async () => {
    const opened: Record<string, number> = {};
    for (const who of OUTSIDE) {
      const response = await w.call(who, 'PUT', `daily-reports/by-key/${TODAY}`, {});
      opened[who] = response.statusCode;
    }

    expect(opened).toEqual(row(201, 403, 403, 403, 404));
  });

  it('is unchanged by all of it', async () => {
    const now = dsr(await w.call('engineer', 'GET', `daily-reports/${report.id}`));

    expect(now).toEqual(report);
  });
});

describe('the report once sent', () => {
  beforeAll(async () => {
    const theirs = ids().theirs;
    const section = report.sections.find((one) => one.id === theirs);
    dsr(
      await w.call(
        'sectionWriter',
        'POST',
        `dsr-sections/${theirs}/submit`,
        undefined,
        section?.rowVersion,
      ),
    );
    const current = dsr(await w.call('engineer', 'GET', `daily-reports/${report.id}`));
    const stated = dsr(
      await w.call(
        'engineer',
        'PATCH',
        `daily-reports/${report.id}`,
        { siteStatus: 'working', typedManpower: [{ tradeCode: 'mason', headcount: 3 }] },
        current.rowVersion,
      ),
    );
    const weathered = dsr(
      await w.call(
        'engineer',
        'PUT',
        `daily-reports/${report.id}/weather`,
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
        stated.rowVersion,
      ),
    );
    report = dsr(
      await w.call(
        'engineer',
        'POST',
        `daily-reports/${report.id}/submit`,
        undefined,
        weathered.rowVersion,
      ),
    );
  });

  it('answers each party on each route', async () => {
    const { real, leaks } = await answers(ids());

    expect(real).toEqual(SENT);
    expect(leaks).toEqual([]);
  });

  it('is listed to every party that may view reports', async () => {
    expect(await lists()).toEqual({
      sectionWriter: [200, true],
      otherContractor: [200, true],
      resident: [200, true],
      developer: [200, true],
      designLead: [404, false],
      stranger: [404, false],
    });
  });

  it('gives the typed numbers back to the company that typed them, and to no other', async () => {
    const read = async (who: Party) =>
      dsr(await w.call(who, 'GET', `daily-reports/${report.id}`)).typedManpower;

    expect([await read('manager'), await read('resident'), await read('developer')]).toEqual([
      [{ tradeCode: 'mason', headcount: 3 }],
      [],
      [],
    ]);
  });

  it('gives every reader the typed numbers as the manpower of the day', async () => {
    const read = async (who: Party) => {
      const sent = dsr(await w.call(who, 'GET', `daily-reports/${report.id}`));
      return [sent.manpowerSource, sent.manpower.map((line) => [line.tradeCode, line.headcount])];
    };

    expect([await read('resident'), await read('developer')]).toEqual([
      ['typed', [['mason', 3]]],
      ['typed', [['mason', 3]]],
    ]);
  });
});

describe('the report once locked', () => {
  beforeAll(async () => {
    await lockNow();
    report = dsr(await w.call('engineer', 'GET', `daily-reports/${report.id}`));
  });

  const amend = (who: Party, sectionId: string, change: object) =>
    w.call(who, 'POST', `daily-reports/${report.id}/amendments`, {
      sectionId,
      reason: 'Read from the wrong sheet',
      ...change,
    });

  it('lets each company correct its own section, and only the compiler the header', async () => {
    const { own, theirs } = ids();
    const text = (summaryText: string) => ({ section: { summaryText } });
    const status = async (...request: Parameters<typeof amend>) =>
      (await amend(...request)).statusCode;

    expect({
      theirsByOwner: await status('sectionWriter', theirs, text('Ours')),
      headerByOther: await status('sectionWriter', theirs, { header: { summaryText: 'Ours' } }),
      ownByOther: await status('sectionWriter', own, text('Not ours')),
      ownByCompiler: await status('engineer', own, text('Mine')),
      theirsByCompiler: await status('engineer', theirs, text('Not mine')),
    }).toEqual({
      theirsByOwner: 201,
      headerByOther: 403,
      ownByOther: 403,
      ownByCompiler: 201,
      theirsByCompiler: 403,
    });
  });

  it("finds no section of another report, and no line of another company's section", async () => {
    const { own, theirs } = ids();
    const other = report.sections.find((one) => one.id === theirs)?.workLines[0];
    const nowhere = await amend('engineer', randomUUID(), { section: { summaryText: 'Lost' } });
    const foreign = await amend('engineer', own, {
      workLines: [{ lineId: other?.id, description: 'Not mine' }],
    });

    const machine = report.sections.find((one) => one.id === theirs)?.equipmentLines[0];
    const foreignMachine = await amend('engineer', own, {
      equipmentLines: [{ lineId: machine?.id, quantity: 3 }],
    });

    expect([nowhere.statusCode, foreign.statusCode, foreignMachine.statusCode]).toEqual([
      404, 404, 404,
    ]);
  });

  it('shows the amendments to every party that reads the report, and to no other', async () => {
    const read = async (who: Party) => {
      const response = await w.call(who, 'GET', `daily-reports/${report.id}`);
      return response.statusCode === 200
        ? dsr(response).amendments.map((one) => one.number)
        : response.statusCode;
    };

    expect({
      resident: await read('resident'),
      developer: await read('developer'),
      designLead: await read('designLead'),
      stranger: await read('stranger'),
    }).toEqual({ resident: [1, 2], developer: [1, 2], designLead: 404, stranger: 404 });
  });
});
