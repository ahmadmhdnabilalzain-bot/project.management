// Whose a thing is: a person limited to their own records changes only the lines they wrote, and a
// company nobody asked cannot put an open section on another company's report. Real sessions.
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
const line = (description: string) => ({
  clientId: randomUUID(),
  disciplineCode: 'CIV',
  locationId: LOCATION,
  workTypeText: 'Blockwork',
  description,
  lang: 'en',
});

const machine = (quantity: number) => ({
  plantCategory: 'excavator',
  quantity,
  status: 'working',
});

const note = (text: string) => ({ kind: 'general', text });

const visit = (visitorOrganisation: string) => ({
  visitorOrganisation,
  partyClass: 'supplier',
  headcount: 1,
  purpose: 'Delivery.',
  timeIn: '2027-01-02T05:00:00.000Z',
});

const hindrance = (description: string, locationId: string | null = null) => ({
  category: 'access',
  description,
  startAt: new Date().toISOString(),
  causeClass: 'unknown',
  locationId,
});

const heldUp = async (description: string) => {
  const sent = dsr(await manager('GET', `daily-reports/${report.id}`));
  const found = sent.sections[0]?.hindrances.find((one) => one.description === description);
  if (found === undefined) throw new Error(`No hindrance ${description}.`);
  return found;
};

const onHindrance = async (who: Caller, method: 'PUT' | 'DELETE', description: string) => {
  const target = await heldUp(description);
  const body = method === 'PUT' ? hindrance(description, target.locationId) : undefined;
  const path = `dsr-sections/${own}/hindrances/${target.id}`;
  return (await who(method, path, body, target.rowVersion)).statusCode;
};

let w: SessionWorld;
/** Limited to their own records; opens the report of the day. */
let foreman: Caller;
let manager: Caller;
let report: Dsr;
let own: string;

const dsr = (response: { statusCode: number; body: string; json: () => unknown }): Dsr => {
  expect(response.statusCode, response.body).toBeLessThan(300);
  return dsrSchema.parse(response.json());
};

const written = async (description: string) => {
  const sent = dsr(await manager('GET', `daily-reports/${report.id}`));
  const found = sent.sections[0]?.workLines.find((one) => one.description === description);
  if (found === undefined) throw new Error(`No line ${description}.`);
  return found;
};

const onLine = async (who: Caller, method: 'PUT' | 'DELETE', description: string) => {
  const target = await written(description);
  const body = method === 'PUT' ? { ...line(description), clientId: undefined } : undefined;
  const path = `dsr-sections/${own}/work-lines/${target.id}`;
  return (await who(method, path, body, target.rowVersion)).statusCode;
};

/** The machine of the line with this many, which tells the two lines apart. */
const equipment = async (quantity: number) => {
  const sent = dsr(await manager('GET', `daily-reports/${report.id}`));
  const found = sent.sections[0]?.equipmentLines.find((one) => one.quantity === quantity);
  if (found === undefined) throw new Error(`No equipment line of ${String(quantity)}.`);
  return found;
};

const onEquipment = async (method: 'PUT' | 'DELETE', quantity: number) => {
  const target = await equipment(quantity);
  const body = method === 'PUT' ? machine(quantity) : undefined;
  const path = `dsr-sections/${own}/equipment-lines/${target.id}`;
  return (await foreman(method, path, body, target.rowVersion)).statusCode;
};

beforeAll(async () => {
  w = await startSessionWorld({ bucket: 'pm-report-ownership' });
  foreman = await w.join('manager', 'foreman');
  manager = (...request) => w.call('manager', ...request);
  report = dsr(await foreman('PUT', `daily-reports/by-key/${TODAY}`, {}));
  own = report.sections[0]?.id ?? '';
  dsr(await foreman('POST', `dsr-sections/${own}/work-lines`, line('Theirs to change.')));
  dsr(await manager('POST', `dsr-sections/${own}/work-lines`, line('Written by another.')));
  dsr(await foreman('POST', `dsr-sections/${own}/equipment-lines`, machine(1)));
  dsr(await manager('POST', `dsr-sections/${own}/equipment-lines`, machine(2)));
  dsr(await foreman('POST', `dsr-sections/${own}/hindrances`, hindrance('Foreman held up.')));
  dsr(await manager('POST', `dsr-sections/${own}/notes`, note('Manager noted.')));
  dsr(await manager('POST', `dsr-sections/${own}/visitors`, visit("Manager's visitor")));
  dsr(await manager('POST', `dsr-sections/${own}/hindrances`, hindrance('Manager held up.')));
}, 300_000);

