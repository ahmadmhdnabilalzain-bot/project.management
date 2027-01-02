import { randomBytes, randomUUID } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import type { Stamp } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { EICAR_TEST_STRING } from '../src/modules/attachments/scan/local-signature-scanner.js';
import { ObjectStorage, ObjectStorageError } from '../src/platform/storage/index.js';
import { InMemoryObjectStorage } from '../src/platform/storage/in-memory-object-storage.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

/**
 * The register of company stamps for signed-in browsers: the roles are the ones the session source
 * reads from the database, the rows sit under their real policies and grants, and the images pass
 * the real scanner.
 */

const TENANT = randomUUID();
const PROJECT = randomUUID();

let fixture: MigratedPostgres;
let app: StartedAuthApp;
let people: ReturnType<typeof seatsOn>;
const storage = new InMemoryObjectStorage();

const run = <T extends object>(text: string, values: unknown[] = []) =>
  fixture.adminPool.query<T>(text, values);

const chunk = (type: string, data: Buffer): Buffer => {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const framed = Buffer.alloc(body.length + 8);
  framed.writeUInt32BE(data.length, 0);
  body.copy(framed, 4);
  framed.writeUInt32BE(crc32(body), body.length + 4);
  return framed;
};

/** A real, decodable greyscale PNG. */
function png(width = 4, height = 4, tail = ''): string {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 0, 0, 0, 0], 8);
  const pixels = Buffer.alloc((width + 1) * height);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
    Buffer.from(tail),
  ]).toString('base64');
}

type Method = 'GET' | 'POST' | 'DELETE';

class Caller {
  constructor(
    private readonly browser: Browser,
    readonly who: Person,
  ) {}

  async call(method: Method, path: string, headers: Record<string, string> = {}, body?: object) {
    const sent = method === 'GET' ? {} : { 'x-pm-csrf': '1', origin: ORIGIN, ...headers };
    const reply = await this.browser.request(method, `/api/v1/${path}`, sent, undefined, body);
    return reply;
  }

  get = (path: string) => this.call('GET', path);

  create(body: object = {}, key: string = randomUUID()) {
    return this.call(
      'POST',
      'org-stamps',
      { 'idempotency-key': `"${key}"` },
      {
        purpose: 'submission',
        name: 'Company stamp',
        textEn: 'Alpha Contracting LLC',
        textAr: 'ألفا للمقاولات',
        imageBase64: png(),
        ...body,
      },
    );
  }

  on(stamp: Stamp, rest: string, body: object = {}) {
    return this.call(
      'POST',
      `org-stamps/${stamp.id}/${rest}`,
      { 'if-match': `"${String(stamp.rowVersion)}"` },
      body,
    );
  }

  remove(stamp: Stamp, userId: string) {
    return this.call('DELETE', `org-stamps/${stamp.id}/signatories/${userId}`, {
      'if-match': `"${String(stamp.rowVersion)}"`,
    });
  }
}

const now = () => Math.floor(Date.now() / 1000);

async function signedIn(person: Person, roles: readonly string[], authTime = now()) {
  await run(
    `insert into organisation_member_roles (tenant_id, membership_id, role_key)
     select tenant_id, id, role from memberships, unnest($2::text[]) role where user_id = $1`,
    [person.userId, roles],
  );
  const browser = new Browser(app);
  await browser.signIn(person.subject, '/', authTime, { acr: 'pm-password' });
  return new Caller(browser, person);
}

/** A company with two administrators and one more member. */
async function company() {
  const first = await people.seat(PROJECT);
  const second = await people.colleague(PROJECT, first);
  const member = await people.colleague(PROJECT, first);
  return {
    admin: await signedIn(first, ['organisation_admin']),
    otherAdmin: await signedIn(second, ['organisation_admin']),
    member: await signedIn(member, []),
  };
}

type Company = Awaited<ReturnType<typeof company>>;

function ok(reply: { statusCode: number; body: string; json: () => unknown }, status = 200) {
  expect(reply.statusCode, reply.body).toBe(status);
  return reply.json() as Stamp;
}

function refused(
  reply: { statusCode: number; body: string; json: () => unknown },
  status: number,
  code: string,
) {
  expect(reply.statusCode, reply.body).toBe(status);
  expect(reply.json()).toMatchObject({ code });
}

