/**
 * The consultant's answer sent on to a subcontractor by email, with the real application: who may
 * add and confirm an address, what may be sent and when, and that the worker hands it over once.
 * The mail server and the file store are fakes; no address is real.
 */
import { createHash, randomUUID } from 'node:crypto';
import { PDFDocument } from '@cantoo/pdf-lib';
import type { Contact, Print, Send, SubmittalDetail, TransmittalDetail } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ContactSealingConfig } from '../../src/config/mail-config.js';
import { eraseRetiredContacts } from '../../src/modules/document-control/sends/contact-erasure.js';
import { ContactAddresses } from '../../src/modules/document-control/sends/contact-address.js';
import {
  deferredMail,
  submittalSendConsumer,
} from '../../src/modules/document-control/sends/send.consumer.js';
import { seatReader } from '../../src/modules/platform/notifications/seat-reader.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { Database } from '../../src/platform/database/database.js';
import type { EmailMessage, EmailOutcome } from '../../src/platform/email/email-transport.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { recordingLogger, signedEnvelopeFor } from '../events/support.js';
import { IDS } from '../grants/grants-fixture.js';
import { renderWorker } from '../support/render-worker.js';
import {
  application,
  BASE,
  call,
  COMMENT,
  completeAndSend,
  sendNextRevision,
  decide,
  fixture,
  join,
  read,
  run,
  startWorldWith,
  stepUp,
  stopWorld,
  userOf,
  type Person,
} from '../support/submittal-world.js';

const SEALING_KEY = Buffer.alloc(32, 7).toString('base64');
const ADDRESS = 'site.office@subcontractor.example.com';
const SUBCONTRACTOR = randomUUID();
const CONTACTS = `${BASE}/subcontractor-contacts`;

const stored = new Map<string, Uint8Array>();
const worker = renderWorker((text, values) => fixture.postgres.adminPool.query(text, values));
const outbox: EmailMessage[] = [];
let serverAnswer: EmailOutcome = 'accepted';
const keys = new InMemoryEventKeys();
let offered = 0;

beforeAll(async () => {
  keys.rotateTo('k1');
  await startWorldWith({ MAIL_ADDRESS_SEALING_KEY: SEALING_KEY });
  await join('manager');
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'Gulf Flooring', '{domestic_subcontractor}')`,
    [SUBCONTRACTOR, IDS.tenantA],
  );
  await run(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status,
       access_mode)
     values ($1, $2, $3, 'domestic_subcontractor', 'active', 'record_only')`,
    [IDS.tenantA, IDS.projectA1, SUBCONTRACTOR],
  );
});
afterAll(stopWorld);

const code = (response: { json: () => unknown }) => (response.json() as { code: string }).code;

async function addContact(email: string, who: Person = 'checker', company = SUBCONTRACTOR) {
  return call(who, 'POST', CONTACTS, {
    body: { subcontractorOrganisationId: company, name: 'Site office', email },
  });
}

const confirm = (who: Person, contact: Contact, email: string) =>
  call(who, 'POST', `${CONTACTS}/${contact.id}/confirm`, {
    body: { email },
    version: contact.rowVersion,
  });

async function confirmedContact(email: string, company = SUBCONTRACTOR): Promise<Contact> {
  const added = await addContact(email, 'checker', company);
  expect(added.statusCode, added.body).toBe(201);
  let response = await confirm('manager', added.json<Contact>(), email);
  // A fresh sign-in holds for some minutes, and asking for more of them than needed is limited.
  if (response.statusCode === 401) {
    await stepUp('manager');
    response = await confirm('manager', added.json<Contact>(), email);
  }
  expect(response.statusCode, response.body).toBe(200);
  return response.json<Contact>();
}

/** A submittal for the subcontractor's work, sent and waiting for the contractor's check. */
async function submittalForSubcontractor(): Promise<string> {
  const created = await call('engineer', 'POST', `${BASE}/submittals`, {
    body: {
      kind: 'mas',
      titleEn: 'Lobby floor stone',
      disciplineCode: 'ARC',
      specSection: '09 30 00',
      countryOfOrigin: 'AE',
      subcontractorOrganisationId: SUBCONTRACTOR,
    },
  });
  expect(created.statusCode, created.body).toBe(201);
  const { id, revisionId } = created.json<SubmittalDetail>();
  await completeAndSend(id, revisionId);
  return id;
}

