import { randomUUID } from 'node:crypto';
import type { Muster } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import type { AttendanceImportList } from '../src/modules/attendance-imports/import.contract.js';
import { AttendanceImportService } from '../src/modules/attendance-imports/import.service.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InMemoryObjectStorage, ObjectStorage } from '../src/platform/storage/index.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { whileHeld } from './support/lock-race.js';
import { type Person, seatsOn } from './support/seats.js';

/** A terminal's file through real sign-ins: taken in by one person, decided by another. */
let fixture: MigratedPostgres;
let app: StartedAuthApp;
let people: ReturnType<typeof seatsOn>;
let manager: Person;
let typist: Person;
let security: Person;
let consultant: Person;
let client: Person;
let otherContractor: Person;

const storage = new InMemoryObjectStorage();
const TENANT = randomUUID();
const PROJECT = randomUUID();
const LOCATION = randomUUID();
const DEVICE = randomUUID();
const WORKER = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}/attendance`;
const IMPORTS = `${BASE}/imports`;

const MAPPING = {
  columns: { person: 'Badge', record: 'No', time: 'Punch', direction: 'Way' },
  timeFormat: 'day-month-year',
  timeZone: 'Asia/Dubai',
  directionValues: { in: 'IN', out: 'OUT' },
} as const;

const file = (...rows: string[]) => ['No,Badge,Punch,Way', ...rows].join('\n');

const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name) values ($1, $2, 'Tower')`, [
    PROJECT,
    TENANT,
  ]);
  people = seatsOn(run, TENANT);
  app = await startAuthApp({}, undefined, fixture.createAppDatabase(4), [], (builder) => {
    builder.overrideProvider(ObjectStorage).useValue(storage);
  });
  manager = await people.seat(PROJECT);
  typist = await people.colleague(PROJECT, manager, 'timekeeper_hr');
  security = await people.colleague(PROJECT, manager, 'security_supervisor');
  consultant = await people.seat(PROJECT, { partyType: 'lead_consultant' });
  client = await people.seat(PROJECT, { partyType: 'developer', role: 'client_representative' });
  otherContractor = await people.seat(PROJECT);
  await run(
    `insert into location_nodes (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
     values ($1, $2, $3, 'plot', 'GATE', 'Gate', '/GATE', 0, $4, $4)`,
    [LOCATION, TENANT, PROJECT, manager.userId],
  );
  await run(
    `insert into attendance_devices (id, tenant_id, project_id, location_id, kind, status, name,
       owner_org_id, client_id, enrol_fingerprint, enrolled_by, approved_by, approved_at)
     values ($1, $2, $3, $4, 'turnstile', 'active', 'Gate', $5, $6, 'x', $7, $8, now())`,
    [
      DEVICE,
      TENANT,
      PROJECT,
      LOCATION,
      manager.organisationId,
      randomUUID(),
      security.userId,
      manager.userId,
    ],
  );
  await run(
    `insert into worker (id, tenant_id, owner_org_id, employer_org_id, full_name)
     values ($1, $2, $3, $3, 'Synthetic Person')`,
    [WORKER, TENANT, manager.organisationId],
  );
  await run(
    `insert into trade (id, tenant_id, code, name_en, name_ar) values (gen_random_uuid(), $1, 'mason', 'Mason', 'بنّاء')
     on conflict do nothing`,
    [TENANT],
  );
  await run(
    `insert into project_person (tenant_id, project_id, owner_org_id, employer_org_id, worker_id,
       trade_id, from_date, status)
     select $1, $2, $3, $3, $4, t.id, '2020-01-01', 'active' from trade t where t.tenant_id = $1 limit 1`,
    [TENANT, PROJECT, manager.organisationId, WORKER],
  );
}, 120_000);

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

async function signedIn(person: Person): Promise<Browser> {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return browser;
}

const headers = () => ({
  'x-pm-csrf': '1',
  origin: ORIGIN,
  'idempotency-key': `"${randomUUID()}"`,
});

