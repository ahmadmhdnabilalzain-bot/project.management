/**
 * The delivery log (L61-DELIV), with real sessions: the storekeeper records and receives, the
 * consultant and the client read, another contractor does not learn that a delivery exists.
 */
import {
  attachmentListSchema,
  type Delivery,
  deliveryChoicesSchema,
  deliveryListSchema,
  deliverySchema,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashState } from '../src/platform/audit/canonical-json.js';
import type { Database } from '../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type MinioFixture, startMinio } from './support/minio.js';
import { type Person, seatsOn } from './support/seats.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}`;

let fixture: MigratedPostgres;
let database: Database;
let minio: MinioFixture;
let app: StartedAuthApp;
let manager: Person;
let storekeeper: Person;
let consultant: Person;
let client: Person;
let rival: Person;
let activity: string;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

/** One sign-in per person: signing in is rate limited. */
const sessions = new Map<string, Promise<Browser>>();
function as(person: Person): Promise<Browser> {
  let session = sessions.get(person.userId);
  if (session === undefined) {
    const browser = new Browser(app);
    session = browser.signIn(person.subject).then(() => browser);
    sessions.set(person.userId, session);
  }
  return session;
}

const unlimited = (person: Person, role: string) =>
  run(
    `update project_member_roles set role_key = $2,
       abac_conditions = '{"disciplines":"all","locations":"all"}' where project_member_id in
       (select id from project_members where user_id = $1)`,
    [person.userId, role],
  );

async function company(partyType: string, role: string): Promise<Person> {
  const person = await seatsOn(run, TENANT).seat(PROJECT);
  await run(`update organisations set party_types = array[$2]::text[] where id = $1`, [
    person.organisationId,
    partyType,
  ]);
  await run(`update participants set party_type = $2 where id = $1`, [
    person.participantId,
    partyType,
  ]);
  await unlimited(person, role);
  return person;
}

/** A company of the project that is a record only: nobody of it signs in (L-061). */
async function onRecord(partyType = 'domestic_subcontractor'): Promise<string> {
  const organisation = randomUUID();
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'Sub', array[$3]::text[])`,
    [organisation, TENANT, partyType],
  );
  await run(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status,
       access_mode) values ($1, $2, $3, $4, 'active', 'record_only')`,
    [TENANT, PROJECT, organisation, partyType],
  );
  return organisation;
}

async function send(
  person: Person,
  method: 'POST' | 'PUT',
  url: string,
  body: object,
  version?: number,
) {
  const headers = {
    'x-pm-csrf': '1',
    origin: ORIGIN,
    'idempotency-key': `"${randomUUID()}"`,
    ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
  };
  return (await as(person)).request(method, `${BASE}${url}`, headers, undefined, body);
}

const get = async (person: Person, url: string) => (await as(person)).request('GET', BASE + url);

const note = (extra: object = {}) => ({
  supplierName: 'Gulf Steel',
  wbsNodeId: activity,
  expectedOn: '2099-03-01',
  lines: [{ description: 'Rebar 16 mm', uom: 'kg', expectedQty: 1000 }],
  ...extra,
});

async function record(body: object = note(), who: Person = storekeeper): Promise<Delivery> {
  const response = await send(who, 'POST', '/deliveries', body);
  expect(response.statusCode, response.body).toBe(201);
  return deliverySchema.strict().parse(response.json());
}