/** A document the platform made for the answer, filed as the render job files it. */
async function makeDocument(submittalId: string, template: 'review-sheet' | 'review-stamp') {
  const { revisionId } = await read('checker', submittalId);
  const attachmentId = randomUUID();
  const name = template === 'review-sheet' ? 'review sheet.pdf' : 'data sheet (reviewed).pdf';
  const bytes = Buffer.from(`%PDF-1.7 ${name} ${attachmentId}`);
  // The key of a protected file carries its mark, as the storage keys of the product do.
  const key = `test/protected-generated-${attachmentId}`;
  stored.set(key, bytes);
  const client = await fixture.postgres.adminPool.connect();
  try {
    await client.query('begin');
    // The render job's own guards are not this test's subject.
    await client.query('set local session_replication_role = replica');
    await client.query(
      `insert into grt_attachments (id, tenant_id, project_id, record_type, record_id,
         uploaded_org_id, uploaded_by, origin, status, original_filename, declared_content_type,
         size_bytes, sha256, storage_key)
       values ($1, $2, $3, 'submittal_revision', $4, $5, $6, 'generated', 'clean', $7,
         'application/pdf', $8, $9, $10)`,
      [
        attachmentId,
        IDS.tenantA,
        IDS.projectA1,
        revisionId,
        IDS.consultant,
        userOf('resident'),
        name,
        bytes.length,
        createHash('sha256').update(bytes).digest('hex'),
        key,
      ],
    );
    await client.query(
      `insert into grt_document_render_jobs (id, status, tenant_id, project_id, record_type,
         record_id, template, template_version, cause_id, cause_step_id, source_attachment_id,
         requested_org_id, requested_by, locale, result_attachment_id)
       select $1, 'succeeded', $2, $3, 'submittal_revision', $4, $5, 1, $6, s.workflow_step_id,
         case when $5 = 'review-stamp' then
           (select result_attachment_id from grt_document_jobs where record_id = $4 limit 1)
         end,
         $7, $8, 'en', $9
         from submittal_review_steps s
        where s.submittal_revision_id = $4 and s.step_key = 'consultantReview'`,
      [
        randomUUID(),
        IDS.tenantA,
        IDS.projectA1,
        revisionId,
        template,
        randomUUID(),
        IDS.consultant,
        userOf('resident'),
        attachmentId,
      ],
    );
    await client.query('commit');
  } finally {
    client.release();
  }
  return { attachmentId, key };
}

const keyOf = async (attachmentId: string): Promise<string> => {
  const { rows } = await run<{ storage_key: string }>(
    `select storage_key from grt_attachments where id = $1`,
    [attachmentId],
  );
  return rows[0]?.storage_key ?? '';
};

/** Puts a real one-page PDF, known again by its width, behind a file the platform made. */
async function realPage(attachmentId: string, width: number): Promise<void> {
  const document = await PDFDocument.create();
  document.addPage([width, 200]);
  const body = await document.save();
  await worker.storage.put({
    key: await keyOf(attachmentId),
    contentType: 'application/pdf',
    body,
  });
  const client = await fixture.postgres.adminPool.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(`update grt_attachments set sha256 = $2, size_bytes = $3 where id = $1`, [
      attachmentId,
      createHash('sha256').update(body).digest('hex'),
      body.length,
    ]);
    await client.query('commit');
  } finally {
    client.release();
  }
}

const transmittal = async (id: string) =>
  (await call('checker', 'GET', `${BASE}/transmittals/${id}`)).json<TransmittalDetail>();

async function answered() {
  const id = await submittalForSubcontractor();
  await decide('checker', id, { outcome: 'approved' });
  await decide('resident', id, { outcome: 'revise_and_resubmit', comment: COMMENT });
  const sheet = await makeDocument(id, 'review-sheet');
  const stamp = await makeDocument(id, 'review-stamp');
  return { id, sheet, stamp };
}

async function sendIt(
  id: string,
  contactId: string,
  attachmentIds: string[],
  who: Person = 'checker',
  { asked, key }: { asked?: number; key?: string } = {},
) {
  const revisionNo = asked ?? (await read('checker', id)).revisionNo;
  return call(who, 'POST', `${BASE}/submittals/${id}/sends`, {
    body: { revisionNo, contactId, attachmentIds, note: 'Please revise before Sunday.' },
    ...(key === undefined ? {} : { key }),
  });
}

const sendsOf = async (id: string) =>
  (await call('checker', 'GET', `${BASE}/submittals/${id}/sends`)).json<{ data: Send[] }>().data;

const KEYS = { id: 'v1', material: SEALING_KEY, earlier: [] };

/** Runs the worker's consumer over the event of one send, as the relay would deliver it. */
async function work(
  sendId: string,
  { keys: sealing = KEYS, now }: { keys?: ContactSealingConfig; now?: () => Date } = {},
): Promise<void> {
  const mail = deferredMail();
  mail.bind({
    addresses: new ContactAddresses(sealing),
    transport: {
      send: (message) => {
        offered += 1;
        if (serverAnswer === 'accepted') outbox.push(message);
        return Promise.resolve(serverAnswer);
      },
    },
  });
  const consumer = submittalSendConsumer({
    mail,
    storage: {
      readBytes: (key) => {
        const bytes = stored.get(key);
        return bytes === undefined
          ? Promise.reject(new Error(`Nothing stored at ${key}`))
          : Promise.resolve(Buffer.from(bytes));
      },
    },
    audit: new AuditWriter(),
    database: fixture.database,
    seats: seatReader(recordingLogger()),
    ...(now === undefined ? {} : { now }),
  });
  const {
    rows: [event],
  } = await run<{ id: string; payload: Record<string, unknown> }>(
    `select id, payload from outbox_event
      where event_type = 'document_send.requested.v1' and aggregate_id = $1`,
    [sendId],
  );
  if (event === undefined) throw new Error('The send wrote no event.');
  const envelope = await signedEnvelopeFor(consumer.name, keys, {
    eventId: event.id,
    eventType: 'document_send.requested.v1',
    tenantId: IDS.tenantA,
    projectId: IDS.projectA1,
    aggregateType: 'document_send',
    aggregateId: sendId,
    payload: event.payload,
  });
  await runConsumerDelivery(
    {
      database: fixture.database,
      keys: keys.verifyOnly(),
      clock: { now: () => new Date() },
      logger: recordingLogger(),
    },
    consumer,
    envelope,
  );
}