/** Another gate of the manager's company, in the state asked for. */
async function gate(status: string): Promise<string> {
  const id = randomUUID();
  await run(
    `insert into attendance_devices (id, tenant_id, project_id, location_id, kind, status, name,
       owner_org_id, client_id, enrol_fingerprint, enrolled_by, approved_by, approved_at,
       suspended_at, suspend_reason, suspended_by, revoked_at, revoke_reason, revoked_by)
     values ($1, $2, $3, $4, 'turnstile', $5::text, $6, $7, $8, 'x', $9, $10, now(),
       case when $5::text = 'suspended' then now() end,
       case when $5::text = 'suspended' then 'faulty' end,
       case when $5::text = 'suspended' then $10::uuid end,
       case when $5::text = 'revoked' then now() end,
       case when $5::text = 'revoked' then 'lost' end,
       case when $5::text = 'revoked' then $10::uuid end)`,
    [
      id,
      TENANT,
      PROJECT,
      LOCATION,
      status,
      `Gate ${id}`,
      manager.organisationId,
      randomUUID(),
      security.userId,
      manager.userId,
    ],
  );
  return id;
}

async function setMapping(browser: Browser, device: string = DEVICE): Promise<string> {
  const response = await browser.request(
    'PUT',
    `${BASE}/devices/${device}/column-mapping`,
    headers(),
    undefined,
    MAPPING,
  );
  expect(response.statusCode, response.body).toBe(200);
  return response.json<{ id: string }>().id;
}

const upload = (browser: Browser, mappingId: string, text: string, device: string = DEVICE) =>
  browser.request(
    'POST',
    `${IMPORTS}?deviceId=${device}&columnMappingId=${mappingId}`,
    { ...headers(), 'content-type': 'text/csv' },
    undefined,
    Buffer.from(text),
  );

const decide = (browser: Browser, id: string, action: 'cosign' | 'reject') =>
  browser.request('POST', `${IMPORTS}/${id}/${action}`, headers());

/** A punch some minutes ago, written as the terminal writes it, on the Dubai clock. */
const punchedAgo = (minutes: number) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dubai',
    dateStyle: 'short',
    timeStyle: 'short',
    hourCycle: 'h23',
  })
    .format(new Date(Date.now() - minutes * 60_000))
    .replace(',', '');

const onEmergencyList = async () => {
  const response = await (await signedIn(manager)).request('GET', `${BASE}/muster`);
  expect(response.statusCode, response.body).toBe(200);
  const lists = response.json<Muster>();
  return [...lists.accountedFor, ...lists.lowAssurance, ...lists.unconfirmed].map(
    (entry) => entry.person?.workerId,
  );
};

/** The events of one file, in the order of its rows’ times. */
const eventsOf = async (importId: string) =>
  (
    await fixture.adminPool.query<{ verification: string; reason: string | null; seq: string }>(
      `select e.verification, e.unverified_reason as reason
         from attendance_event e
         join attendance_ingest g on g.tenant_id = e.tenant_id and g.device_id = e.device_id
          and g.device_seq = e.device_seq
        where e.tenant_id = $1 and g.import_id = $2 order by g.device_time`,
      [TENANT, importId],
    )
  ).rows;

