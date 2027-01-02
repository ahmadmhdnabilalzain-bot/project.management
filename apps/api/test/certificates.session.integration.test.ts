/**
 * Payment certificates as signed-in people use them: the contractor of a main contract values its
 * bill to date, and the client, the consultants and every other company get none of it (L-062).
 * Real application, sessions, tables and row-level security; only the identity provider is a
 * stand-in.
 */
import { randomUUID } from 'node:crypto';
import type { BoqBillDetail, BoqItem, CertificateDetail, CertificateList } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type BoqApp, BILLS, type Method, type Sent, startBoqApp } from './support/boq-app.js';
import type { Person } from './support/seats.js';

const BASE = BILLS.replace('/boq-bills', '');
const CERTIFICATES = `${BASE}/payment-certificates`;
/** Fils. The sum is chosen so that no two results below are the same by accident. */
const SUM = 10_000_000;
const RATE = 100_000;
const LUMP = 2_000_000;
const FIGURES = {
  approvedVariationsMinor: 0,
  variationsValuedMinor: 0,
  materialsInvoicesMinor: 0,
  materialsRateBp: 0,
  otherAdditionsMinor: 0,
  advancePaidMinor: 1_000_000,
  backChargesMinor: 0,
  otherDeductionsMinor: 0,
};

let boq: BoqApp;
let contractId: string;
let billId: string;
let measuredItem: string;
let lumpItem: string;
let first: CertificateDetail;

const one = (id: string) => `${CERTIFICATES}/${id}`;
const read = async (id: string) =>
  (await boq.ok(boq.who.commercial, 'GET', one(id))).json<CertificateDetail>();

async function refusal(person: Person, method: Method, url: string, sent: Sent = {}) {
  const response = await boq.call(person, method, url, sent);
  return [response.statusCode, response.json<{ code?: string }>().code];
}

const start = (periodEnd: string, body: object = {}) => ({
  body: { contractId, billId, periodEnd, ...body },
});

const progress = (quantity: string, completeBp: number, periodEnd: string) => ({
  periodEnd,
  figures: FIGURES,
  lines: [
    { itemId: measuredItem, doneQuantity: quantity },
    { itemId: lumpItem, completeBp },
  ],
});

beforeAll(async () => {
  boq = await startBoqApp();
  const { who, ok } = boq;
  const parties = [
    { participantId: who.finance.participantId, role: 'employer' },
    { participantId: who.commercial.participantId, role: 'contractor' },
    { participantId: who.consultant.participantId, role: 'engineer' },
  ];
  const value = { currency: 'AED', contractSumMinor: SUM, contractSumAedMinor: SUM };
  contractId = (
    await ok(who.finance, 'POST', `${BASE}/contracts`, {
      body: { kind: 'main', reference: 'ORD-1', parties, commercial: value },
    })
  ).json<{ id: string }>().id;
  for (const [key, basisPoints] of [
    ['retention_rate', 1000],
    ['retention_cap_rate', 500],
  ] as const) {
    await ok(who.finance, 'POST', `${BASE}/contracts/${contractId}/money-terms`, {
      body: { key, basisPoints, effectiveFrom: '2026-01-01', clause: '14.3' },
    });
  }
  billId = (
    await ok(who.commercial, 'POST', BILLS, { body: { title: 'Main works', contractId } })
  ).json<BoqBillDetail>().id;
  const bill = `${BILLS}/${billId}`;
  measuredItem = (await boq.addItem(who.commercial, billId)).id;
  lumpItem = (
    await ok(who.commercial, 'POST', `${bill}/items`, {
      body: {
        sectionId: null,
        itemNo: 'B1',
        descriptionEn: 'Site set-up',
        descriptionAr: '',
        unit: 'sum',
        quantity: '1',
        kind: 'lump_sum',
      },
    })
  ).json<BoqItem>().id;
  await ok(who.commercial, 'PUT', `${bill}/items/${measuredItem}/price`, {
    body: { currency: 'AED', rateMinor: RATE },
  });
  await ok(who.commercial, 'PUT', `${bill}/items/${lumpItem}/price`, {
    body: { currency: 'AED', lumpSumMinor: LUMP },
  });
}, 240_000);

