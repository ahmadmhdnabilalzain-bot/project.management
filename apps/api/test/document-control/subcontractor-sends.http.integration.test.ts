/**
 * The consultant's answer sent on to a subcontractor by email, with the real application: who may
 * add and confirm an address, what may be sent and when, and that the worker hands it over once.
 * The mail server and the file store are fakes; no address is real.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { Contact, Send, SubmittalDetail } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ContactAddresses } from '../../src/modules/document-control/sends/contact-address.js';
import {
  deferredMail,
  submittalSendConsumer,
} from '../../src/modules/document-control/sends/send.consumer.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import type { EmailMessage, EmailOutcome } from '../../src/platform/email/email-transport.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { recordingLogger, signedEnvelopeFor } from '../events/support.js';
import { IDS } from '../grants/grants-fixture.js';
import {
  BASE,
  call,
  COMMENT,
  completeAndSend,
  decide,
  deliver,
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
const outbox: EmailMessage[] = [];
let serverAnswer: EmailOutcome = 'accepted';
const keys = new InMemoryEventKeys();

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

const code = (response: { json: <T>() => T }) => response.json<{ code: string }>().code;

async function addContact(email: string, who: Person = 'checker') {
  return call(who, 'POST', CONTACTS, {
    body: { subcontractorOrganisationId: SUBCONTRACTOR, name: 'Site office', email },
  });
}

const confirm = (who: Person, contact: Contact, email: string) =>
  call(who, 'POST', `${CONTACTS}/${contact.id}/confirm`, {
    body: { email },
    version: contact.rowVersion,
  });

async function confirmedContact(email: string): Promise<Contact> {
  const added = await addContact(email);
  expect(added.statusCode, added.body).toBe(201);
  await stepUp('manager');
  const response = await confirm('manager', added.json<Contact>(), email);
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
) {
  const { revisionNo } = await read('checker', id);
  return call(who, 'POST', `${BASE}/submittals/${id}/sends`, {
    body: { revisionNo, contactId, attachmentIds, note: 'Please revise before Sunday.' },
  });
}

const sendsOf = async (id: string) =>
  (await call('checker', 'GET', `${BASE}/submittals/${id}/sends`)).json<{ data: Send[] }>().data;

/** Runs the worker's consumer over the event of one send, as the relay would deliver it. */
async function work(sendId: string): Promise<void> {
  const mail = deferredMail();
  mail.bind({
    addresses: new ContactAddresses({ id: 'v1', material: SEALING_KEY }),
    transport: {
      send: async (message) => {
        if (serverAnswer === 'accepted') outbox.push(message);
        return serverAnswer;
      },
    },
  });
  const consumer = submittalSendConsumer({
    mail,
    storage: {
      readBytes: async (key) => {
        const bytes = stored.get(key);
        if (bytes === undefined) throw new Error(`Nothing stored at ${key}`);
        return Buffer.from(bytes);
      },
    },
    audit: new AuditWriter(),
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