async function read(person: Person, id: string): Promise<Delivery> {
  const response = await get(person, `/deliveries/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return deliverySchema.strict().parse(response.json());
}

/** The photo of the note, as the scanner leaves it once it has passed. */
const attachNote = (delivery: Delivery, status = 'clean') =>
  run(
    `insert into attachments (tenant_id, project_id, record_type, record_id, uploaded_by,
       original_filename, declared_content_type, size_bytes, status, storage_key)
     values ($1, $2, 'delivery', $3, $4, 'note.jpg', 'image/jpeg', 100, $5, $6)`,
    [
      TENANT,
      PROJECT,
      delivery.id,
      storekeeper.userId,
      status,
      `t/${TENANT}/${PROJECT}/stored/${randomUUID()}`,
    ],
  );

const waitingOnLocks = async () => {
  const { rows } = await run(
    `select count(*)::int as n from pg_stat_activity where wait_event_type = 'Lock'`,
  );
  return (rows[0] as { n: number }).n;
};

const arrived = (delivery: Delivery, qty = 1000) => ({
  lines: delivery.lines.map((line) => ({ lineId: line.id, receivedQty: qty })),
});

const receive = (delivery: Delivery, body: object, who: Person = storekeeper) =>
  send(who, 'POST', `/deliveries/${delivery.id}/receive`, body, delivery.rowVersion);

const code = (response: { body: string }) => (JSON.parse(response.body) as { code: string }).code;

async function node(
  parent: string | null,
  type: string,
  code: string,
  path: string,
  depth: number,
): Promise<string> {
  const { rows } = await run(
    `insert into wbs_nodes (tenant_id, project_id, parent_id, node_type, code, name_en, path,
       depth, created_by, updated_by)
     values ($1, $2, $3, $4, $5, $5, $6, $7, $8, $8) returning id`,
    [TENANT, PROJECT, parent, type, code, path, depth, manager.userId],
  );
  return (rows[0] as { id: string }).id;
}

/** An approved material submittal of the contractor, held by it. */
async function approvedSubmittal(holder: Person): Promise<string> {
  const id = randomUUID();
  const revision = randomUUID();
  const by = [TENANT, PROJECT, holder.organisationId, holder.userId];
  // One transaction: the database asks at its end that a record has its originator grant.
  const connection = await fixture.adminPool.connect();
  try {
    await connection.query('begin');
    await connection.query(
      `insert into submittals (tenant_id, project_id, owner_org_id, created_by, updated_by, id, kind,
         ref, handler_user_id) values ($1, $2, $3, $4, $4, $5, 'mas', 'SUB-0001', $4)`,
      [...by, id],
    );
    await connection.query(
      `insert into submittal_revisions (tenant_id, project_id, owner_org_id, created_by, updated_by,
         id, submittal_id, revision_no, state, title_en)
       values ($1, $2, $3, $4, $4, $5, $6, 1, 'approved', 'Rebar')`,
      [...by, revision, id],
    );
    for (const [type, subject] of [
      ['submittal', id],
      ['submittal_revision', revision],
    ]) {
      await connection.query(
        `insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id,
           grant_role, granted_by_org_id) values ($1, $2, $3, $4, $5, 'originator', $5)`,
        [TENANT, PROJECT, type, subject, holder.organisationId],
      );
    }
    await connection.query('commit');
  } finally {
    // Destroyed, so a transaction that failed half-way does not go back to the pool.
    connection.release(true);
  }
  return id;
}

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'On site', 'contract',
       gen_random_uuid())`,
    [TENANT, PROJECT],
  );
  manager = await company('main_contractor', 'project_manager');
  storekeeper = await seatsOn(run, TENANT).colleague(PROJECT, manager, 'storekeeper');
  await unlimited(storekeeper, 'storekeeper');
  consultant = await company('lead_consultant', 'resident_engineer');
  client = await company('developer', 'project_director');
  rival = await company('enabling_contractor', 'project_manager');
  minio = await startMinio('pm-delivery-files');
  app = await startAuthApp(
    {
      S3_ENDPOINT: minio.config.endpoint ?? '',
      S3_REGION: minio.config.region,
      S3_BUCKET: minio.config.bucket,
      S3_ACCESS_KEY_ID: minio.config.accessKeyId,
      S3_SECRET_ACCESS_KEY: minio.config.secretAccessKey,
      S3_UPLOAD_ACCESS_KEY_ID: minio.config.upload.accessKeyId,
      S3_UPLOAD_SECRET_ACCESS_KEY: minio.config.upload.secretAccessKey,
      S3_FORCE_PATH_STYLE: 'true',
    },
    undefined,
    database,
  );
  const root = await node(null, 'project', 'P', '/P', 0);
  activity = await node(root, 'package', 'W1', '/P/W1', 1);
});

afterAll(async () => {
  await closeAuthApps();
  await minio.stop();
  await fixture.stop();
});