/** A draft stamp with one signatory, the other administrator. */
async function withSignatory({ admin, otherAdmin }: Company): Promise<Stamp> {
  const made = ok(await admin.create(), 201);
  return ok(
    await admin.on(made, 'signatories', {
      userId: otherAdmin.who.userId,
      roleLabel: 'Document controller',
    }),
  );
}

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name) values ($1, $2, 'Tower')`, [
    PROJECT,
    TENANT,
  ]);
  people = seatsOn(run, TENANT);
  app = await startAuthApp(
    {
      CRYPTO_KEY_PROVIDER: 'development',
      CRYPTO_DEV_ROOT_KEY: randomBytes(32).toString('base64'),
      CRYPTO_ESCROW_KEY_FILE: '',
    },
    undefined,
    fixture.createAppDatabase(4),
    [],
    (builder) => builder.overrideProvider(ObjectStorage).useValue(storage),
  );
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('the life of a company stamp', () => {
  it('goes from a draft to use once somebody may apply it', async () => {
    const who = await company();
    const draft = ok(await who.admin.create(), 201);
    expect(draft).toMatchObject({ status: 'draft', versions: [{ versionNo: 1 }] });

    refused(await who.admin.on(draft, 'activate'), 422, 'STAMP_NEEDS_SIGNATORY');
    const signed = ok(
      await who.admin.on(draft, 'signatories', {
        userId: who.member.who.userId,
        roleLabel: 'Site engineer',
      }),
    );
    const active = ok(await who.admin.on(signed, 'activate'));

    expect(active).toMatchObject({
      status: 'active',
      signatories: [{ userId: who.member.who.userId, roleLabel: 'Site engineer' }],
    });
    refused(await who.admin.on(active, 'activate'), 422, 'STAMP_STATE_INVALID');
    const image = await who.admin.get(`org-stamps/${draft.id}/versions/1/image`);
    expect(image.headers['content-type']).toBe('image/png');
    expect(image.rawPayload.toString('base64')).toBe(png());
  });

  it('keeps the old version when a new one takes its place', async () => {
    const who = await company();
    const draft = ok(await who.admin.create(), 201);

    const next = ok(
      await who.admin.on(draft, 'versions', {
        textEn: 'Alpha Contracting LLC, CN-1',
        textAr: 'ألفا',
        imageBase64: png(8, 8),
      }),
    );

    expect(next.versions.map((v) => [v.versionNo, v.status])).toEqual([
      [2, 'current'],
      [1, 'retired'],
    ]);
  });

  it('answers a repeated create with the same stamp, and refuses a second of the purpose', async () => {
    const who = await company();
    const key = randomUUID();
    const made = ok(await who.admin.create({}, key), 201);

    const again = await who.admin.create({}, key);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(ok(again, 201).id).toBe(made.id);
    refused(await who.admin.create(), 409, 'STAMP_PURPOSE_TAKEN');
    ok(await who.admin.create({ purpose: 'review' }), 201);
  });

  it('answers a repeat with the stamp as it was made, whatever was changed since', async () => {
    const who = await company();
    const key = randomUUID();
    const made = await who.admin.create({}, key);
    ok(
      await who.admin.on(ok(made, 201), 'signatories', {
        userId: who.otherAdmin.who.userId,
        roleLabel: 'Document controller',
      }),
    );

    const again = await who.admin.create({}, key);

    expect(ok(again, 201)).toEqual(made.json());
    expect(again.headers.etag).toBe(made.headers.etag);
  });

  it('asks to try again while the object store is away, and answers a repeat without it', async () => {
    const who = await company();
    const key = randomUUID();
    const made = ok(await who.admin.create({}, key), 201);
    const away = vi.spyOn(storage, 'put').mockRejectedValue(new ObjectStorageError('put'));
    try {
      refused(await who.admin.create({ purpose: 'review' }), 503, 'SERVICE_UNAVAILABLE');
      expect(ok(await who.admin.create({}, key), 201).id).toBe(made.id);
      expect(away).toHaveBeenCalledTimes(1);
    } finally {
      away.mockRestore();
    }
  });

  it('refuses a change to a stamp that has moved on', async () => {
    const who = await company();
    const draft = ok(await who.admin.create(), 201);
    await withRole(who, draft);

    refused(await who.admin.on(draft, 'activate'), 409, 'STALE_VERSION');
  });
});

/** Moves the stamp on, so that what the caller holds is stale. */
async function withRole({ admin, member }: Company, stamp: Stamp): Promise<void> {
  ok(await admin.on(stamp, 'signatories', { userId: member.who.userId, roleLabel: 'Engineer' }));
}

describe('who may apply a stamp', () => {
  it('is never decided by the person themselves, and is only somebody of the company', async () => {
    const who = await company();
    const draft = ok(await who.admin.create(), 201);
    const outsider = await people.seat(PROJECT);

    refused(
      await who.admin.on(draft, 'signatories', { userId: who.admin.who.userId, roleLabel: 'Me' }),
      403,
      'FORBIDDEN',
    );
    refused(
      await who.admin.on(draft, 'signatories', { userId: outsider.userId, roleLabel: 'Them' }),
      422,
      'REFERENCE_INVALID',
    );
    const candidates = await who.admin.get('org-stamp-candidates');
    const ids = candidates.json<{ items: { userId: string }[] }>().items.map((i) => i.userId);
    expect(ids).toContain(who.member.who.userId);
    expect(ids).not.toContain(outsider.userId);
  });

  it('stops when the authority is removed, and can be given again', async () => {
    const who = await company();
    const signed = await withSignatory(who);
    const userId = who.otherAdmin.who.userId;

    refused(
      await who.admin.on(signed, 'signatories', { userId, roleLabel: 'Twice' }),
      422,
      'STAMP_STATE_INVALID',
    );
    const removed = ok(await who.admin.remove(signed, userId));
    expect(removed.signatories).toEqual([]);
    refused(await who.admin.remove(removed, userId), 422, 'STAMP_STATE_INVALID');
    const again = ok(await who.admin.on(removed, 'signatories', { userId, roleLabel: 'Back' }));
    expect(again.signatories).toHaveLength(1);
  });
});

describe('revoking', () => {
  it('takes two administrators for a whole stamp, and then frees the purpose', async () => {
    const who = await company();
    const signed = await withSignatory(who);

    const asked = ok(await who.admin.on(signed, 'revoke', { reason: 'replaced' }));
    expect(asked).toMatchObject({ status: 'draft', revocationRequested: { reason: 'replaced' } });
    refused(
      await who.admin.on(asked, 'revoke', { reason: 'replaced' }),
      422,
      'STAMP_STATE_INVALID',
    );
    refused(await who.otherAdmin.on(asked, 'activate'), 422, 'STAMP_STATE_INVALID');
    const revoked = ok(await who.otherAdmin.on(asked, 'revoke', { reason: 'retired' }));

    // The second person confirms what was asked and does not change it.
    expect(revoked).toMatchObject({
      status: 'revoked',
      revocation: { reason: 'replaced' },
      revocationRequested: null,
    });
    refused(
      await who.otherAdmin.on(revoked, 'revoke', { reason: 'retired' }),
      422,
      'STAMP_STATE_INVALID',
    );
    refused(
      await who.admin.on(revoked, 'versions', {
        textEn: 'a',
        textAr: 'ب',
        imageBase64: png(),
      }),
      422,
      'STAMP_STATE_INVALID',
    );
    ok(await who.admin.create(), 201);
  });

  it('revokes one version, from an earlier time only when it was compromised', async () => {
    const who = await company();
    const draft = ok(await who.admin.create(), 201);
    const earlier = '2020-01-01T00:00:00.000Z';

    refused(
      await who.admin.on(draft, 'versions/1/revoke', {
        reason: 'retired',
        effectiveFrom: earlier,
      }),
      400,
      'VALIDATION_FAILED',
    );
    refused(
      await who.admin.on(draft, 'versions/1/revoke', {
        reason: 'compromised',
        effectiveFrom: '2999-01-01T00:00:00.000Z',
      }),
      400,
      'VALIDATION_FAILED',
    );
    const revoked = ok(
      await who.admin.on(draft, 'versions/1/revoke', {
        reason: 'compromised',
        effectiveFrom: earlier,
      }),
    );
    expect(revoked.versions[0]).toMatchObject({
      status: 'revoked',
      revocation: { reason: 'compromised', effectiveFrom: earlier },
    });
    refused(
      await who.admin.on(revoked, 'versions/1/revoke', { reason: 'retired' }),
      422,
      'STAMP_STATE_INVALID',
    );
  });
});

describe('what is taken as a stamp image', () => {
  it.each([
    ['not a PNG', Buffer.from('<svg/>').toString('base64')],
    ['too wide', png(2001, 1)],
    ['cut short', png().slice(0, 44)],
    ['harmful', png(4, 4, EICAR_TEST_STRING)],
    ['too large', png(4, 4, 'x'.repeat(512_000))],
  ])('refuses a file that is %s', async (_what, imageBase64) => {
    const who = await company();

    const reply = await who.admin.create({ imageBase64 });

    expect([400, 422]).toContain(reply.statusCode);
    expect(reply.json<{ code: string }>().code).toMatch(/STAMP_IMAGE_INVALID|VALIDATION_FAILED/);
    expect((await who.admin.get('org-stamps')).json()).toEqual({ items: [] });
  });
});

describe('another company, and a person without the right', () => {
  it('sees nothing and changes nothing of another company', async () => {
    const owner = await company();
    const stranger = await company();
    const signed = await withSignatory(owner);

    expect((await stranger.admin.get('org-stamps')).json()).toEqual({ items: [] });
    for (const reply of [
      await stranger.admin.get(`org-stamps/${signed.id}`),
      await stranger.admin.get(`org-stamps/${signed.id}/versions/1/image`),
      await stranger.admin.on(signed, 'activate'),
      await stranger.admin.on(signed, 'revoke', { reason: 'retired' }),
      await stranger.admin.on(signed, 'signatories', {
        userId: stranger.member.who.userId,
        roleLabel: 'Mine',
      }),
      await stranger.admin.remove(signed, owner.otherAdmin.who.userId),
    ]) {
      expect(reply.statusCode, reply.body).toBe(404);
    }
  });

  it('is closed to a member who is no administrator, a project manager included', async () => {
    const who = await company();
    const signed = await withSignatory(who);

    for (const reply of [
      await who.member.get('org-stamps'),
      await who.member.create({ purpose: 'review' }),
      await who.member.on(signed, 'activate'),
      await who.member.on(signed, 'revoke', { reason: 'retired' }),
      await who.member.get('org-stamp-candidates'),
    ]) {
      expect([403, 404]).toContain(reply.statusCode);
    }
  });

  it('asks an administrator whose sign-in is old to sign in again', async () => {
    const first = await people.seat(PROJECT);
    const anHourAgo = now() - 3600;
    const stale = await signedIn(first, ['organisation_admin'], anHourAgo);
    const draft = ok(await stale.create(), 201);

    refused(await stale.on(draft, 'activate'), 401, 'STEP_UP_REQUIRED');
    refused(await stale.on(draft, 'revoke', { reason: 'retired' }), 401, 'STEP_UP_REQUIRED');
  });
});

describe('the database under the register', () => {
  it('lets the application rewrite no image, word or authority, and delete nothing', async () => {
    const { rows } = await run<{ held: string }>(
      `select table_name || ':' || privilege_type || ':' || column_name as held
       from information_schema.column_privileges
       where grantee = 'pm_app' and table_name like 'org_stamp%' and privilege_type = 'UPDATE'
       order by 1`,
    );
    expect(rows.map((r) => r.held.replace(':UPDATE:', '.'))).toEqual([
      'org_stamp.revoke_effective_from',
      'org_stamp.revoke_reason',
      'org_stamp.revoke_requested_by',
      'org_stamp.revoked_by',
      'org_stamp.row_version',
      'org_stamp.status',
      'org_stamp.updated_at',
      'org_stamp_signatory.removed_by',
      'org_stamp_signatory.valid_to',
      'org_stamp_version.revoke_effective_from',
      'org_stamp_version.revoke_reason',
      'org_stamp_version.status',
    ]);
    const deletes = await run(
      `select 1 from information_schema.role_table_grants
       where grantee = 'pm_app' and table_name like 'org_stamp%' and privilege_type = 'DELETE'`,
    );
    expect(deletes.rowCount).toBe(0);
  });
});