afterAll(async () => {
  await boq.stop();
});

describe('the certificates of a main contract', () => {
  it('values the work to date, holds retention and recovers the advance', async () => {
    const key = randomUUID();
    const sent = { ...start('2026-03-31'), key };
    const made = await boq.ok(boq.who.commercial, 'POST', CERTIFICATES, sent);
    first = made.json<CertificateDetail>();
    expect(first).toMatchObject({ certificateNo: 1, status: 'draft', currency: 'AED' });
    expect(first.lines.map((line) => [line.itemNo, line.priceMinor, line.valueMinor])).toEqual([
      ['A1', RATE, 0],
      ['B1', LUMP, 0],
    ]);
    const again = await boq.ok(boq.who.commercial, 'POST', CERTIFICATES, sent);
    expect(again.json<CertificateDetail>().id).toBe(first.id);

    const saved = await boq.ok(boq.who.surveyor, 'PUT', one(first.id), {
      version: first.rowVersion,
      body: progress('5', 2500, '2026-03-31'),
    });
    first = saved.json<CertificateDetail>();
    expect(saved.headers['cache-control']).toBe('no-store');
    expect(saved.headers.etag).toBe(`"${String(first.rowVersion)}"`);
    expect(first.totals).toMatchObject({
      contractSumMinor: SUM,
      grossMinor: 1_000_000,
      retentionMinor: 100_000,
      advanceRecoveredMinor: 100_000,
      netValuationMinor: 800_000,
      previouslyCertifiedMinor: 0,
      netThisPeriodMinor: 800_000,
    });
  });

  it('keeps one draft at a time and refuses a stale save', async () => {
    const { commercial } = boq.who;
    expect(await refusal(commercial, 'POST', CERTIFICATES, start('2026-04-30'))).toEqual([
      422,
      'CERTIFICATE_DRAFT_EXISTS',
    ]);
    expect(
      await refusal(commercial, 'PUT', one(first.id), {
        version: 1,
        body: progress('6', 2500, '2026-03-31'),
      }),
    ).toEqual([409, 'STALE_VERSION']);
    expect(
      await refusal(commercial, 'PUT', one(first.id), {
        version: first.rowVersion,
        body: {
          ...progress('6', 2500, '2026-03-31'),
          lines: [{ itemId: lumpItem, doneQuantity: '1' }],
        },
      }),
    ).toEqual([422, 'CERTIFICATE_LINE_INVALID']);
    expect((await read(first.id)).totals.netValuationMinor).toBe(800_000);
  });

  it('never changes an issued certificate, through the application or beside it', async () => {
    const { commercial } = boq.who;
    const issued = (
      await boq.ok(commercial, 'POST', `${one(first.id)}/issue`, { version: first.rowVersion })
    ).json<CertificateDetail>();
    expect(issued.status).toBe('issued');
    expect(
      await refusal(commercial, 'PUT', one(first.id), {
        version: issued.rowVersion,
        body: progress('6', 2500, '2026-03-31'),
      }),
    ).toEqual([422, 'CERTIFICATE_ISSUED']);
    await expect(
      boq.run(`update payment_certificate set period_end = '2026-05-01'`),
    ).rejects.toThrow('an issued certificate does not change');
    await expect(boq.run(`update payment_certificate_line set value_minor = 1`)).rejects.toThrow(
      'an issued certificate does not change',
    );
    first = issued;
  });

  it('carries the progress into the next one and deducts what was certified', async () => {
    const { commercial } = boq.who;
    const next = (
      await boq.ok(commercial, 'POST', CERTIFICATES, start('2026-04-30'))
    ).json<CertificateDetail>();
    expect(next.certificateNo).toBe(2);
    expect(next.figures).toEqual(FIGURES);
    expect(next.totals).toMatchObject({ previouslyCertifiedMinor: 800_000, netThisPeriodMinor: 0 });
    const saved = (
      await boq.ok(commercial, 'PUT', one(next.id), {
        version: next.rowVersion,
        body: progress('10', 5000, '2026-04-30'),
      })
    ).json<CertificateDetail>();
    expect(saved.totals).toMatchObject({
      netValuationMinor: 1_600_000,
      netThisPeriodMinor: 800_000,
    });
  });

  it('refuses a bill of no contract', async () => {
    const other = await boq.newBill(boq.who.commercial, 'Estimate');
    const list = (await boq.ok(boq.who.commercial, 'GET', CERTIFICATES)).json<CertificateList>();
    const draft = list.items.find((item) => item.status === 'draft')?.id ?? '';
    await boq.ok(boq.who.commercial, 'POST', `${one(draft)}/issue`, {
      version: (await read(draft)).rowVersion,
    });
    expect(
      await refusal(
        boq.who.commercial,
        'POST',
        CERTIFICATES,
        start('2026-05-31', { billId: other.id }),
      ),
    ).toEqual([422, 'CERTIFICATE_BILL_INVALID']);
  });
});