describe('importing a terminal’s file', () => {
  it('counts the known rows only after a second person approves', async () => {
    const admin = await signedIn(security);
    const mappingId = await setMapping(admin);
    const map = await admin.request(
      'PUT',
      `${BASE}/devices/${DEVICE}/worker-map`,
      headers(),
      undefined,
      { entries: [{ externalPersonId: 'B-1', workerId: WORKER }] },
    );
    expect(map.statusCode, map.body).toBe(200);

    const uploaded = await upload(
      await signedIn(typist),
      mappingId,
      file('1,B-1,02/03/2026 07:00,IN', '2,B-9,02/03/2026 07:01,IN'),
    );

    expect(uploaded.statusCode, uploaded.body).toBe(201);
    expect(uploaded.json()).toMatchObject({
      status: 'pending_cosign',
      rowCount: 2,
      unknownPeople: 1,
      uploadedByCaller: true,
    });
    const { id } = uploaded.json<{ id: string }>();
    expect(await eventsOf(id)).toEqual([
      { verification: 'unverified', reason: 'IMPORT_PENDING_COSIGN' },
      { verification: 'unverified', reason: 'WORKER_UNMAPPED' },
    ]);
    // The scanned copy is gone.
    expect((await storage.list({ prefix: 'pending/', limit: 10 })).objects).toEqual([]);

    // Numbers of their own: a device's signed counter, which is positive, is untouched.
    const taken = await fixture.adminPool.query<{ seq: string }>(
      `select device_seq as seq from attendance_ingest where import_id = $1`,
      [id],
    );
    expect(taken.rows.every((row) => Number(row.seq) < 0)).toBe(true);

    const approver = await signedIn(manager);
    const approved = await decide(approver, id, 'cosign');
    const again = await decide(approver, id, 'cosign');

    expect(approved.statusCode, approved.body).toBe(200);
    expect(approved.json()).toMatchObject({ status: 'approved', uploadedByCaller: false });
    expect(again.statusCode, again.body).toBe(409);
    expect(await eventsOf(id)).toEqual([
      { verification: 'verified', reason: null },
      { verification: 'unverified', reason: 'WORKER_UNMAPPED' },
    ]);
  });

  it('lets no one outside the upload role send a file', async () => {
    const mappingId = await setMapping(await signedIn(security));

    const response = await upload(
      await signedIn(manager),
      mappingId,
      file('11,B-1,03/03/2026 07:00,IN'),
    );

    expect(response.statusCode, response.body).toBe(403);
  });

  // No built role may both upload and approve, so the database is asked directly: it is the last
  // word for a company whose own roles hold both.
  it('refuses the uploader and an outsider in the database itself', async () => {
    const mappingId = await setMapping(await signedIn(security));
    const uploaded = await upload(
      await signedIn(typist),
      mappingId,
      file('12,B-1,03/03/2026 07:00,IN'),
    );
    const { id } = uploaded.json<{ id: string }>();
    const database = fixture.createAppDatabase(2);
    const decideAs = (userId: string) =>
      database.withScope(
        { tenantId: TENANT, projectId: PROJECT, partyOrgId: manager.organisationId },
        (tx) =>
          tx.execute(
            sql`select pm_grants.decide_attendance_import(${id}::uuid, 'approved', ${userId}::uuid)`,
          ),
      );
    const write = () =>
      database.withScope(
        { tenantId: TENANT, projectId: PROJECT, partyOrgId: manager.organisationId },
        (tx) => tx.execute(sql`update attendance_import set status = 'approved' where id = ${id}`),
      );

    await expect(decideAs(typist.userId)).rejects.toMatchObject({
      cause: { constraint: 'attendance_import_second_person' },
    });
    await expect(decideAs(consultant.userId)).rejects.toMatchObject({
      cause: { constraint: 'attendance_import_outsider' },
    });
    await expect(write()).rejects.toMatchObject({ cause: { code: '42501' } });
    await expect(
      run(
        `update attendance_import set status = 'approved', cosigned_by = uploaded_by,
             cosigned_at = now() where id = $1`,
        [id],
      ),
    ).rejects.toMatchObject({ constraint: 'attendance_import_second_person' });
    expect(await eventsOf(id)).toEqual([
      { verification: 'unverified', reason: 'IMPORT_PENDING_COSIGN' },
    ]);
  });

  it('rejects every row of a refused file', async () => {
    const mappingId = await setMapping(await signedIn(security));
    const browser = await signedIn(typist);
    const text = file('21,B-1,04/03/2026 07:00,IN');
    const uploaded = await upload(browser, mappingId, text);
    const { id } = uploaded.json<{ id: string }>();

    const rejected = await decide(await signedIn(manager), id, 'reject');

    expect(rejected.json()).toMatchObject({ status: 'rejected' });
    expect(await eventsOf(id)).toEqual([{ verification: 'unverified', reason: 'IMPORT_REJECTED' }]);

    // A refused file was not imported: it may come again, with its record numbers.
    const again = await upload(
      await signedIn(typist),
      mappingId,
      file('21,B-1,04/03/2026 07:00,IN'),
    );
    expect(again.statusCode, again.body).toBe(201);
  });

  it('puts nobody of a refused file on the emergency list', async () => {
    const mappingId = await setMapping(await signedIn(security));
    const uploaded = await upload(
      await signedIn(typist),
      mappingId,
      file(`25,B-1,${punchedAgo(30)},IN`),
    );
    expect(uploaded.statusCode, uploaded.body).toBe(201);
    // Waiting for its second person, the arrival is possibly on site.
    expect(await onEmergencyList()).toContain(WORKER);

    await decide(await signedIn(manager), uploaded.json<{ id: string }>().id, 'reject');

    expect(await onEmergencyList()).not.toContain(WORKER);
  });

  it('lets another company decide nothing, even asking the database itself', async () => {
    const uploaded = await upload(
      await signedIn(typist),
      await setMapping(await signedIn(security)),
      file('26,B-1,11/03/2026 07:00,IN'),
    );
    const { id } = uploaded.json<{ id: string }>();

    const decided = fixture
      .createAppDatabase(1)
      .withScope(
        { tenantId: TENANT, projectId: PROJECT, partyOrgId: otherContractor.organisationId },
        (tx) =>
          tx.execute(
            sql`select pm_grants.decide_attendance_import(${id}::uuid, 'approved', ${otherContractor.userId}::uuid)`,
          ),
      );

    await expect(decided).rejects.toMatchObject({
      cause: { constraint: 'attendance_import_not_waiting' },
    });
    expect(await eventsOf(id)).toEqual([
      { verification: 'unverified', reason: 'IMPORT_PENDING_COSIGN' },
    ]);
  });

  it.each([
    ['suspended', `suspended_at = now(), suspend_reason = 'faulty', suspended_by = $2`],
    ['revoked', `revoked_at = now(), revoke_reason = 'lost', revoked_by = $2`],
  ])('approves no file once its gate is %s, and still refuses it', async (status, marks) => {
    const admin = await signedIn(security);
    const device = await gate('active');
    const mapped = await admin.request(
      'PUT',
      `${BASE}/devices/${device}/worker-map`,
      headers(),
      undefined,
      { entries: [{ externalPersonId: 'B-1', workerId: WORKER }] },
    );
    expect(mapped.statusCode, mapped.body).toBe(200);
    const uploaded = await upload(
      await signedIn(typist),
      await setMapping(admin, device),
      file('29,B-1,16/03/2026 07:00,IN'),
      device,
    );
    expect(uploaded.statusCode, uploaded.body).toBe(201);
    const { id } = uploaded.json<{ id: string }>();
    await run(`update attendance_devices set status = '${status}', ${marks} where id = $1`, [
      device,
      manager.userId,
    ]);

    const approved = await decide(await signedIn(manager), id, 'cosign');

    expect(approved.statusCode, approved.body).toBe(422);
    expect(approved.json()).toMatchObject({ code: 'DEVICE_STATE_INVALID' });
    expect(await eventsOf(id)).toEqual([
      { verification: 'unverified', reason: 'IMPORT_PENDING_COSIGN' },
    ]);

    const rejected = await decide(await signedIn(manager), id, 'reject');
    expect(rejected.json(), rejected.body).toMatchObject({ status: 'rejected' });
  });

  it('approves no file of a gate that is being suspended at the same moment', async () => {
    const admin = await signedIn(security);
    const device = await gate('active');
    const mapped = await admin.request(
      'PUT',
      `${BASE}/devices/${device}/worker-map`,
      headers(),
      undefined,
      { entries: [{ externalPersonId: 'B-1', workerId: WORKER }] },
    );
    expect(mapped.statusCode, mapped.body).toBe(200);
    const uploaded = await upload(
      await signedIn(typist),
      await setMapping(admin, device),
      file('33,B-1,16/03/2026 08:00,IN'),
      device,
    );
    expect(uploaded.statusCode, uploaded.body).toBe(201);
    const { id } = uploaded.json<{ id: string }>();
    const approver = await signedIn(manager);

    const race = await whileHeld(
      fixture.adminPool,
      (holder) =>
        holder.query(
          `update attendance_devices set status = 'suspended', suspended_at = now(),
             suspend_reason = 'faulty', suspended_by = $2 where id = $1`,
          [device, manager.userId],
        ),
      () => decide(approver, id, 'cosign'),
    );

    expect(race.waited).toBe(true);
    const approved = await race.second;
    expect(approved.json(), approved.body).toMatchObject({ code: 'DEVICE_STATE_INVALID' });
    expect(await eventsOf(id)).toEqual([
      { verification: 'unverified', reason: 'IMPORT_PENDING_COSIGN' },
    ]);
  });

  it('pages files uploaded at the same instant by their id, none twice and none missed', async () => {
    const admin = await signedIn(security);
    const device = await gate('active');
    const mappingId = await setMapping(admin, device);
    const browser = await signedIn(typist);
    const ids: string[] = [];
    for (const record of [34, 35, 36]) {
      const sent = await upload(
        browser,
        mappingId,
        file(`${record},B-1,17/03/2026 09:00,IN`),
        device,
      );
      expect(sent.statusCode, sent.body).toBe(201);
      ids.push(sent.json<{ id: string }>().id);
    }
    ids.sort((a, b) => a.localeCompare(b));
    // Newer than every other file, all at one instant, and stored lowest id first.
    for (const id of ids) {
      await run(`update attendance_import set uploaded_at = '2099-01-01' where id = $1`, [id]);
    }

    // The queue index ends in the id and would hide a missing tie-breaker, so the list is read
    // without it: the order must come from the query.
    const list = new AttendanceImportService(
      {} as ConstructorParameters<typeof AttendanceImportService>[0],
      {} as ConstructorParameters<typeof AttendanceImportService>[1],
      {} as ConstructorParameters<typeof AttendanceImportService>[2],
      {} as unknown as ConstructorParameters<typeof AttendanceImportService>[3],
    );
    const database = fixture.createAppDatabase(1);
    let after: Parameters<AttendanceImportService['list']>[3]['after'];
    for (const expected of [...ids].reverse()) {
      const answer = await database.withScope(
        { tenantId: TENANT, projectId: PROJECT, partyOrgId: manager.organisationId },
        async (tx) => {
          await tx.execute(sql`set local enable_indexscan = off`);
          await tx.execute(sql`set local enable_indexonlyscan = off`);
          await tx.execute(sql`set local enable_bitmapscan = off`);
          return list.list(
            tx,
            manager as unknown as Parameters<AttendanceImportService['list']>[1],
            PROJECT,
            {
              limit: 1,
              ...(after === undefined ? {} : { after }),
            },
          );
        },
      );
      expect(answer.data.map((row) => row.id)).toEqual([expected]);
      after = answer.next ?? undefined;
    }

    await run(`update attendance_import set uploaded_at = now() where id = any($1::uuid[])`, [ids]);
  });

  it('pages the list of imports with a cursor of one person only', async () => {
    const admin = await signedIn(security);
    const device = await gate('active');
    const mappingId = await setMapping(admin, device);
    const browser = await signedIn(typist);
    for (const record of [31, 32, 33]) {
      const sent = await upload(
        browser,
        mappingId,
        file(`${record},B-1,17/03/2026 07:00,IN`),
        device,
      );
      expect(sent.statusCode, sent.body).toBe(201);
    }
    const page = (as: Browser, query: string) => as.request('GET', `${IMPORTS}?${query}`);
    const everything = (await page(browser, 'limit=100')).json<AttendanceImportList>();

    const first = await page(browser, 'limit=2');
    const { data, page: paging } = first.json<AttendanceImportList>();
    expect(first.headers.link).toContain('rel="next"');
    const second = await page(browser, `limit=2&cursor=${String(paging.nextCursor)}`);

    expect([...data, ...second.json<AttendanceImportList>().data].map((row) => row.id)).toEqual(
      everything.data.slice(0, 4).map((row) => row.id),
    );
    const others = await page(await signedIn(manager), `cursor=${String(paging.nextCursor)}`);
    expect(others.statusCode, others.body).toBe(400);
    const made = Buffer.from(JSON.stringify({ at: 'x' })).toString('base64url');
    expect((await page(browser, `cursor=${made}.${made}`)).statusCode).toBe(400);
  });

  it.each(['suspended', 'revoked'])('takes no file of a %s device', async (status) => {
    const mappingId = await setMapping(await signedIn(security));
    const device = await gate(status);

    const response = await upload(
      await signedIn(typist),
      mappingId,
      file('27,B-1,12/03/2026 07:00,IN'),
      device,
    );

    expect(response.json(), response.body).toMatchObject({ code: 'DEVICE_STATE_INVALID' });
  });

  it('refuses the column mapping of another device of the same company', async () => {
    const admin = await signedIn(security);
    const others = await setMapping(admin, await gate('active'));

    const response = await upload(
      await signedIn(typist),
      others,
      file('28,B-1,13/03/2026 07:00,IN'),
    );

    expect(response.json(), response.body).toMatchObject({ code: 'IMPORT_MAPPING_INVALID' });
  });

  it('refuses the same file twice, a known record number and a bad row, storing nothing', async () => {
    const mappingId = await setMapping(await signedIn(security));
    const browser = await signedIn(typist);
    const first = file('31,B-1,05/03/2026 07:00,IN');
    expect((await upload(browser, mappingId, first)).statusCode).toBe(201);
    const count = async () =>
      (await run(`select 1 from attendance_ingest where tenant_id = $1`, [TENANT])) as unknown as {
        rowCount: number;
      };
    const before = (await count()).rowCount;

    const twice = await upload(browser, mappingId, first);
    const known = await upload(
      browser,
      mappingId,
      file('32,B-1,05/03/2026 08:00,IN', '31,B-1,05/03/2026 09:00,IN'),
    );
    const bad = await upload(browser, mappingId, file('41,B-1,31/02/2026 07:00,IN'));
    const ahead = await upload(browser, mappingId, file('42,B-1,01/01/2099 07:00,IN'));

    expect(twice.json(), twice.body).toMatchObject({ code: 'IMPORT_DUPLICATE_FILE' });
    expect(known.json(), known.body).toMatchObject({
      code: 'IMPORT_MAPPING_INVALID',
      params: { fault: 'RECORD_NUMBER_KNOWN', row: 3 },
    });
    expect(bad.json(), bad.body).toMatchObject({ params: { fault: 'TIME', row: 2 } });
    expect(ahead.json(), ahead.body).toMatchObject({ params: { fault: 'TIME', row: 2 } });
    expect((await count()).rowCount).toBe(before);
  });

  it('refuses another device’s mapping and a worker who is not on the project', async () => {
    const admin = await signedIn(security);
    const unknownMapping = await upload(
      await signedIn(typist),
      randomUUID(),
      file('51,B-1,06/03/2026 07:00,IN'),
    );
    const unknownWorker = await admin.request(
      'PUT',
      `${BASE}/devices/${DEVICE}/worker-map`,
      headers(),
      undefined,
      { entries: [{ externalPersonId: 'B-1', workerId: randomUUID() }] },
    );

    expect(unknownMapping.json(), unknownMapping.body).toMatchObject({
      code: 'IMPORT_MAPPING_INVALID',
    });
    expect(unknownWorker.json(), unknownWorker.body).toMatchObject({ code: 'REFERENCE_INVALID' });
  });

  it('lets a gate owner map only their own workers, and names nobody else to the uploader', async () => {
    const theirs = randomUUID();
    await run(
      `insert into worker (id, tenant_id, owner_org_id, employer_org_id, full_name)
       values ($1, $2, $3, $3, 'Another Firm Person')`,
      [theirs, TENANT, otherContractor.organisationId],
    );
    await run(
      `insert into project_person (tenant_id, project_id, owner_org_id, employer_org_id, worker_id,
         trade_id, from_date, status)
       select $1, $2, $3, $3, $4, t.id, '2020-01-01', 'active' from trade t where t.tenant_id = $1 limit 1`,
      [TENANT, PROJECT, otherContractor.organisationId, theirs],
    );
    const admin = await signedIn(security);

    const mapped = await admin.request(
      'PUT',
      `${BASE}/devices/${DEVICE}/worker-map`,
      headers(),
      undefined,
      { entries: [{ externalPersonId: 'B-9', workerId: theirs }] },
    );
    const uploaded = await upload(
      await signedIn(typist),
      await setMapping(admin),
      file(`81,${theirs},09/03/2026 07:00,IN`),
    );

    expect(mapped.json(), mapped.body).toMatchObject({ code: 'REFERENCE_INVALID' });
    expect(uploaded.statusCode, uploaded.body).toBe(201);
    expect(uploaded.json()).toMatchObject({ rowCount: 1 });
    expect(uploaded.body).not.toContain('Another Firm Person');
    expect(uploaded.body).not.toContain(theirs);
  });

  it('refuses an infected file and another content type', async () => {
    const mappingId = await setMapping(await signedIn(security));
    const browser = await signedIn(typist);
    // The harmless test string every scanner flags, put together so this file is not flagged.
    const eicar = [
      'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR',
      '-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*',
    ].join('');

    const infected = await upload(browser, mappingId, eicar);
    const json = await browser.request(
      'POST',
      `${IMPORTS}?deviceId=${DEVICE}&columnMappingId=${mappingId}`,
      headers(),
      undefined,
      { text: 'no' },
    );

    expect(infected.json(), infected.body).toMatchObject({ code: 'IMPORT_FILE_REFUSED' });
    expect(json.statusCode, json.body).toBe(415);
    expect((await storage.list({ prefix: 'pending/', limit: 10 })).objects).toEqual([]);
  });

  it('gives another company no row of the four tables in the database either', async () => {
    await upload(
      await signedIn(typist),
      await setMapping(await signedIn(security)),
      file('61,B-1,07/03/2026 07:00,IN'),
    );
    const database = fixture.createAppDatabase(2);
    const seenBy = (partyOrgId: string) =>
      database.withScope({ tenantId: TENANT, projectId: PROJECT, partyOrgId }, async (tx) => {
        const { rows } = await tx.execute<Record<string, number>>(
          sql`select (select count(*) from attendance_import)::int as imports,
                     (select count(*) from attendance_import_record)::int as records,
                     (select count(*) from attendance_column_mapping)::int as mappings,
                     (select count(*) from attendance_device_worker_map)::int as people`,
        );
        return Object.values(rows[0] ?? {});
      });

    const own = await seenBy(manager.organisationId);

    expect(own.every((count) => count > 0)).toBe(true);
    expect(await seenBy(otherContractor.organisationId)).toEqual([0, 0, 0, 0]);
  });

  it.each([
    ['a consultant', () => consultant],
    ['the client', () => client],
    ['another contractor', () => otherContractor],
  ])('shows %s nothing of it', async (_, who) => {
    const browser = await signedIn(who());
    const mapping = await browser.request('GET', `${BASE}/devices/${DEVICE}/column-mapping`);
    const map = await browser.request('GET', `${BASE}/devices/${DEVICE}/worker-map`);
    const list = await browser.request('GET', IMPORTS);
    const { rows } = await fixture.adminPool.query<{ id: string }>(
      `select id from attendance_import where tenant_id = $1 limit 1`,
      [TENANT],
    );
    const cosign = await decide(browser, rows[0]?.id ?? '', 'cosign');

    expect([403, 404]).toContain(mapping.statusCode);
    expect([403, 404]).toContain(map.statusCode);
    expect([403, 404]).toContain(cosign.statusCode);
    if (list.statusCode === 200) expect(list.json()).toMatchObject({ data: [] });
    else expect([403, 404]).toContain(list.statusCode);
  });
});