/** Every text the database keeps about requests and events. */
async function everythingWritten(): Promise<string> {
  const tables = ['outbox_event', 'audit_event', 'idempotency_key', 'submittal_sends'];
  const dumps = await Promise.all(
    tables.map((table) => run<{ row: string }>(`select t::text as row from ${table} t`)),
  );
  return dumps.flatMap(({ rows }) => rows.map(({ row }) => row)).join('\n');
}

describe('a contact at a subcontractor', () => {
  it('is usable only once a second person has typed the address again', async () => {
    const added = await addContact('buyer@subcontractor.example.com');
    expect(added.statusCode, added.body).toBe(201);
    const contact = added.json<Contact>();
    expect(contact).toMatchObject({ state: 'unconfirmed', addedByMe: true });

    // Confirming asks for a fresh sign-in first.
    expect(code(await confirm('manager', contact, 'buyer@subcontractor.example.com'))).toBe(
      'STEP_UP_REQUIRED',
    );
    await stepUp('checker');
    await stepUp('manager');
    expect(code(await confirm('checker', contact, 'buyer@subcontractor.example.com'))).toBe(
      'CONTACT_SECOND_PERSON',
    );
    expect(code(await confirm('manager', contact, 'other@subcontractor.example.com'))).toBe(
      'CONTACT_ADDRESS_MISMATCH',
    );
    const confirmed = await confirm('manager', contact, 'Buyer@Subcontractor.example.com');
    expect(confirmed.json<Contact>()).toMatchObject({
      state: 'confirmed',
      email: 'buyer@subcontractor.example.com',
    });
    expect(code(await addContact('BUYER@subcontractor.example.com'))).toBe(
      'CONTACT_ADDRESS_IN_USE',
    );
  });

  it('is private to the company that holds it', async () => {
    await confirmedContact('private@subcontractor.example.com');

    for (const who of ['resident', 'developer'] as const) {
      expect([403, 404], who).toContain((await call(who, 'GET', CONTACTS)).statusCode);
    }
    // Another contractor may manage contacts of its own, and sees none of these.
    expect((await call('rival', 'GET', CONTACTS)).json()).toEqual({ data: [] });
    const seen = await fixture.asParty(IDS.consultant, async (tx) => {
      const { rows } = await tx.execute<{ n: string }>(
        'select count(*) as n from subcontractor_contacts',
      );
      return rows[0]?.n;
    });
    expect(seen).toBe('0');
  });

  it('loses its address when it is retired', async () => {
    const contact = await confirmedContact('gone@subcontractor.example.com');
    const retired = await call('checker', 'POST', `${CONTACTS}/${contact.id}/retire`, {
      version: contact.rowVersion,
    });
    expect(retired.json<Contact>()).toMatchObject({ state: 'retired', email: null });
    const { rows } = await run<{ email_sealed: Buffer | null }>(
      'select email_sealed from subcontractor_contacts where id = $1',
      [contact.id],
    );
    expect(rows).toEqual([{ email_sealed: null }]);
  });
});