afterAll(async () => {
  await w.stop();
});

describe('a person limited to their own records', () => {
  it('changes and removes no line another person wrote', async () => {
    expect(await onLine(foreman, 'PUT', 'Written by another.')).toBe(403);
    expect(await onLine(foreman, 'DELETE', 'Written by another.')).toBe(403);
    const slot = await manager('POST', 'attachments', {
      recordType: 'dsr_section',
      recordId: own,
      filename: 'slab.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 1000,
    });
    expect(slot.statusCode, slot.body).toBe(201);
    const evidence = await foreman('POST', `dsr-sections/${own}/evidence`, {
      attachmentId: slot.json<{ attachment: { id: string } }>().attachment.id,
      workLineId: (await written('Written by another.')).id,
    });
    expect(evidence.statusCode, evidence.body).toBe(403);
  });

  it('changes and removes no machine another person wrote, and their own', async () => {
    expect(await onEquipment('PUT', 2)).toBe(403);
    expect(await onEquipment('DELETE', 2)).toBe(403);
    expect(await onEquipment('PUT', 1)).toBe(200);
  });

  it('changes and removes no note another person wrote', async () => {
    const sent = dsr(await manager('GET', `daily-reports/${report.id}`));
    const theirs = sent.sections[0]?.notes.find((one) => one.text === 'Manager noted.');
    const path = `dsr-sections/${own}/notes/${theirs?.id ?? ''}`;

    const rewritten = await foreman('PUT', path, note('Mine now.'), theirs?.rowVersion);
    const removed = await foreman('DELETE', path, undefined, theirs?.rowVersion);

    expect([rewritten.statusCode, removed.statusCode]).toEqual([403, 403]);
  });

  it('changes and removes no visit another person recorded', async () => {
    const sent = dsr(await manager('GET', `daily-reports/${report.id}`));
    const theirs = sent.sections[0]?.visitors[0];
    const path = `dsr-sections/${own}/visitors/${theirs?.id ?? ''}`;

    const rewritten = await foreman('PUT', path, visit('Mine now'), theirs?.rowVersion);
    const removed = await foreman('DELETE', path, undefined, theirs?.rowVersion);

    expect([rewritten.statusCode, removed.statusCode]).toEqual([403, 403]);
  });

  it('changes and removes no link to a blocker another person made', async () => {
    const raised = await manager('POST', 'blockers', {
      clientId: randomUUID(),
      blockedOrgId: w.members.manager.organisationId,
      blockingOrgId: w.members.sectionWriter.organisationId,
      locationId: LOCATION,
      reasonCategory: 'preceding_work',
      titleEn: 'Screed is not cured',
      neededBy: dubaiDateOf(new Date(Date.now() + 7 * 86_400_000)),
      impactLevel: 'low',
      source: { kind: 'daily_log' },
    });
    expect(raised.statusCode, raised.body).toBe(201);
    const { blockerId } = raised.json<{ blockerId: string }>();
    const body = { blockerId, role: 'encountered' };
    const linked = dsr(await manager('POST', `dsr-sections/${own}/blocker-links`, body));
    const theirs = linked.sections[0]?.blockerLinks[0];
    const path = `dsr-sections/${own}/blocker-links/${theirs?.id ?? ''}`;

    const rewritten = await foreman('PUT', path, { hoursLost: 1 }, theirs?.rowVersion);
    const removed = await foreman('DELETE', path, undefined, theirs?.rowVersion);

    expect([rewritten.statusCode, removed.statusCode]).toEqual([403, 403]);
  });

  it('changes and removes no hindrance another person wrote, and their own', async () => {
    expect(await onHindrance(foreman, 'PUT', 'Manager held up.')).toBe(403);
    expect(await onHindrance(foreman, 'DELETE', 'Manager held up.')).toBe(403);
    expect(await onHindrance(foreman, 'PUT', 'Foreman held up.')).toBe(200);
  });

  it('changes their own line', async () => {
    expect(await onLine(foreman, 'PUT', 'Theirs to change.')).toBe(200);
  });
});