describe('a delivery', () => {
  it('is recorded, numbered and then received with a photo of its note', async () => {
    const made = await record(note({ deliveryNoteNo: 'DN-9', poRef: 'PO-7' }));
    expect(made.ref).toContain('DEL');
    expect(made).toMatchObject({ status: 'expected', late: false, canEdit: true });
    expect(made.lines[0]).toMatchObject({ state: 'expected', material: null, receivedQty: null });

    const bare = await receive(made, arrived(made));
    expect([bare.statusCode, code(bare)]).toEqual([422, 'DELIVERY_NOTE_REQUIRED']);
    await attachNote(made, 'quarantined');
    expect(code(await receive(made, arrived(made)))).toBe('DELIVERY_NOTE_REQUIRED');

    await attachNote(made);
    const response = await receive(made, arrived(made, 1051));
    expect(response.statusCode, response.body).toBe(200);
    const got = await read(storekeeper, made.id);
    expect(got).toMatchObject({ status: 'received', canEdit: false });
    expect(got.receivedOn).not.toBeNull();
    expect(got.lines[0]).toMatchObject({
      state: 'received',
      receivedQty: 1051,
      overDelivered: true,
    });
    expect(code(await receive(got, arrived(got)))).toBe('DELIVERY_NOT_EXPECTED');
    const { rows } = await run(
      `select action from audit_event where record_id = $1 order by action`,
      [made.id],
    );
    expect(rows.map((row) => (row as { action: string }).action)).toEqual([
      'delivery.created',
      'delivery.received',
    ]);
  });

  it('takes a receipt only for all of its lines, each once', async () => {
    const line = { description: 'Cement', uom: 'bag', expectedQty: 10 };
    const made = await record(note({ lines: [line, line] }));
    await attachNote(made);
    const [first, second] = arrived(made).lines;
    const unknown = { lineId: randomUUID(), receivedQty: 1 };
    for (const lines of [
      [first],
      [first, first],
      [first, second, first],
      [first, second, unknown],
    ]) {
      expect(code(await receive(made, { lines }))).toBe('DELIVERY_LINES_MISMATCH');
    }
    expect((await read(storekeeper, made.id)).status).toBe('expected');
  });

  it('is changed and cancelled while expected, at the version that was read', async () => {
    const made = await record();
    const url = `/deliveries/${made.id}`;
    const changed = await send(
      storekeeper,
      'PUT',
      url,
      note({ supplierName: 'Emirates Steel' }),
      made.rowVersion,
    );
    expect(changed.statusCode, changed.body).toBe(200);
    const stale = await send(storekeeper, 'PUT', url, note(), made.rowVersion);
    expect([stale.statusCode, code(stale)]).toEqual([409, 'STALE_VERSION']);

    const now = await read(storekeeper, made.id);
    const cancelled = await send(
      storekeeper,
      'POST',
      `${url}/cancel`,
      { reason: 'Order withdrawn' },
      now.rowVersion,
    );
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    const done = await read(storekeeper, made.id);
    expect(done).toMatchObject({ status: 'cancelled', cancelReason: 'Order withdrawn' });
    expect(done.lines[0]?.state).toBe('cancelled');
  });

  it('is read and never changed by the consultant and the client', async () => {
    const made = await record();
    for (const who of [consultant, client]) {
      expect((await read(who, made.id)).canEdit).toBe(false);
      expect((await send(who, 'POST', '/deliveries', note())).statusCode).toBe(403);
      const url = `/deliveries/${made.id}/cancel`;
      const refused = await send(who, 'POST', url, { reason: 'No' }, made.rowVersion);
      expect(refused.statusCode, refused.body).toBe(403);
    }
  });

  it('does not exist for another contractor, in the list or by its id', async () => {
    const made = await record();
    expect((await get(rival, `/deliveries/${made.id}`)).statusCode).toBe(404);
    const cancel = `/deliveries/${made.id}/cancel`;
    const refused = await send(rival, 'POST', cancel, { reason: 'No' }, made.rowVersion);
    expect(refused.statusCode, refused.body).toBe(404);
    const list = deliveryListSchema.parse((await get(rival, '/deliveries')).json());
    expect(list.items).toEqual([]);
    const theirs = await record(note(), rival);
    expect((await read(consultant, theirs.id)).holderOrgId).toBe(rival.organisationId);
    expect((await get(storekeeper, `/deliveries/${theirs.id}`)).statusCode).toBe(404);
  });

  it('is late by the calendar, and listed as such', async () => {
    const made = await record(note({ expectedOn: '2020-01-01' }));
    expect(made.late).toBe(true);
    const late = deliveryListSchema.parse((await get(consultant, '/deliveries?late=true')).json());
    expect(late.items.map((one) => one.id)).toEqual([made.id]);
    const rest = deliveryListSchema.parse((await get(consultant, '/deliveries?late=false')).json());
    expect(rest.items.map((one) => one.id)).not.toContain(made.id);
  });

  it('may hold the goods of a company on record, and of no other', async () => {
    const holder = await onRecord();
    const supplier = await onRecord('supplier');
    const made = await record(note({ holderOrgId: holder }));
    expect(made.holderOrgId).toBe(holder);
    const other = note({ holderOrgId: rival.organisationId });
    const refused = await send(storekeeper, 'POST', '/deliveries', other);
    expect([refused.statusCode, code(refused)]).toEqual([422, 'REFERENCE_INVALID']);
    const choices = deliveryChoicesSchema.parse(
      (await get(storekeeper, '/delivery-choices')).json(),
    );
    expect(choices.holders.map((one) => one.orgId)).toEqual(
      expect.arrayContaining([holder, supplier]),
    );
    expect(choices.workPackages.map((one) => one.id)).toEqual([activity]);
  });

  it('refuses an amount in its text and a material it cannot pick', async () => {
    const priced = note({ supplierName: 'Steel for AED 500' });
    expect(code(await send(storekeeper, 'POST', '/deliveries', priced))).toBe('MONEY_IN_TEXT');
    const unknown = note({
      lines: [
        { description: 'Tile', uom: 'm2', expectedQty: 1, materialSubmittalId: randomUUID() },
      ],
    });
    expect(code(await send(storekeeper, 'POST', '/deliveries', unknown))).toBe('REFERENCE_INVALID');
  });

  it.each([
    ['poRef', { poRef: 'AED 500' }],
    ['deliveryNoteNo', { deliveryNoteNo: 'AED 500' }],
    ['a description', { lines: [{ description: 'AED 500', uom: 'kg', expectedQty: 1 }] }],
    ['a unit', { lines: [{ description: 'Rebar', uom: 'AED 500', expectedQty: 1 }] }],
  ])('refuses an amount in %s', async (_field, extra) => {
    expect(code(await send(storekeeper, 'POST', '/deliveries', note(extra)))).toBe('MONEY_IN_TEXT');
  });

  it('lets no company but the main contractor record the goods of one on record', async () => {
    const holder = await onRecord();
    const offered = deliveryChoicesSchema.parse((await get(rival, '/delivery-choices')).json());
    expect(offered.holders).toEqual([]);
    const refused = await send(rival, 'POST', '/deliveries', note({ holderOrgId: holder }));
    expect([refused.statusCode, code(refused)]).toEqual([422, 'REFERENCE_INVALID']);
  });

  it('is not shown to a consultant that supervises nothing', async () => {
    const made = await record();
    const designer = await company('mep_consultant', 'resident_engineer');
    expect((await get(designer, `/deliveries/${made.id}`)).statusCode).toBe(404);
    const list = deliveryListSchema.parse((await get(designer, '/deliveries')).json());
    expect(list.items).toEqual([]);
  });

  it('refuses an amount in a batch number and in the reason of a cancellation', async () => {
    const made = await record();
    await attachNote(made);
    const [line] = arrived(made).lines;
    const priced = { lines: [{ ...line, batchNo: 'AED 500' }] };
    expect(code(await receive(made, priced))).toBe('MONEY_IN_TEXT');
    const url = `/deliveries/${made.id}/cancel`;
    const reason = { reason: 'Refund of AED 500' };
    const refused = await send(storekeeper, 'POST', url, reason, made.rowVersion);
    expect(code(refused)).toBe('MONEY_IN_TEXT');
  });

  it('names an approved material, and shows it only to who may view the submittal', async () => {
    const submittal = await approvedSubmittal(manager);
    const choices = deliveryChoicesSchema.parse(
      (await get(storekeeper, '/delivery-choices')).json(),
    );
    expect(choices.materialSubmittals.map((one) => one.id)).toEqual([submittal]);
    const line = { description: 'Rebar', uom: 'kg', expectedQty: 5 };
    const made = await record(note({ lines: [{ ...line, materialSubmittalId: submittal }] }));
    expect(made.unlinkedCount).toBe(0);
    expect(made.lines[0]?.material?.submittal).toMatchObject({ id: submittal, ref: 'SUB-0001' });
    // The submittal is shared with the consultant and the client only when it is sent to them.
    for (const who of [consultant, client]) {
      expect((await read(who, made.id)).lines[0]?.material).toEqual({ submittal: null });
    }
    const theirs = note({ lines: [{ ...line, materialSubmittalId: submittal }] });
    expect(code(await send(rival, 'POST', '/deliveries', theirs))).toBe('REFERENCE_INVALID');
  });

  it('keeps a link on a change that its editor cannot pick again', async () => {
    const made = await record();
    const other = await record();
    // A link made earlier, to a submittal that is no longer offered or not this editor's to view.
    const hidden = randomUUID();
    await run('update delivery_lines set material_submittal_id = $2 where delivery_id = $1', [
      made.id,
      hidden,
    ]);
    const line = { description: 'Rebar 16 mm', uom: 'kg', expectedQty: 900 };
    const put = (extra: object, version: number) =>
      send(
        storekeeper,
        'PUT',
        `/deliveries/${made.id}`,
        note({ lines: [{ ...line, ...extra }] }),
        version,
      );

    const theirs = await put({ keepMaterialOf: other.lines[0]?.id }, made.rowVersion);
    expect(code(theirs)).toBe('REFERENCE_INVALID');
    const both = await put(
      { keepMaterialOf: made.lines[0]?.id, materialSubmittalId: hidden },
      made.rowVersion,
    );
    expect(both.statusCode).toBe(400);

    const kept = await put({ keepMaterialOf: made.lines[0]?.id }, made.rowVersion);
    expect(kept.statusCode, kept.body).toBe(200);
    const after = await read(storekeeper, made.id);
    expect(after.lines[0]).toMatchObject({ expectedQty: 900, material: { submittal: null } });
    expect(after.unlinkedCount).toBe(0);

    const dropped = await put({}, after.rowVersion);
    expect(dropped.statusCode, dropped.body).toBe(200);
    expect((await read(storekeeper, made.id)).unlinkedCount).toBe(1);
  });

  it('gives its files to those who read it, and to no other contractor', async () => {
    const made = await record();
    await attachNote(made);
    const list = `/attachments?recordType=delivery&recordId=${made.id}`;
    const seen = await get(storekeeper, list);
    expect(seen.statusCode, seen.body).toBe(200);
    const [file] = attachmentListSchema.parse(seen.json()).items;
    const download = `/attachments/${String(file?.id)}/download`;
    for (const reader of [storekeeper, consultant, client]) {
      const link = await get(reader, download);
      expect(link.statusCode, link.body).toBe(200);
    }
    for (const url of [list, download]) {
      const refused = await get(rival, url);
      expect(refused.statusCode, refused.body).toBe(404);
    }
  });

  it('lets only one of two changes made at the same time go through', async () => {
    const made = await record();
    const cancel = (reason: string) =>
      send(storekeeper, 'POST', `/deliveries/${made.id}/cancel`, { reason }, made.rowVersion);
    await as(storekeeper);
    const holding = await fixture.adminPool.connect();
    try {
      await holding.query('begin');
      await holding.query('select id from deliveries where id = $1 for update', [made.id]);
      const both = [cancel('Ordered twice.'), cancel('Supplier withdrew.')];
      await expect.poll(waitingOnLocks, { timeout: 10_000 }).toBe(2);
      await holding.query('commit');
      const answers = await Promise.all(both);
      expect(answers.map((one) => one.statusCode).sort()).toEqual([200, 409]);
    } finally {
      // Destroyed, so a transaction that failed half-way does not go back to the pool.
      holding.release(true);
    }
  });

  it('may change only the columns that a change, a receipt or a cancellation writes', async () => {
    const { rows } = await run(
      `select table_name, string_agg(column_name, ',' order by column_name) as columns
       from information_schema.column_privileges
       where grantee = 'pm_app' and privilege_type = 'UPDATE'
         and table_name in ('deliveries', 'delivery_lines')
       group by table_name order by table_name`,
    );
    expect(rows).toEqual([
      {
        table_name: 'deliveries',
        columns:
          'cancel_reason,delivery_note_no,expected_on,holder_org_id,po_ref,received_on,' +
          'row_version,status,supplier_name,updated_at,updated_by,wbs_node_id',
      },
      {
        table_name: 'delivery_lines',
        columns:
          'batch_no,disposition,disposition_reason,inspection_id,material_submittal_id,' +
          'quarantined_at,received_qty,state',
      },
    ]);
  });

  it('records in the audit what was received', async () => {
    const made = await record();
    await attachNote(made);
    expect((await receive(made, arrived(made, 980))).statusCode).toBe(200);
    // The audit keeps a hash of what was written, so the expected content is hashed the same way.
    const { rows } = await run(
      `select after_hash from audit_event where record_id = $1 and action = 'delivery.received'`,
      [made.id],
    );
    expect((rows[0] as { after_hash: string }).after_hash).toBe(
      hashState({ lines: [{ lineId: made.lines[0]?.id, receivedQty: 980 }] }),
    );
  });

  it('holds goods for a contractor or a supplier only, whoever else is on record', async () => {
    const holder = await onRecord('authority');
    const choices = deliveryChoicesSchema.parse(
      (await get(storekeeper, '/delivery-choices')).json(),
    );
    expect(choices.holders.map((one) => one.orgId)).not.toContain(holder);
    const refused = await send(storekeeper, 'POST', '/deliveries', note({ holderOrgId: holder }));
    expect(code(refused)).toBe('REFERENCE_INVALID');
  });

  it('stays editable when a material it names is no longer one to pick', async () => {
    const made = await record();
    const lapsed = randomUUID();
    await run('update delivery_lines set material_submittal_id = $2 where delivery_id = $1', [
      made.id,
      lapsed,
    ]);
    const line = { description: 'Rebar 16 mm', uom: 'kg', expectedQty: 900 };
    const changed = await send(
      storekeeper,
      'PUT',
      `/deliveries/${made.id}`,
      note({ lines: [{ ...line, materialSubmittalId: lapsed }] }),
      made.rowVersion,
    );
    expect(changed.statusCode, changed.body).toBe(200);
  });

  it('is narrowed by the company that holds it, by work and by expected day', async () => {
    const zone = await node(activity, 'activity', 'Z1', '/P/W1/Z1', 2);
    const { rows } = await run('select parent_id as id from wbs_nodes where id = $1', [activity]);
    const other = await node((rows[0] as { id: string }).id, 'package', 'W2', '/P/W2', 1);
    const deep = await record(note({ wbsNodeId: zone, expectedOn: '2031-05-10' }));
    const elsewhere = await record(note({ wbsNodeId: other, expectedOn: '2031-05-20' }));
    const ids = async (query: string) => {
      const response = await get(consultant, `/deliveries?limit=100&${query}`);
      expect(response.statusCode, response.body).toBe(200);
      return deliveryListSchema.parse(response.json()).items.map((one) => one.id);
    };
    const window = 'from=2031-05-01&to=2031-05-31';
    expect((await ids(window)).sort()).toEqual([deep.id, elsewhere.id].sort());
    expect(await ids('from=2031-05-11&to=2031-05-20')).toEqual([elsewhere.id]);
    expect(await ids('from=2031-05-10&to=2031-05-10')).toEqual([deep.id]);
    // A package holds what stands on the work under it, and nothing beside it.
    expect(await ids(`${window}&packageId=${activity}`)).toEqual([deep.id]);
    expect(await ids(`${window}&packageId=${randomUUID()}`)).toEqual([]);
    expect(await ids(`${window}&holderOrgId=${deep.holderOrgId}`)).toHaveLength(2);
    expect(await ids(`${window}&holderOrgId=${randomUUID()}`)).toEqual([]);
    expect(await ids(`${window}&approvalState=unlinked`)).toHaveLength(2);
    expect(await ids(`${window}&approvalState=linked`)).toEqual([]);
    expect((await get(consultant, '/deliveries?from=31-05-2031')).statusCode).toBe(400);

    const offered = async (person: Person) =>
      deliveryChoicesSchema.parse((await get(person, '/delivery-choices')).json()).register;
    const seen = await offered(consultant);
    expect(seen.holders.map((one) => one.orgId)).toContain(deep.holderOrgId);
    expect(seen.workPackages.map((one) => one.id)).toEqual(
      expect.arrayContaining([activity, zone, other]),
    );
    // Another contractor is offered nothing of the first one's, and finds nothing by its ids.
    const theirOptions = await offered(rival);
    expect(theirOptions.holders.map((one) => one.orgId)).not.toContain(deep.holderOrgId);
    expect(theirOptions.workPackages.map((one) => one.id)).not.toContain(zone);
    const theirs = await get(
      rival,
      `/deliveries?holderOrgId=${deep.holderOrgId}&packageId=${zone}`,
    );
    expect(deliveryListSchema.parse(theirs.json()).items).toEqual([]);
  });
});