describe('sending the answer to a subcontractor', () => {
  it('records it, and the worker hands the documents to the mail server once', async () => {
    const contact = await confirmedContact(ADDRESS);
    const { id, sheet, stamp } = await answered();

    const response = await sendIt(id, contact.id, [stamp.attachmentId, sheet.attachmentId]);
    expect(response.statusCode, response.body).toBe(202);
    const send = response.json<Send>();
    expect(send).toMatchObject({
      state: 'waiting',
      contactName: 'Site office',
      subcontractorName: 'Gulf Flooring',
    });
    expect(send.files.map((file) => file.kind).sort()).toEqual(['sheet', 'stamped']);

    serverAnswer = 'accepted';
    await work(send.id);
    await work(send.id);

    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ to: ADDRESS });
    expect(outbox[0]?.text).toContain('Please revise before Sunday.');
    expect(outbox[0]?.attachments.map((file) => file.filename).sort()).toEqual([
      'data sheet (reviewed).pdf',
      'review sheet.pdf',
    ]);
    expect(await sendsOf(id)).toMatchObject([{ id: send.id, state: 'sent', failureCode: null }]);
    const written = await everythingWritten();
    expect(written).toContain('submittal.sent_to_subcontractor');
    expect(written).not.toContain(ADDRESS);
  });

  it('is refused before the answer, to an unconfirmed contact, and for any other file', async () => {
    const contact = await confirmedContact('rules@subcontractor.example.com');
    const early = await submittalForSubcontractor();
    expect(code(await sendIt(early, contact.id, [randomUUID()]))).toBe('ANSWER_NOT_RETURNED');

    const { id, sheet } = await answered();
    const waiting = (await addContact('new@subcontractor.example.com')).json<Contact>();
    expect(code(await sendIt(id, waiting.id, [sheet.attachmentId]))).toBe('CONTACT_UNCONFIRMED');
    const { rows } = await run<{ id: string }>(
      `select a.id from grt_attachments a join submittal_revisions r on r.id = a.record_id
        where r.submittal_id = $1 and a.origin = 'uploaded' limit 1`,
      [id],
    );
    expect(code(await sendIt(id, contact.id, [rows[0]?.id ?? '']))).toBe('FILE_NOT_SENDABLE');
  });

  it('is for the company that sent the submittal, and for who may send', async () => {
    const contact = await confirmedContact('rights@subcontractor.example.com');
    const { id, sheet } = await answered();

    for (const who of ['engineer', 'resident', 'developer'] as const) {
      expect((await sendIt(id, contact.id, [sheet.attachmentId], who)).statusCode, who).toBe(403);
    }
    expect((await sendIt(id, contact.id, [sheet.attachmentId], 'rival')).statusCode).toBe(404);
  });

  it.each([
    ['address_refused', 'failed', 'SEND_ADDRESS_REFUSED'],
    ['refused', 'failed', 'SEND_SERVER_REFUSED'],
  ] as const)('says why the server did not take it: %s', async (outcome, state, failureCode) => {
    const contact = await confirmedContact(`${outcome}@subcontractor.example.com`);
    const { id, sheet } = await answered();
    const send = (await sendIt(id, contact.id, [sheet.attachmentId])).json<Send>();

    serverAnswer = outcome;
    await expect(work(send.id)).rejects.toThrow();

    expect(await sendsOf(id)).toMatchObject([{ state, failureCode }]);
  });

  it('keeps waiting while the server cannot be reached, and can be run again', async () => {
    const contact = await confirmedContact('later@subcontractor.example.com');
    const { id, sheet } = await answered();
    const send = (await sendIt(id, contact.id, [sheet.attachmentId])).json<Send>();

    serverAnswer = 'unavailable';
    await expect(work(send.id)).rejects.toThrow();
    expect(await sendsOf(id)).toMatchObject([
      { state: 'waiting', failureCode: 'SEND_SERVER_UNAVAILABLE' },
    ]);
    serverAnswer = 'accepted';
    await work(send.id);
    expect(await sendsOf(id)).toMatchObject([{ state: 'sent' }]);
  });

  it('stops before anything leaves when the contact was retired or a file changed', async () => {
    const contact = await confirmedContact('stopped@subcontractor.example.com');
    const { id, sheet } = await answered();
    const first = (await sendIt(id, contact.id, [sheet.attachmentId])).json<Send>();
    const second = (await sendIt(id, contact.id, [sheet.attachmentId])).json<Send>();
    const before = outbox.length;
    serverAnswer = 'accepted';

    stored.set(sheet.key, Buffer.from('%PDF-1.7 something else'));
    await expect(work(first.id)).rejects.toThrow();
    await call('checker', 'POST', `${CONTACTS}/${contact.id}/retire`, {
      version: contact.rowVersion,
    });
    await expect(work(second.id)).rejects.toThrow();

    expect(outbox).toHaveLength(before);
    expect((await sendsOf(id)).map((send) => [send.state, send.failureCode]).sort()).toEqual([
      ['suppressed', 'SEND_CONTACT_RETIRED'],
      ['suppressed', 'SEND_FILE_CHANGED'],
    ]);
  });
});

/** One confirmed contact, one answered submittal and one send that waits for the worker. */
async function waitingSend(address: string) {
  const contact = await confirmedContact(address);
  const { id, sheet } = await answered();
  const send = (await sendIt(id, contact.id, [sheet.attachmentId])).json<Send>();
  return { contact, id, sheet, send };
}

const outcomeOf = async (id: string) =>
  (await sendsOf(id)).map((send) => [send.state, send.failureCode]);

const asAdmin = async (statement: string, values: unknown[]) => {
  const client = await fixture.postgres.adminPool.connect();
  try {
    await client.query('begin');
    // Past time and lost keys cannot be made any other way.
    await client.query('set local session_replication_role = replica');
    await client.query(statement, values);
    await client.query('commit');
  } finally {
    client.release();
  }
};

/** Runs `during` with the person's role changed, and gives the role back. */
async function withRole(who: Person, role: string, during: () => Promise<void>): Promise<void> {
  const { rows } = await run<{ id: string; role_key: string }>(
    `select r.project_member_id as id, r.role_key from project_member_roles r
       join project_members m on m.id = r.project_member_id where m.user_id = $1`,
    [userOf(who)],
  );
  const set = (key: string | undefined) =>
    run(`update project_member_roles set role_key = $2 where project_member_id = $1`, [
      rows[0]?.id,
      key,
    ]);
  await set(role);
  try {
    await during();
  } finally {
    await set(rows[0]?.role_key);
  }
}