describe('what cannot be certified', () => {
  const contractWith = async (parties: object[], reference: string, extra: object = {}) =>
    (
      await boq.ok(boq.who.finance, 'POST', `${BASE}/contracts`, {
        body: { kind: 'main', reference, parties, ...extra },
      })
    ).json<{ id: string }>().id;
  const billOf = async (id: string) =>
    (
      await boq.ok(boq.who.commercial, 'POST', BILLS, {
        body: { title: 'Second', contractId: id },
      })
    ).json<BoqBillDetail>().id;
  const parties = (contractor: Person) => [
    { participantId: boq.who.finance.participantId, role: 'employer' },
    { participantId: contractor.participantId, role: 'contractor' },
    { participantId: boq.who.consultant.participantId, role: 'engineer' },
  ];

  it('is a contract with no value, then work on an item with no price', async () => {
    const { commercial, finance } = boq.who;
    const bare = await contractWith(parties(commercial), 'ORD-2');
    const bill = await billOf(bare);
    const item = await boq.addItem(commercial, bill);
    const sent = { body: { contractId: bare, billId: bill, periodEnd: '2026-05-31' } };
    expect(await refusal(commercial, 'POST', CERTIFICATES, sent)).toEqual([
      422,
      'CERTIFICATE_SUM_MISSING',
    ]);
    await boq.ok(finance, 'PUT', `${BASE}/contracts/${bare}/commercial`, {
      body: { currency: 'AED', contractSumMinor: SUM, contractSumAedMinor: SUM },
    });
    const made = (await boq.ok(commercial, 'POST', CERTIFICATES, sent)).json<CertificateDetail>();
    const saved = (
      await boq.ok(commercial, 'PUT', one(made.id), {
        version: made.rowVersion,
        body: {
          periodEnd: '2026-05-31',
          figures: FIGURES,
          lines: [{ itemId: item.id, doneQuantity: '1' }],
        },
      })
    ).json<CertificateDetail>();
    expect(
      await refusal(commercial, 'POST', `${one(made.id)}/issue`, { version: saved.rowVersion }),
    ).toEqual([422, 'CERTIFICATE_ITEM_UNPRICED']);
  });

  it('is a contract the company is not the contractor of', async () => {
    const { commercial, rival } = boq.who;
    const theirs = await contractWith(parties(rival), 'ORD-3');
    const sent = { body: { contractId: theirs, billId, periodEnd: '2026-05-31' } };
    expect(await refusal(commercial, 'POST', CERTIFICATES, sent)).toEqual([404, 'NOT_FOUND']);
    // Its own subcontract, where it employs and is not the contractor.
    const organisationId = randomUUID();
    const subcontractor = randomUUID();
    await boq.run(
      `with org as (
         insert into organisations (id, tenant_id, legal_name_en, party_types)
         select $1, tenant_id, 'Glasswing', array['domestic_subcontractor']
           from participants where id = $3)
       insert into participants
         (id, tenant_id, project_id, organisation_id, party_type, access_mode, status)
       select $2, tenant_id, project_id, $1, 'domestic_subcontractor', 'record_only', 'active'
         from participants where id = $3`,
      [organisationId, subcontractor, commercial.participantId],
    );
    const employs = (
      await boq.ok(commercial, 'POST', `${BASE}/contracts`, {
        body: {
          kind: 'subcontract',
          reference: 'ORD-4',
          parentContractId: contractId,
          parties: [
            { participantId: commercial.participantId, role: 'employer' },
            { participantId: subcontractor, role: 'contractor' },
          ],
        },
      })
    ).json<{ id: string }>().id;
    expect(
      await refusal(commercial, 'POST', CERTIFICATES, {
        body: { contractId: employs, billId, periodEnd: '2026-05-31' },
      }),
    ).toEqual([422, 'CERTIFICATE_CONTRACT_INVALID']);
  });
});