describe('a company with no section on a report that was sent back', () => {
  beforeAll(async () => {
    const client = await w.fixture.adminPool.connect();
    try {
      await client.query('set session_replication_role = replica');
      await client.query(
        `update daily_site_reports set status = 'returned', submission_no = 1, submitted_at = now()
          where id = $1`,
        [report.id],
      );
      await client.query('reset session_replication_role');
    } finally {
      client.release();
    }
  });

  it('cannot open one for itself, which would keep the report from being sent', async () => {
    const organisationId = w.members.otherContractor.organisationId;
    const read = await w.call('otherContractor', 'GET', `daily-reports/${report.id}`);
    const opened = await w.call('otherContractor', 'POST', `daily-reports/${report.id}/sections`, {
      organisationId,
    });

    expect([read.statusCode, opened.statusCode]).toEqual([200, 403]);
    expect(dsr(await manager('GET', `daily-reports/${report.id}`)).sections).toHaveLength(1);
  });

  it('gets one when the compiling company opens it', async () => {
    const organisationId = w.members.otherContractor.organisationId;
    dsr(await manager('POST', `daily-reports/${report.id}/sections`, { organisationId }));
    const again = await w.call('otherContractor', 'POST', `daily-reports/${report.id}/sections`, {
      organisationId,
    });

    expect(again.statusCode, again.body).toBe(200);
  });
});

describe('a person limited to their own records, once the report is locked', () => {
  beforeAll(async () => {
    const client = await w.fixture.adminPool.connect();
    try {
      await client.query('set session_replication_role = replica');
      await client.query(
        `update daily_site_reports
            set status = 'locked', locked_at = now(), locked_hash = repeat('0', 64),
                weather_basis = 'manual', site_status = 'working'
          where id = $1`,
        [report.id],
      );
      await client.query('reset session_replication_role');
    } finally {
      client.release();
    }
  });

  it('corrects their own line and no line another person wrote', async () => {
    const correct = async (description: string) => {
      const lineId = (await written(description)).id;
      const response = await foreman('POST', `daily-reports/${report.id}/amendments`, {
        sectionId: own,
        reason: 'Wrong',
        workLines: [{ lineId, description: `${description} Corrected.` }],
      });
      return response.statusCode;
    };

    expect(await correct('Written by another.')).toBe(403);
    expect(await correct('Theirs to change.')).toBe(201);
  });

  it('corrects their own machine and no machine another person wrote', async () => {
    const correct = async (quantity: number) => {
      const lineId = (await equipment(quantity)).id;
      const response = await foreman('POST', `daily-reports/${report.id}/amendments`, {
        sectionId: own,
        reason: 'Wrong',
        equipmentLines: [{ lineId, status: 'idle' }],
      });
      return response.statusCode;
    };

    expect(await correct(2)).toBe(403);
    expect(await correct(1)).toBe(201);
  });

  it('corrects no note another person wrote', async () => {
    const sent = dsr(await manager('GET', `daily-reports/${report.id}`));
    const noteId = sent.sections[0]?.notes.find((one) => one.text === 'Manager noted.')?.id;

    const response = await foreman('POST', `daily-reports/${report.id}/amendments`, {
      sectionId: own,
      reason: 'Wrong',
      notes: [{ noteId, text: 'Mine now.' }],
    });

    expect(response.statusCode, response.body).toBe(403);
  });

  it('corrects no visit another person recorded', async () => {
    const sent = dsr(await manager('GET', `daily-reports/${report.id}`));
    const visitorId = sent.sections[0]?.visitors[0]?.id;

    const response = await foreman('POST', `daily-reports/${report.id}/amendments`, {
      sectionId: own,
      reason: 'Wrong',
      visitors: [{ visitorId, headcount: 4 }],
    });

    expect(response.statusCode, response.body).toBe(403);
  });

  it('corrects their own hindrance and none another person wrote', async () => {
    const correct = async (description: string) => {
      const hindranceId = (await heldUp(description)).id;
      const response = await foreman('POST', `daily-reports/${report.id}/amendments`, {
        sectionId: own,
        reason: 'Wrong',
        hindrances: [{ hindranceId, crewIdleCount: 3 }],
      });
      return response.statusCode;
    };

    expect(await correct('Manager held up.')).toBe(403);
    expect(await correct('Foreman held up.')).toBe(201);
  });
});
