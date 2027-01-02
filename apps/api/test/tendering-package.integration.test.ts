import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeAuthApps } from './support/auth-session-harness.js';
import {
  draft,
  type Member,
  ownerTender,
  PROJECT,
  provisionTenderWorld,
  TENANT,
  tendersUrl,
  type TenderWorld,
  writeHeaders,
} from './support/tender-world.js';

/** What a draft tender asks of its bidders: settings, criteria and a quantities-only BOQ. */
let world: TenderWorld;
let consultant: Member;
let developer: Member;

beforeAll(async () => {
  world = await provisionTenderWorld('design');
  ({ consultant, developer } = world.members);
});

afterAll(async () => {
  await closeAuthApps();
  await world.stop();
});

const one = (id: string, part = '') => `${tendersUrl()}/${id}${part}`;

const drafted = async () => {
  const response = await draft(consultant, ownerTender(developer.participantId));
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ id: string }>().id;
};

const send = (member: Member, method: 'PATCH' | 'PUT', url: string, body: object, version = 1) =>
  member.browser.request(
    method,
    url,
    writeHeaders({ 'if-match': `"${String(version)}"` }),
    undefined,
    body,
  );

const read = (member: Member, url: string) => member.browser.request('GET', url);

const criterion = { kind: 'technical', labelEn: 'Method statement', maxScore: 40, weightPct: 40 };
const line = { itemNo: '1.1', descriptionEn: 'Blockwork 200 mm', uom: 'm2', quantity: '1250.5' };

const refused = (response: Awaited<ReturnType<typeof read>>, status: number, code?: string) => {
  expect(response.statusCode, response.body).toBe(status);
  if (code !== undefined) expect(response.json()).toMatchObject({ code });
};

describe('the settings of a draft tender', () => {
  it('starts with a single envelope, lowest compliant, one bidder and no bond', async () => {
    const response = await read(consultant, one(await drafted()));

    expect(response.json()).toMatchObject({
      envelopeMode: 'single',
      evaluationMethod: 'lowest_compliant',
      weightTechnicalPct: null,
      bidDeadline: null,
      bidValidityDays: null,
      bidSecurityRequired: false,
      minBidders: 1,
      acknowledgementRequired: true,
      contractForm: null,
    });
  });

  it('are changed by the runner', async () => {
    const settings = {
      envelopeMode: 'two_envelope',
      evaluationMethod: 'weighted',
      weightTechnicalPct: 70,
      weightCommercialPct: 30,
      clarificationDeadline: '2031-03-01T08:00:00.000Z',
      bidDeadline: '2031-03-15T08:00:00.000Z',
      bidValidityDays: 90,
      bidSecurityRequired: true,
      bidSecurityPct: 2.5,
      bidSecurityValidityDays: 120,
      minBidders: 3,
      contractForm: 'fidic_red',
    };

    const response = await send(consultant, 'PATCH', one(await drafted()), settings);

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ ...settings, rowVersion: 2 });
  });

  it.each([
    ['one weight without the other', { evaluationMethod: 'weighted', weightTechnicalPct: 70 }],
    ['weights that do not add to 100', { weightTechnicalPct: 70, weightCommercialPct: 40 }],
    ['a bid validity of no days', { bidValidityDays: 0 }],
    ['a bond above the whole price', { bidSecurityPct: 101 }],
    [
      'questions that close after the bids',
      {
        clarificationDeadline: '2031-03-16T08:00:00.000Z',
        bidDeadline: '2031-03-15T08:00:00.000Z',
      },
    ],
  ])('are refused: %s', async (_name, settings) => {
    refused(await send(consultant, 'PATCH', one(await drafted()), settings), 400);
  });

  it('keep the deadlines in order across two changes', async () => {
    const id = await drafted();
    await send(consultant, 'PATCH', one(id), { bidDeadline: '2031-03-15T08:00:00.000Z' });

    const late = await send(
      consultant,
      'PATCH',
      one(id),
      { clarificationDeadline: '2031-03-16T08:00:00.000Z' },
      2,
    );

    refused(late, 400);
  });
});