describe('who a certificate exists for', () => {
  it('is its company’s: a colleague who may read amounts reads it', async () => {
    const list = (await boq.ok(boq.who.surveyor, 'GET', CERTIFICATES)).json<CertificateList>();
    const mine = list.items.filter((item) => item.contractId === contractId);
    expect(mine.map((item) => item.certificateNo).sort()).toEqual([1, 2]);
  });

  // A project manager holds `ipc:view`, which opens the status of a claim and no amount (L-062).
  it('tells a colleague without the amounts right nothing', async () => {
    const { manager } = boq.who;
    for (const url of [CERTIFICATES, one(first.id)]) {
      const response = await boq.call(manager, 'GET', url);
      expect(response.statusCode, url).toBe(403);
      expect(response.body).not.toContain('Minor');
    }
    expect(await refusal(manager, 'POST', CERTIFICATES, start('2026-05-31'))).toEqual([
      403,
      'FORBIDDEN',
    ]);
  });

  it.each(['finance', 'representative', 'consultant', 'pmc', 'rival'] as const)(
    'does not exist for %s',
    async (seat) => {
      const person = boq.who[seat];
      const listed = await boq.call(person, 'GET', CERTIFICATES);
      if (listed.statusCode === 200) expect(listed.json<CertificateList>().items).toEqual([]);
      else expect(listed.statusCode).toBe(403);
      for (const [method, url, body] of [
        ['GET', one(first.id), undefined],
        ['PUT', one(first.id), progress('1', 0, '2026-03-31')],
        ['POST', `${one(first.id)}/issue`, undefined],
      ] as const) {
        const response = await boq.call(person, method, url, {
          version: 1,
          ...(body === undefined ? {} : { body }),
        });
        expect([403, 404], `${method} ${response.body}`).toContain(response.statusCode);
        expect(response.body).not.toContain('Minor');
      }
      const created = await boq.call(person, 'POST', CERTIFICATES, start('2026-06-30'));
      expect([403, 404, 422], created.body).toContain(created.statusCode);
      expect(created.body).not.toContain('Minor');
    },
  );

  it('is closed to a role of the company that holds no permission of it', async () => {
    for (const url of [CERTIFICATES, one(first.id)]) {
      expect((await boq.call(boq.who.foreman, 'GET', url)).statusCode, url).toBe(403);
    }
  });

  it('leaves no amount in a log, an audit entry, an event or a stored answer', async () => {
    const { rows } = await boq.run(
      `select coalesce(string_agg(t.row, ' '), '') as everything from (
         select row_to_json(a)::text as row from audit_event a
         union all select row_to_json(o)::text from outbox_event o
         union all select row_to_json(k)::text from idempotency_key k) t`,
    );
    for (const amount of ['1600000', '800000', String(SUM)]) {
      expect(boq.logLines.join('\n'), amount).not.toContain(amount);
    }
    expect(JSON.stringify(rows)).not.toContain('netValuation');
  });
});