/** Runs `during` with the person's own role limited to the given trades, then lifts the limit. */
async function withDisciplines(who: Person, disciplines: string[], during: () => Promise<void>) {
  const limit = (to: string[] | 'all') =>
    run(
      `update project_member_roles r
         set abac_conditions = jsonb_set(r.abac_conditions, '{disciplines}', $2::jsonb)
         from project_members m where m.id = r.project_member_id and m.user_id = $1`,
      [userOf(who), JSON.stringify(to)],
    );
  await limit(disciplines);
  // A second role for every trade that reads and may not send: the record stays in sight.
  await run(
    `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
     select r.tenant_id, r.project_member_id, 'site_engineer', $2::jsonb from project_member_roles r
       join project_members m on m.id = r.project_member_id where m.user_id = $1`,
    [userOf(who), JSON.stringify({ disciplines: 'all', locations: 'all' })],
  );
  try {
    await during();
  } finally {
    await run(
      `delete from project_member_roles r using project_members m
         where m.id = r.project_member_id and m.user_id = $1 and r.role_key = 'site_engineer'`,
      [userOf(who)],
    );
    await limit('all');
  }
}

describe('what the worker checks again before anything leaves', () => {
  it('stops a send whose sender may no longer send', async () => {
    const { id, send } = await waitingSend('rights-lost@subcontractor.example.com');
    const before = offered;
    serverAnswer = 'accepted';
    await withRole('checker', 'site_engineer', async () => {
      await expect(work(send.id)).rejects.toThrow();
    });

    expect(offered).toBe(before);
    expect(await outcomeOf(id)).toEqual([['suppressed', 'SEND_SENDER_INACTIVE']]);
  });

  it('stops a send that has waited more than a day', async () => {
    const { id, send } = await waitingSend('stale@subcontractor.example.com');
    const before = offered;
    await expect(
      work(send.id, { now: () => new Date(Date.now() + 25 * 3_600_000) }),
    ).rejects.toThrow();

    expect(offered).toBe(before);
    expect(await outcomeOf(id)).toEqual([['suppressed', 'SEND_TOO_OLD']]);
  });

  it('does not offer again what may have arrived', async () => {
    const { id, send } = await waitingSend('unsure@subcontractor.example.com');
    serverAnswer = 'unknown';
    await expect(work(send.id)).rejects.toThrow();
    expect(await outcomeOf(id)).toEqual([['unknown', 'SEND_OUTCOME_UNKNOWN']]);

    const before = offered;
    serverAnswer = 'accepted';
    await work(send.id);
    expect(offered).toBe(before);
  });

  it('does not offer again after a run that ended while the message was on its way', async () => {
    const { id, send } = await waitingSend('crashed@subcontractor.example.com');
    // As a worker that stopped there leaves it: queued, with the mark of the handover.
    await run(`update submittal_sends set handed_at = now() where id = $1`, [send.id]);
    const before = offered;
    serverAnswer = 'accepted';
    await expect(work(send.id)).rejects.toThrow();

    expect(offered).toBe(before);
    expect(await outcomeOf(id)).toEqual([['unknown', 'SEND_OUTCOME_UNKNOWN']]);
  });
});

describe('the keys of the addresses', () => {
  const ROTATED = {
    id: 'v2',
    material: Buffer.alloc(32, 9).toString('base64'),
    earlier: [{ id: 'v1', material: SEALING_KEY }],
  };

  it('keep what an earlier key sealed readable after a rotation', async () => {
    const { id, send } = await waitingSend('rotated@subcontractor.example.com');
    serverAnswer = 'accepted';
    await work(send.id, { keys: ROTATED });
    expect(await outcomeOf(id)).toEqual([['sent', null]]);
    expect(outbox.at(-1)?.to).toBe('rotated@subcontractor.example.com');
  });

  it('say so, and never fail, when no key opens a contact', async () => {
    const { contact, id, send } = await waitingSend('lost-key@subcontractor.example.com');
    await expect(work(send.id, { keys: { ...ROTATED, earlier: [] } })).rejects.toThrow();
    expect(await outcomeOf(id)).toEqual([['suppressed', 'SEND_ADDRESS_UNREADABLE']]);

    await asAdmin(`update subcontractor_contacts set sealing_key_id = 'gone' where id = $1`, [
      contact.id,
    ]);
    const listed = await call('checker', 'GET', CONTACTS);
    expect(listed.statusCode, listed.body).toBe(200);
    expect(listed.json<{ data: Contact[] }>().data.find((c) => c.id === contact.id)).toMatchObject({
      email: null,
      addressUnreadable: true,
    });
  });
});

