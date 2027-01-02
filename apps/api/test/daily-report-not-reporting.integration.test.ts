// The compiling company reports without a company that left or never handed in (design 03 section
// 3.1, "Mark not reporting"), and a section that says "no activity" holds no lines. Real sessions.
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Dsr, dsrSchema } from '@pm/contracts';
import { dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import type { Database } from '../src/platform/database/database.js';
import {
  LOCATION,
  type Party,
  PROJECT,
  type SessionWorld,
  startSessionWorld,
  TENANT,
} from './support/daily-report-session.js';

const REASON = 'Nothing was handed in by the time of sending.';
const LINE = {
  disciplineCode: 'CIV',
  locationId: LOCATION,
  workTypeText: 'Blockwork',
  description: 'Partitions',
};
const CRANE = { plantCategory: 'tower_crane', quantity: 1, status: 'idle' };
const TYPED = {
  minTempC: 20,
  maxTempC: 28,
  maxHumidityPct: null,
  maxWindKmh: null,
  rainMm: null,
  events: [],
  reason: 'Seen on site.',
};
const daysAgo = (days: number) => dubaiDateOf(new Date(Date.now() - days * 86_400_000));

let w: SessionWorld;
let database: Database;

const dsr = (response: { statusCode: number; body: string; json: () => unknown }): Dsr => {
  expect(response.statusCode, response.body).toBeLessThan(300);
  return dsrSchema.parse(response.json());
};

const read = async (who: Party, id: string) => dsr(await w.call(who, 'GET', `daily-reports/${id}`));

const subcontractor = () => w.members.sectionWriter.organisationId;

const sectionOf = (report: Dsr, organisationId = subcontractor()) => {
  const section = report.sections.find((one) => one.organisationId === organisationId);
  if (section === undefined) throw new Error('The company has no section.');
  return section;
};

const mark = (
  id: string,
  organisationId = subcontractor(),
  reason = REASON,
  who: Party = 'manager',
) => w.call(who, 'POST', `daily-reports/${id}/sections/not-reporting`, { organisationId, reason });

/** A report ready to go but for the other companies: the compiler's line and the weather. */
const draft = async (days: number): Promise<Dsr> => {
  const opened = dsr(
    await w.call('manager', 'PUT', `daily-reports/by-key/${daysAgo(days)}`, {
      lateReason: 'Written later.',
    }),
  );
  const own = opened.sections[0]?.id ?? '';
  dsr(await w.call('manager', 'POST', `dsr-sections/${own}/work-lines`, LINE));
  const patched = dsr(
    await w.call(
      'manager',
      'PATCH',
      `daily-reports/${opened.id}`,
      {
        siteStatus: 'working',
        lateReason: 'Written later.',
        typedManpower: [{ tradeCode: 'mason', headcount: 4 }],
      },
      (await read('manager', opened.id)).rowVersion,
    ),
  );
  return dsr(
    await w.call(
      'manager',
      'PUT',
      `daily-reports/${opened.id}/weather`,
      { typed: TYPED },
      patched.rowVersion,
    ),
  );
};

/** The subcontractor's section, opened by the compiler, with a line and a summary of its own. */
const withWords = async (report: Dsr): Promise<Dsr> => {
  const opened = dsr(
    await w.call('manager', 'POST', `daily-reports/${report.id}/sections`, {
      organisationId: subcontractor(),
    }),
  );
  const path = `dsr-sections/${sectionOf(opened).id}`;
  const lined = dsr(await w.call('sectionWriter', 'POST', `${path}/work-lines`, LINE));
  return dsr(
    await w.call(
      'sectionWriter',
      'PATCH',
      path,
      { summaryText: 'Half done.' },
      sectionOf(lined).rowVersion,
    ),
  );
};

const send = async (id: string) =>
  w.call(
    'manager',
    'POST',
    `daily-reports/${id}/submit`,
    undefined,
    (await read('manager', id)).rowVersion,
  );

const held = (report: Dsr) => {
  const { status, notReporting, summaryText, workLines } = sectionOf(report);
  return { status, notReporting, summaryText, lines: workLines.length };
};

/** A photo put in a section's files, by the id the upload was given. */
const uploaded = async (who: Party, recordId: string): Promise<string> => {
  const slot = await w.call(who, 'POST', 'attachments', {
    recordType: 'dsr_section',
    recordId,
    filename: 'gate.jpg',
    contentType: 'image/jpeg',
    sizeBytes: 1000,
  });
  expect(slot.statusCode, slot.body).toBe(201);
  return slot.json<{ attachment: { id: string } }>().attachment.id;
};

beforeAll(async () => {
  w = await startSessionWorld({ bucket: 'pm-report-not-reporting' });
  database = w.fixture.createAppDatabase(1);
});

afterAll(async () => {
  await w.stop();
});

describe('a company that never hands in', () => {
  it('without a section no longer has to be waited for, and is named with the reason', async () => {
    const report = await draft(0);

    const marked = dsr(await mark(report.id));

    expect(held(marked)).toEqual({
      status: 'not_reporting',
      notReporting: { reason: REASON, markedBy: w.members.manager.userId },
      summaryText: null,
      lines: 0,
    });
    expect((await send(report.id)).statusCode).toBe(201);
    expect(held(await read('developer', report.id))).toEqual(held(marked));
  });

  it('keeps what it wrote to itself, and the report goes without it', async () => {
    const report = await withWords(await draft(1));
    const blocked = await send(report.id);

    dsr(await mark(report.id));
    const sent = await send(report.id);

    expect([blocked.statusCode, blocked.json<{ code: string }>().code]).toEqual([
      422,
      'DSR_SECTION_OPEN',
    ]);
    expect(sent.statusCode, sent.body).toBe(201);
    for (const who of ['manager', 'resident', 'developer'] as const) {
      expect(held(await read(who, report.id))).toMatchObject({ summaryText: null, lines: 0 });
    }
    expect(held(await read('sectionWriter', report.id))).toMatchObject({
      status: 'not_reporting',
      summaryText: 'Half done.',
      lines: 1,
    });
  });

  it('counts again when it hands in before the report is sent', async () => {
    const report = await withWords(await draft(2));
    const marked = dsr(await mark(report.id));
    const path = `dsr-sections/${sectionOf(marked).id}`;

    const added = dsr(await w.call('sectionWriter', 'POST', `${path}/work-lines`, LINE));
    const handed = dsr(
      await w.call(
        'sectionWriter',
        'POST',
        `${path}/submit`,
        undefined,
        sectionOf(added).rowVersion,
      ),
    );

    expect(held(handed)).toMatchObject({ status: 'submitted', notReporting: null, lines: 2 });
    expect(held(await read('manager', report.id))).toMatchObject({ lines: 2 });
  });
});

describe('a company removed from the project', () => {
  it('no longer holds the report back', async () => {
    const report = await withWords(await draft(3));
    const status = (value: string) =>
      w.fixture.adminPool.query(`update participants set status = $2 where id = $1`, [
        w.members.sectionWriter.participantId,
        value,
      ]);
    await status('removed');

    const marked = await mark(report.id);
    const sent = await send(report.id);
    await status('active');

    expect([marked.statusCode, sent.statusCode], sent.body).toEqual([200, 201]);
  });
});

describe('marking is refused', () => {
  let report: Dsr;
  beforeAll(async () => {
    report = await draft(4);
  });

  it.each([
    [
      'for the compiling company itself',
      () => mark(report.id, w.members.manager.organisationId),
      400,
    ],
    [
      'for a company that does not report and has no section',
      () => mark(report.id, w.members.developer.organisationId),
      400,
    ],
    ['without a reason', () => mark(report.id, subcontractor(), '  '), 400],
    ['with an amount in the reason', () => mark(report.id, subcontractor(), 'Owed AED 900.'), 422],
    ['to the company itself', () => mark(report.id, subcontractor(), REASON, 'sectionWriter'), 404],
  ])('%s', async (_what, ask, status) => {
    const response = await ask();

    expect(response.statusCode, response.body).toBe(status);
  });

  it('once the section is handed in', async () => {
    const opened = await withWords(report);
    const path = `dsr-sections/${sectionOf(opened).id}/submit`;
    dsr(await w.call('sectionWriter', 'POST', path, undefined, sectionOf(opened).rowVersion));

    const response = await mark(report.id);

    expect([response.statusCode, response.json<{ code: string }>().code]).toEqual([
      422,
      'DSR_NOT_EDITABLE',
    ]);
  });
});

describe('the database holds who may mark', () => {
  let report: Dsr;
  beforeAll(async () => {
    report = await withWords(await draft(5));
  });

  const write = (party: string, statement: ReturnType<typeof sql>) =>
    database.withScope({ tenantId: TENANT, projectId: PROJECT, partyOrgId: party }, (tx) =>
      tx.execute(statement),
    );
  const refusal = (words: string) => ({
    cause: { message: expect.stringContaining(words) as string },
  });

  it('a company does not mark itself', async () => {
    const update = write(
      subcontractor(),
      sql`update dsr_sections set status = 'not_reporting', not_reporting_reason = 'x',
            not_reporting_by = ${w.members.sectionWriter.userId}
          where id = ${sectionOf(report).id}`,
    );

    await expect(update).rejects.toMatchObject(refusal('only the compiler'));
  });

  it('the compiler marks neither its own section nor one that was handed in', async () => {
    const compiler = w.members.manager;
    const markRow = (id: string) =>
      write(
        compiler.organisationId,
        sql`update dsr_sections set status = 'not_reporting', not_reporting_reason = 'x',
              not_reporting_by = ${compiler.userId}
            where id = ${id}`,
      );
    const sent = await withWords(await draft(9));
    const path = `dsr-sections/${sectionOf(sent).id}/submit`;
    const handed = dsr(
      await w.call('sectionWriter', 'POST', path, undefined, sectionOf(sent).rowVersion),
    );

    await expect(markRow(sectionOf(handed).id)).rejects.toMatchObject(
      refusal('only marks a section'),
    );
    await expect(markRow(sectionOf(handed, compiler.organisationId).id)).rejects.toMatchObject(
      // Its own section is its own to write, so the rule for a company's own section answers.
      refusal('only the compiler'),
    );
  });

  it('the compiler changes nothing else while marking', async () => {
    const update = write(
      w.members.manager.organisationId,
      sql`update dsr_sections set status = 'not_reporting', not_reporting_reason = 'x',
            not_reporting_by = ${w.members.manager.userId}, summary_text = 'Rewritten.'
          where id = ${sectionOf(report).id}`,
    );

    await expect(update).rejects.toMatchObject(refusal('only marks a section'));
  });

  it('a company does not reword the reason given for it', async () => {
    dsr(await mark(report.id));

    const update = write(
      subcontractor(),
      sql`update dsr_sections set not_reporting_reason = 'We were never asked.'
          where id = ${sectionOf(report).id}`,
    );

    await expect(update).rejects.toMatchObject(refusal('only the compiler'));
  });

  it('a company does not open its section already marked', async () => {
    const other = w.members.otherContractor;
    const insert = write(
      other.organisationId,
      sql`insert into dsr_sections (tenant_id, project_id, report_id, owner_org_id, status,
            not_reporting_reason, not_reporting_by)
          values (${TENANT}, ${PROJECT}, ${report.id}, ${other.organisationId}, 'not_reporting',
            'x', ${other.userId})`,
    );

    await expect(insert).rejects.toMatchObject(refusal('only the compiler'));
  });
});

describe('the files of a section the report goes without', () => {
  it('are read by that company only', async () => {
    const report = await withWords(await draft(6));
    const recordId = sectionOf(report).id;
    dsr(await mark(report.id));
    expect((await send(report.id)).statusCode).toBe(201);
    const path = `attachments?recordType=dsr_section&recordId=${recordId}`;

    const answered = [];
    for (const who of ['sectionWriter', 'manager', 'resident'] as const) {
      answered.push((await w.call(who, 'GET', path)).statusCode);
    }

    expect(answered).toEqual([200, 404, 404]);
  });

  it('are named as evidence to that company only', async () => {
    const report = await withWords(await draft(21));
    const recordId = sectionOf(report).id;
    const attachmentId = await uploaded('sectionWriter', recordId);
    const path = `dsr-sections/${recordId}/evidence`;
    dsr(await w.call('sectionWriter', 'POST', path, { attachmentId }));

    const marked = dsr(await mark(report.id));

    const others = [sectionOf(marked), sectionOf(await read('engineer', report.id))];
    expect(others.map((section) => section.evidence)).toEqual([[], []]);
    expect(sectionOf(await read('sectionWriter', report.id)).evidence).toHaveLength(1);
  });
});

describe('a locked report that went without a company', () => {
  it('takes no amendment of its section, from the service or the database', async () => {
    const report = await withWords(await draft(10));
    const { id: sectionId } = sectionOf(report);
    dsr(await mark(report.id));
    expect((await send(report.id)).statusCode).toBe(201);
    // Only a test winds a report to its lock by hand.
    // Time passes: the triggers are for the application, not for a test that winds the clock.
    const client = await w.fixture.adminPool.connect();
    await client.query('set session_replication_role = replica');
    await client.query(
      `update daily_site_reports set lock_due_at = now() - interval '1 minute' where id = $1`,
      [report.id],
    );
    await client.query('reset session_replication_role');
    client.release();
    await database.withScope(
      { tenantId: TENANT, projectId: PROJECT, partyOrgId: w.members.manager.organisationId },
      (tx) =>
        tx.execute(sql`update daily_site_reports
            set status = 'locked', locked_at = now(), locked_hash = ${'a'.repeat(64)}
          where id = ${report.id}`),
    );

    const amended = await w.call('sectionWriter', 'POST', `daily-reports/${report.id}/amendments`, {
      sectionId,
      reason: 'Added after all.',
      section: { summaryText: 'We were there.' },
    });
    const written = database.withScope(
      { tenantId: TENANT, projectId: PROJECT, partyOrgId: subcontractor() },
      (tx) =>
        tx.execute(sql`insert into dsr_amendments
            (tenant_id, project_id, report_id, section_id, owner_org_id, amendment_no, reason, lang,
             field_changes, created_by)
          values (${TENANT}, ${PROJECT}, ${report.id}, ${sectionId}, ${subcontractor()}, 1, 'x',
            'en', '[]'::jsonb, ${w.members.sectionWriter.userId})`),
    );

    expect([amended.statusCode, amended.json<{ code: string }>().code]).toEqual([
      422,
      'DSR_NOT_EDITABLE',
    ]);
    await expect(written).rejects.toMatchObject({
      cause: { message: expect.stringContaining('went without this section') as string },
    });
  });
});

describe('a section that says there was no activity', () => {
  let report: Dsr;
  beforeAll(async () => {
    report = await draft(7);
  });

  const say = (who: Party, section: Dsr['sections'][number]) =>
    w.call(who, 'PATCH', `dsr-sections/${section.id}`, { noActivity: true }, section.rowVersion);

  it('is not said of a section that holds lines', async () => {
    const response = await say('manager', sectionOf(report, w.members.manager.organisationId));

    expect(response.statusCode, response.body).toBe(400);
  });

  it('takes no line afterwards', async () => {
    const opened = dsr(
      await w.call('manager', 'POST', `daily-reports/${report.id}/sections`, {
        organisationId: subcontractor(),
      }),
    );
    const idle = dsr(await say('sectionWriter', sectionOf(opened)));

    const added = await w.call(
      'sectionWriter',
      'POST',
      `dsr-sections/${sectionOf(idle).id}/work-lines`,
      LINE,
    );

    expect(added.statusCode, added.body).toBe(400);
  });
});

describe('machines and a section without activity', () => {
  let report: Dsr;
  beforeAll(async () => {
    report = await withWords(await draft(11));
  });

  const path = () => `dsr-sections/${sectionOf(report).id}`;
  const idle = async (section: Dsr['sections'][number]) =>
    w.call(
      'sectionWriter',
      'PATCH',
      `dsr-sections/${section.id}`,
      { noActivity: true },
      section.rowVersion,
    );

  it('is not said of a section that holds a machine, and such a section takes none', async () => {
    const held = sectionOf(report).workLines[0];
    dsr(await w.call('sectionWriter', 'POST', `${path()}/equipment-lines`, CRANE));
    const cleared = dsr(
      await w.call(
        'sectionWriter',
        'DELETE',
        `${path()}/work-lines/${held?.id ?? ''}`,
        undefined,
        held?.rowVersion,
      ),
    );

    const refused = await idle(sectionOf(cleared));
    const machine = sectionOf(cleared).equipmentLines[0];
    const emptied = dsr(
      await w.call(
        'sectionWriter',
        'DELETE',
        `${path()}/equipment-lines/${machine?.id ?? ''}`,
        undefined,
        machine?.rowVersion,
      ),
    );
    dsr(await idle(sectionOf(emptied)));
    const added = await w.call('sectionWriter', 'POST', `${path()}/equipment-lines`, CRANE);

    expect([refused.statusCode, added.statusCode], added.body).toEqual([400, 400]);
  });

  it('keeps machines and hindrances of a section the report goes without from others', async () => {
    const other = await withWords(await draft(12));
    const ownPath = `dsr-sections/${sectionOf(other).id}/equipment-lines`;
    dsr(await w.call('sectionWriter', 'POST', ownPath, CRANE));
    const held = {
      category: 'access',
      description: 'Hoist closed.',
      startAt: new Date().toISOString(),
      causeClass: 'main_contractor',
    };
    const heldPath = `dsr-sections/${sectionOf(other).id}/hindrances`;
    dsr(await w.call('sectionWriter', 'POST', heldPath, held));

    const note = { kind: 'general', text: 'Gate closed all morning.' };
    dsr(await w.call('sectionWriter', 'POST', `dsr-sections/${sectionOf(other).id}/notes`, note));

    const visit = { visitorOrganisation: 'Lift maker', partyClass: 'supplier', headcount: 1 };
    const why = { purpose: 'Measure.', timeIn: '2027-01-02T05:00:00.000Z' };
    const path = `dsr-sections/${sectionOf(other).id}/visitors`;
    dsr(await w.call('sectionWriter', 'POST', path, { ...visit, ...why }));

    const marked = dsr(await mark(other.id));

    const own = sectionOf(await read('sectionWriter', other.id));
    const others = [sectionOf(marked), sectionOf(await read('engineer', other.id))];
    for (const seen of others) {
      expect([seen.equipmentLines, seen.hindrances, seen.notes, seen.visitors]).toEqual([
        [],
        [],
        [],
        [],
      ]);
    }
    expect([
      own.equipmentLines.length,
      own.hindrances.length,
      own.notes.length,
      own.visitors.length,
    ]).toEqual([1, 1, 1, 1]);
  });
});

describe('a person limited to one discipline', () => {
  it('names a file that belongs to no line', async () => {
    const report = await draft(8);
    const recordId = sectionOf(report, w.members.manager.organisationId).id;
    // A machine has no discipline either.
    dsr(await w.call('engineer', 'POST', `dsr-sections/${recordId}/equipment-lines`, CRANE));
    const attachmentId = await uploaded('engineer', recordId);

    const named = await w.call('engineer', 'POST', `dsr-sections/${recordId}/evidence`, {
      attachmentId,
    });

    expect(named.statusCode, named.body).toBe(201);
  });

  /** A file of no line has no trade: the limit by discipline ends at the person's own company. */
  it('names none in the section of another company', async () => {
    const report = await withWords(await draft(22));
    const recordId = sectionOf(report).id;
    const attachmentId = await uploaded('sectionWriter', recordId);

    const named = await w.call('engineer', 'POST', `dsr-sections/${recordId}/evidence`, {
      attachmentId,
    });

    expect(named.statusCode, named.body).toBe(403);
  });
});