describe.each([
  ['criteria', '/criteria', { criteria: [criterion] }, criterion],
  ['the bill of quantities', '/boq-items', { items: [line] }, line],
] as const)('%s of a draft tender', (_name, part, body, stored) => {
  it('are replaced as a whole by the runner, and read by the employer', async () => {
    const id = await drafted();

    const written = await send(consultant, 'PUT', one(id, part), body);
    const replaced = await send(consultant, 'PUT', one(id, part), body, 2);

    expect(written.statusCode, written.body).toBe(200);
    expect(replaced.statusCode, replaced.body).toBe(200);
    expect(replaced.headers.etag).toBe('"3"');
    const listed = await read(developer, one(id, part));
    expect(listed.statusCode, listed.body).toBe(200);
    expect(listed.json<{ data: object[] }>().data).toEqual([expect.objectContaining(stored)]);
  });

  it('are refused on a stale version', async () => {
    const id = await drafted();
    await send(consultant, 'PUT', one(id, part), body);

    refused(await send(consultant, 'PUT', one(id, part), body), 409, 'STALE_VERSION');
  });

  it('may not be written by the employer', async () => {
    refused(await send(developer, 'PUT', one(await drafted(), part), body), 403);
  });

  it.each(['pmc', 'runner', 'otherContractor'] as const)(
    'do not exist for the %s, who is not on the tender',
    async (key) => {
      const id = await drafted();
      await send(consultant, 'PUT', one(id, part), body);

      refused(await read(world.members[key], one(id, part)), 404);
      refused(await send(world.members[key], 'PUT', one(id, part), body, 2), 404);
    },
  );
});

describe('money and shape in the package', () => {
  it.each([
    ['/criteria', { criteria: [{ ...criterion, labelEn: 'Price under AED 5,000,000' }] }],
    ['/boq-items', { items: [{ ...line, descriptionEn: 'Provisional sum AED 250,000' }] }],
  ])('refuses an amount in %s and stores nothing', async (part, body) => {
    const id = await drafted();

    refused(await send(consultant, 'PUT', one(id, part), body), 422, 'MONEY_IN_TEXT');
    const listed = await read(consultant, one(id, part));
    expect(listed.json<{ data: object[] }>().data).toEqual([]);
  });

  it.each([
    ['/boq-items', { items: [line, line] }],
    ['/boq-items', { items: [{ ...line, quantity: '0' }] }],
    ['/boq-items', { items: [{ ...line, rate: '12.00' }] }],
    ['/criteria', { criteria: [{ ...criterion, weightPct: 101 }] }],
  ])('refuses %s with %j', async (part, body) => {
    refused(await send(consultant, 'PUT', one(await drafted(), part), body), 400);
  });

  it('pages the bill in the order it was written', async () => {
    const id = await drafted();
    const items = ['3', '1', '2'].map((itemNo) => ({ ...line, itemNo }));
    await send(consultant, 'PUT', one(id, '/boq-items'), { items });

    const first = (await read(consultant, `${one(id, '/boq-items')}?limit=2`)).json<{
      data: { itemNo: string }[];
      page: { nextCursor: string };
    }>();
    const rest = (
      await read(consultant, `${one(id, '/boq-items')}?limit=2&cursor=${first.page.nextCursor}`)
    ).json<{ data: { itemNo: string }[]; page: { nextCursor: string | null } }>();

    expect([...first.data, ...rest.data].map((item) => item.itemNo)).toEqual(['3', '1', '2']);
    expect(rest.page.nextCursor).toBeNull();
  });
});

describe('the database alone', () => {
  const as = (member: Member) => ({
    tenantId: TENANT,
    projectId: PROJECT,
    participantId: member.participantId,
  });

  const withBill = async () => {
    const id = await drafted();
    await send(consultant, 'PUT', one(id, '/boq-items'), { items: [line] });
    await send(consultant, 'PUT', one(id, '/criteria'), { criteria: [criterion] }, 2);
    return id;
  };

  it.each(['tender_boq_items', 'tender_criteria'])(
    'shows %s to members only, and lets nobody else add or remove a row',
    async (table) => {
      const id = await withBill();
      const rows = sql.raw(table);

      await world.database.withScope(as(world.members.otherContractor), async (tx) => {
        const seen = await tx.execute(sql`select 1 from ${rows} where tender_id = ${id}`);
        const removed = await tx.execute(sql`delete from ${rows} where tender_id = ${id}`);

        expect([seen.rowCount, removed.rowCount]).toEqual([0, 0]);
      });
      const copy = world.database.withScope(as(world.members.otherContractor), (tx) =>
        tx.execute(
          table === 'tender_criteria'
            ? sql`insert into tender_criteria (tenant_id, project_id, tender_id, position, kind,
                    label_en, max_score, weight_pct)
                  values (${TENANT}, ${PROJECT}, ${id}, 9, 'technical', 'x', 1, 1)`
            : sql`insert into tender_boq_items (tenant_id, project_id, tender_id, position,
                    item_no, description_en, uom, quantity)
                  values (${TENANT}, ${PROJECT}, ${id}, 9, '9', 'x', 'm', 1)`,
        ),
      );

      await expect(copy).rejects.toMatchObject({ cause: { code: '42501' } });
    },
  );

  it('keeps the words of a bill out of the log and the audit trail', async () => {
    const id = await withBill();

    const audit = await world.run(`select * from audit_event where record_id = $1`, [id]);
    expect(audit.length).toBeGreaterThan(1);
    expect(JSON.stringify(audit)).not.toContain('Blockwork');
    expect(world.logLines.join('')).not.toContain('Blockwork');
  });
});