describe('who is shown what', () => {
  it('does not show an unconfirmed address to whoever is to confirm it', async () => {
    const added = (await addContact('unseen@subcontractor.example.com')).json<Contact>();
    const forSecond = await call('manager', 'GET', CONTACTS);
    expect(forSecond.json<{ data: Contact[] }>().data.find((c) => c.id === added.id)).toMatchObject(
      { email: null, addressUnreadable: false },
    );
    expect(forSecond.body).not.toContain('unseen@');
  });

  it('erases the name of a retired contact after thirty days, and keeps what was sent', async () => {
    const { contact, id, send } = await waitingSend('forgotten@subcontractor.example.com');
    serverAnswer = 'accepted';
    await work(send.id);
    await call('checker', 'POST', `${CONTACTS}/${contact.id}/retire`, {
      version: contact.rowVersion,
    });
    const erase = () =>
      eraseRetiredContacts(fixture.database, IDS.tenantA, new Date(), new AbortController().signal);
    const nameOf = async () =>
      (
        await run<{ name: string | null; email_hash: string | null }>(
          'select name, email_hash from subcontractor_contacts where id = $1',
          [contact.id],
        )
      ).rows[0];

    await erase();
    expect((await nameOf())?.name).toBe('Site office');

    await asAdmin(
      `update subcontractor_contacts set retired_at = now() - interval '31 days' where id = $1`,
      [contact.id],
    );
    expect(await erase()).toBe(1);
    expect(await nameOf()).toEqual({ name: null, email_hash: null });
    expect(await sendsOf(id)).toMatchObject([
      { contactName: null, subcontractorName: 'Gulf Flooring', state: 'sent' },
    ]);
  });

  it('counts the sends of the company over all its projects', async () => {
    const contact = await confirmedContact('many@subcontractor.example.com');
    const { id, sheet } = await answered();
    await asAdmin(
      `insert into submittal_sends (id, tenant_id, project_id, owner_org_id, submittal_id,
         revision_id, contact_id, sent_by, status)
       select gen_random_uuid(), $1, $2, $3, gen_random_uuid(), gen_random_uuid(), $4, $5,
         'succeeded'
         from generate_series(1, 60)`,
      [IDS.tenantA, IDS.projectA2, IDS.contractor, contact.id, userOf('checker')],
    );

    const refused = await sendIt(id, contact.id, [sheet.attachmentId]);
    expect(refused.statusCode, refused.body).toBe(429);
    await asAdmin('delete from submittal_sends where project_id = $1', [IDS.projectA2]);
  });
});

describe('a person who has lost access', () => {
  it('is refused on every route of contacts and sends', async () => {
    const { contact, id, sheet } = await waitingSend('former@subcontractor.example.com');
    await run(
      `update memberships set status = 'inactive' where user_id = $1 and organisation_id = $2`,
      [userOf('manager'), IDS.contractor],
    );
    const refusals = [
      await call('manager', 'GET', CONTACTS),
      await addContact('after@subcontractor.example.com', 'manager'),
      await confirm('manager', contact, 'former@subcontractor.example.com'),
      await call('manager', 'POST', `${CONTACTS}/${contact.id}/retire`, {
        version: contact.rowVersion,
      }),
      await call('manager', 'GET', `${BASE}/submittals/${id}/sends`),
      await sendIt(id, contact.id, [sheet.attachmentId], 'manager'),
    ];
    await run(
      `update memberships set status = 'active' where user_id = $1 and organisation_id = $2`,
      [userOf('manager'), IDS.contractor],
    );

    for (const response of refusals) {
      expect([401, 403, 404], response.body).toContain(response.statusCode);
    }
  });
});

/** The next revision of a returned submittal, sent and approved by everybody. */
async function answeredAgain(id: string): Promise<void> {
  await sendNextRevision(id);
  await decide('checker', id, { outcome: 'approved' });
  await decide('resident', id, { outcome: 'approved' });
}

describe('an answer that a later one replaced', () => {
  it('is refused by the route', async () => {
    const contact = await confirmedContact('old-answer@subcontractor.example.com');
    const { id, sheet } = await answered();
    await answeredAgain(id);

    // The first revision, which was returned; the second is approved by now.
    const refused = await sendIt(id, contact.id, [sheet.attachmentId], 'checker', { asked: 1 });

    expect([refused.statusCode, code(refused)]).toEqual([422, 'ANSWER_SUPERSEDED']);
  });

  it('does not leave from the queue either', async () => {
    const { id, send } = await waitingSend('queued-old@subcontractor.example.com');
    await answeredAgain(id);
    const before = offered;
    serverAnswer = 'accepted';
    await expect(work(send.id)).rejects.toThrow();

    expect(offered).toBe(before);
    expect(await outcomeOf(id)).toEqual([['suppressed', 'SEND_ANSWER_SUPERSEDED']]);
  });
});

describe('the company of the work', () => {
  it('is the only one whose contacts are written to', async () => {
    const other = randomUUID();
    await run(
      `insert into organisations (id, tenant_id, legal_name_en, party_types)
       values ($1, $2, 'Desert Joinery', '{domestic_subcontractor}')`,
      [other, IDS.tenantA],
    );
    await run(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, status,
         access_mode)
       values ($1, $2, $3, 'domestic_subcontractor', 'active', 'record_only')`,
      [IDS.tenantA, IDS.projectA1, other],
    );
    const contact = await confirmedContact('joinery@subcontractor.example.com', other);
    const { id, sheet } = await answered();

    const refused = await sendIt(id, contact.id, [sheet.attachmentId]);

    expect([refused.statusCode, code(refused)]).toEqual([422, 'NOT_SUBCONTRACTOR_WORK']);
  });
});

describe('a mail server that stays away', () => {
  it('ends the send after the last try, and nothing replays it', async () => {
    const { id, send } = await waitingSend('gave-up@subcontractor.example.com');
    serverAnswer = 'unavailable';
    for (let attempt = 1; attempt < 8; attempt += 1) {
      await expect(work(send.id)).rejects.toThrow();
    }
    expect((await outcomeOf(id))[0]).toEqual(['waiting', 'SEND_SERVER_UNAVAILABLE']);

    await expect(work(send.id)).rejects.toThrow();
    expect(await outcomeOf(id)).toEqual([['failed', 'SEND_NEVER_REACHED']]);

    const before = offered;
    serverAnswer = 'accepted';
    await work(send.id);
    expect(offered).toBe(before);
  });

  it('does not send again what a person has meanwhile sent anew', async () => {
    const { contact, id, sheet, send } = await waitingSend('anew@subcontractor.example.com');
    serverAnswer = 'unavailable';
    await expect(work(send.id)).rejects.toThrow();
    const anew = (await sendIt(id, contact.id, [sheet.attachmentId])).json<Send>();
    serverAnswer = 'accepted';
    await work(anew.id);
    const before = offered;

    await expect(work(send.id)).rejects.toThrow();

    expect(offered).toBe(before);
    expect((await outcomeOf(id)).map(([state, why]) => [state, why])).toEqual([
      ['sent', null],
      ['suppressed', 'SEND_REPLACED'],
    ]);
  });
});

const print = async (
  id: string,
  attachmentIds: string[],
  who: Person = 'checker',
  { key, asked }: { key?: string; asked?: number } = {},
) => {
  const revisionNo = asked ?? (await read('checker', id)).revisionNo;
  return call(who, 'POST', `${BASE}/submittals/${id}/prints`, {
    body: { revisionNo, attachmentIds },
    ...(key === undefined ? {} : { key }),
  });
};

/** What the register holds of one transmittal, and who was let read it. */
async function registered(ref: string) {
  const { rows } = await run<Record<string, unknown>>(
    `select t.origin, t.purpose, t.state,
       (select count(*)::int from transmittal_items i where i.transmittal_id = t.id) as items,
       (select array_agg(r.org_id::text) from transmittal_recipients r
         where r.transmittal_id = t.id) as recipients,
       (select array_agg(r.delivered_at is not null) from transmittal_recipients r
         where r.transmittal_id = t.id) as delivered,
       (select array_agg(g.org_id::text || ' ' || g.grant_role) from record_party_grant g
         where g.record_type = 'transmittal' and g.record_id = t.id) as grants,
       (select s.content -> 'data' ->> 'method' from grt_document_render_snapshots s
         where s.record_id = t.id and s.content -> 'data' ? 'method') as method
     from transmittals t where t.ref = $1`,
    [ref],
  );
  return rows;
}

describe('the transmittal of what leaves', () => {
  it('is written with each email, numbered in its subject, and read by the sender alone', async () => {
    const contact = await confirmedContact('register@subcontractor.example.com');
    const { id, sheet, stamp } = await answered();
    const send = (
      await sendIt(id, contact.id, [stamp.attachmentId, sheet.attachmentId])
    ).json<Send>();
    const ref = send.transmittalRef ?? '';

    expect(await registered(ref)).toEqual([
      {
        origin: 'manual',
        purpose: 'for_information',
        state: 'issued',
        items: 2,
        recipients: [SUBCONTRACTOR],
        // Nothing has arrived yet: the send says what became of the email.
        delivered: [false],
        // A company with no login is listed, and is given nothing to read.
        grants: [`${IDS.contractor} originator`],
        method: 'email',
      },
    ]);
    serverAnswer = 'accepted';
    await work(send.id);
    expect(outbox.at(-1)?.subject.startsWith(`${ref} | `)).toBe(true);
  });

  it('records a hand-over on paper once, with no email', async () => {
    const { id, sheet } = await answered();
    const before = offered;
    const key = randomUUID();

    const first = await print(id, [sheet.attachmentId], 'checker', { key });
    expect(first.statusCode, first.body).toBe(201);
    const again = await print(id, [sheet.attachmentId], 'checker', { key });
    expect(again.json()).toEqual(first.json());

    const { transmittalRef } = first.json<Print>();
    expect(await registered(transmittalRef)).toMatchObject([
      { items: 1, recipients: [SUBCONTRACTOR], delivered: [true], method: 'hand' },
    ]);
    expect(await sendsOf(id)).toEqual([]);
    expect(offered).toBe(before);
    expect(await everythingWritten()).toContain('submittal.printed_for_subcontractor');
  });

  it('asks for one file of what is handed over, made after the sheet', async () => {
    const { id, sheet, stamp } = await answered();
    await realPage(sheet.attachmentId, 202);
    await realPage(stamp.attachmentId, 303);
    const printed = await print(id, [stamp.attachmentId, sheet.attachmentId]);
    expect(printed.statusCode, printed.body).toBe(201);
    const { transmittalId } = printed.json<Print>();

    const database = application().get(Database);
    const make = (template: string) => worker.run(database, template, transmittalId);

    // Before the sheet exists the pack waits: nothing is filed, and it is asked again later.
    await expect(make('send-pack')).rejects.toThrow();
    expect((await transmittal(transmittalId)).packAttachmentId).toBeNull();

    await make('transmittal');
    const { sheetAttachmentId } = await transmittal(transmittalId);
    await realPage(sheetAttachmentId ?? '', 101);
    await make('send-pack');

    const { packAttachmentId } = await transmittal(transmittalId);
    const pack = worker.storage.read(await keyOf(packAttachmentId ?? '')) ?? new Uint8Array();
    const pages = (await PDFDocument.load(pack)).getPages().map((page) => page.getWidth());
    // The transmittal sheet, then the review sheet, then the stamped document.
    expect(pages).toEqual([101, 202, 303]);
    for (const who of ['developer', 'resident'] as const) {
      const read = await call(who, 'GET', `${BASE}/attachments/${packAttachmentId ?? ''}/download`);
      expect([403, 404], who).toContain(read.statusCode);
    }

    const saved = await call(
      'checker',
      'GET',
      `${BASE}/attachments/${packAttachmentId ?? ''}/download`,
    );
    expect(saved.statusCode, saved.body).toBe(200);

    // The sheet lists the documents; only the pack holds them.
    await join('closeOut');
    const listed = await call('closeOut', 'GET', `${BASE}/transmittals/${transmittalId}`);
    expect(listed.statusCode, listed.body).toBe(200);
    expect(listed.json<TransmittalDetail>()).toMatchObject({
      sheetAttachmentId,
      packAttachmentId: null,
    });
    const download = (file: string | null) =>
      call('closeOut', 'GET', `${BASE}/attachments/${file ?? ''}/download`);
    expect((await download(sheetAttachmentId)).statusCode).toBe(200);
    expect((await download(packAttachmentId)).statusCode).toBe(404);

    // A pack the worker gave up is said to be so, and why, to those who may read it.
    const second = (await print(id, [stamp.attachmentId])).json<Print>().transmittalId;
    const failureFor = async (who: 'checker' | 'closeOut') =>
      (await call(who, 'GET', `${BASE}/transmittals/${second}`)).json<TransmittalDetail>()
        .packFailure;
    expect(await failureFor('checker')).toBeNull();
    const giveUp = (failureCode: string) =>
      run(`update grt_document_render_jobs set status = 'failed', failure_code = '${failureCode}'
            where record_id = '${second}' and template = 'send-pack'`);
    await giveUp('TOO_MANY_PAGES');
    expect(await failureFor('checker')).toBe('too_large');
    expect(await failureFor('closeOut')).toBeNull();
    await giveUp('SOURCE_GONE');
    expect(await failureFor('checker')).toBe('not_made');
  });

  it('is not written where the rules of a send do not hold', async () => {
    const early = await submittalForSubcontractor();
    const { id, sheet } = await answered();
    // Those a person's act wrote: submitting and returning write automatic ones of their own.
    const byHand = `select count(*)::int as n from transmittals where origin = 'manual'`;
    const count = async () => (await run<{ n: number }>(byHand)).rows[0]?.n;
    const before = await count();

    expect(code(await print(early, [randomUUID()]))).toBe('ANSWER_NOT_RETURNED');
    expect(code(await print(id, [randomUUID()]))).toBe('FILE_NOT_SENDABLE');
    for (const who of ['engineer', 'resident', 'developer'] as const) {
      expect((await print(id, [sheet.attachmentId], who)).statusCode, who).toBe(403);
    }
    expect((await print(id, [sheet.attachmentId], 'rival')).statusCode).toBe(404);
    await answeredAgain(id);
    expect(code(await print(id, [sheet.attachmentId], 'checker', { asked: 1 }))).toBe(
      'ANSWER_SUPERSEDED',
    );
    expect(await count()).toBe(before);
  });

  it('is_not_written_once_the_subcontractor_left_the_project', async () => {
    const contact = await confirmedContact('left@subcontractor.example.com');
    const { id, sheet } = await answered();
    const byHand = `select count(*)::int as n from transmittals where origin = 'manual'`;
    const count = async () => (await run<{ n: number }>(byHand)).rows[0]?.n;
    const before = await count();
    const leave = (status: 'removed' | 'active') =>
      run(`update participants set status = $2 where organisation_id = $1`, [
        SUBCONTRACTOR,
        status,
      ]);

    await leave('removed');
    try {
      expect(code(await print(id, [sheet.attachmentId]))).toBe('NOT_SUBCONTRACTOR_WORK');
      expect(code(await sendIt(id, contact.id, [sheet.attachmentId]))).toBe(
        'NOT_SUBCONTRACTOR_WORK',
      );
    } finally {
      await leave('active');
    }
    expect(await count()).toBe(before);
    expect(await sendsOf(id)).toEqual([]);
  });

  it('does_not_repeat_an_answer_to_who_lost_the_right_meanwhile', async () => {
    const contact = await confirmedContact('replay@subcontractor.example.com');
    const { id, sheet } = await answered();
    const keys = { print: randomUUID(), send: randomUUID() };
    // Read beforehand: the limited caller no longer sees the record.
    const asked = (await read('checker', id)).revisionNo;
    const printAgain = () => print(id, [sheet.attachmentId], 'checker', { key: keys.print, asked });
    const sendAgain = () =>
      sendIt(id, contact.id, [sheet.attachmentId], 'checker', { key: keys.send, asked });
    expect((await printAgain()).statusCode).toBe(201);
    expect((await sendAgain()).statusCode).toBe(202);

    // The right stays, and with it the route: only its reach no longer takes in this record.
    await withDisciplines('checker', ['MEP'], async () => {
      for (const again of [await printAgain(), await sendAgain()]) {
        expect(again.statusCode, again.body).toBe(403);
      }
    });
  });
});
