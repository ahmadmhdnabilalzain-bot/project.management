import { randomBytes, randomUUID } from 'node:crypto';
import { HttpStatus } from '@nestjs/common';
import { secondFactorRemovedV1, secondFactorResetRequestedV1 } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOTIFICATION_CLASSES } from '../src/modules/platform/notifications/domain/notification-class.js';
import { createNotificationTypeRegistry } from '../src/modules/platform/notifications/domain/notification-type.js';
import { createRecordDescribers } from '../src/modules/platform/notifications/domain/record-describers.js';
import { notificationPlanner } from '../src/modules/platform/notifications/planner/notification-planner.js';
import {
  describeSecondFactorResets,
  SECOND_FACTOR_RESET_RECORD,
  secondFactorRemovedNotification,
} from '../src/modules/tenancy/second-factor/second-factor-reset.notifications.js';
import {
  deferredFactorAdmin,
  type FactorAdmin,
} from '../src/modules/tenancy/second-factor/factor-admin.js';
import {
  secondFactorResetConsumer,
  type SecondFactorResetDependencies,
} from '../src/modules/tenancy/second-factor/second-factor-reset.consumer.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import type { Database } from '../src/platform/database/database.js';
import { Outbox } from '../src/platform/events/outbox.js';
import { EffectFailure } from '../src/platform/events/consumers/effect-failure.js';
import { MAX_DELIVERY_ATTEMPTS } from '../src/platform/events/consumers/retry-policy.js';
import { runConsumerDelivery } from '../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../src/platform/events/testing/in-memory-key-port.js';
import { recordingLogger, signedEnvelopeFor } from './events/support.js';
import {
  Browser,
  closeAuthApps,
  ISSUER,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { switchesWithOff } from './support/module-switches.js';
import { type Person, seatsOn } from './support/seats.js';

/**
 * A lost second factor is reset: asked for through the routes by signed-in browsers, done by the
 * worker's consumer. Stand-ins: the identity provider, for sign-in and for the admin calls (the
 * real one is driven in second-factor.keycloak.integration.test.ts).
 */
let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
let withoutReset: StartedAuthApp;
let people: ReturnType<typeof seatsOn>;

const TENANT = randomUUID();
const PROJECT = randomUUID();
/** Where a person's second company is seated. */
const OTHER_PROJECT = randomUUID();
const POOL_SIZE = 6;
const ROOT_KEY_BYTES = 32;
const SHORT_DEADLINE_MS = 50;
const LAST = MAX_DELIVERY_ATTEMPTS;
const OLDER_THAN_STEP_UP_MS = 301_000;
const keys = new InMemoryEventKeys();
keys.rotateTo('k1');

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);
const rows = async (text: string, values: unknown[] = []): Promise<Record<string, unknown>[]> =>
  (await fixture.adminPool.query<Record<string, unknown>>(text, values)).rows;

interface Signed {
  readonly person: Person;
  readonly browser: Browser;
}

/** The host's administrator, and an administrator and two members of a guest company. */
let host: Signed;
let admin: Signed;
let member: Person;
let plain: Signed;
/** An administrator of another company. */
let stranger: Signed;

async function companyRole(userId: string, role: string): Promise<void> {
  await run(
    `insert into organisation_member_roles (tenant_id, membership_id, role_key)
     select tenant_id, id, $2 from memberships where user_id = $1`,
    [userId, role],
  );
}

async function signedIn(person: Person, application = app): Promise<Signed> {
  const browser = new Browser(application);
  await browser.signIn(person.subject);
  return { person, browser };
}

/** The administrator proves their own second factor, as the screen would send them to. */
async function stepUp({ person, browser }: Signed, application = app): Promise<void> {
  const start = await browser.request('GET', '/api/auth/step-up?acr=pm-mfa&return_to=/');
  expect(start.statusCode, start.body).toBe(HttpStatus.FOUND);
  const target = new URL(String(start.headers.location));
  const code = application.idp.issueCode({
    sub: person.subject,
    nonce: target.searchParams.get('nonce') ?? '',
    challenge: target.searchParams.get('code_challenge') ?? '',
    acr: 'pm-mfa',
  });
  const back = await browser.request(
    'GET',
    `/api/auth/callback?code=${code}&state=${target.searchParams.get('state') ?? ''}`,
  );
  expect(back.statusCode, back.body).toBe(HttpStatus.FOUND);
}

const membershipOf = async (userId: string, organisationId: string): Promise<string> =>
  String(
    (
      await rows(`select id from memberships where user_id = $1 and organisation_id = $2`, [
        userId,
        organisationId,
      ])
    )[0]?.['id'],
  );

const path = async (organisationId: string, userId: string) =>
  `/api/v1/companies/${organisationId}/members/${await membershipOf(userId, organisationId)}/second-factor-reset`;

const ask = (who: Signed, url: string) =>
  who.browser.request('POST', url, { 'x-pm-csrf': '1', origin: ORIGIN });
const look = (who: Signed, url: string) => who.browser.request('GET', url);

/** A member of the guest company, who has signed in before. */
async function colleague(): Promise<Person> {
  return people.colleague(PROJECT, admin.person);
}

/** The database, whose nth transaction cannot be opened. */
function failingOn(nth: number): Database {
  let opened = 0;
  return new Proxy(database, {
    get(target, name) {
      const value: unknown = Reflect.get(target, name);
      if (typeof value !== 'function') return value;
      const method = value.bind(target) as (...args: unknown[]) => unknown;
      if (name !== 'withTenant' && name !== 'withScope') return method;
      return (...args: unknown[]) =>
        (opened += 1) === nth
          ? Promise.reject(new Error('no connection could be had'))
          : method(...args);
    },
  });
}

/** Runs the worker's consumer over the event of one reset, as the relay would deliver it. */
async function deliver(
  resetId: string,
  answer?: FactorAdmin['resetSecondFactor'],
  providerDeadlineMs?: number,
  attempt = 1,
  /** A part of our own side that fails. */
  broken: Partial<Pick<SecondFactorResetDependencies, 'admin' | 'audit'>> = {},
  /** Which of the runner's own transactions cannot be opened: 2 prepares, 3 records. */
  unopened?: number,
): Promise<void> {
  const holder = deferredFactorAdmin();
  if (answer !== undefined) {
    holder.bind({ issuer: ISSUER, resetSecondFactor: answer });
  }
  const consumer = secondFactorResetConsumer({
    admin: holder,
    audit: new AuditWriter(),
    outbox: new Outbox(),
    database,
    ...(providerDeadlineMs === undefined ? {} : { providerDeadlineMs }),
    ...broken,
  });
  const [event] = await rows(
    `select id, payload from outbox_event where event_type = $1 and aggregate_id = $2`,
    [secondFactorResetRequestedV1.type, resetId],
  );
  if (event === undefined) throw new Error('The request wrote no event.');
  const envelope = await signedEnvelopeFor(consumer.name, keys, {
    eventId: String(event['id']),
    eventType: secondFactorResetRequestedV1.type,
    tenantId: TENANT,
    aggregateType: 'second_factor_reset',
    aggregateId: resetId,
    payload: event['payload'] as Record<string, unknown>,
  });
  await runConsumerDelivery(
    {
      database: unopened === undefined ? database : failingOn(unopened),
      keys: keys.verifyOnly(),
      clock: { now: () => new Date() },
      logger: recordingLogger(),
    },
    consumer,
    envelope,
    { attempt },
  );
}

/** Plans the notice of a removal as the worker does, and says who it was written for. */
async function toldAbout(resetId: string): Promise<Record<string, unknown>[]> {
  const [event] = await rows(
    `select id, payload from outbox_event where event_type = $1 and aggregate_id = $2`,
    [secondFactorRemovedV1.type, resetId],
  );
  if (event === undefined) throw new Error('The reset announced no removal.');
  const consumer = notificationPlanner({
    types: createNotificationTypeRegistry([secondFactorRemovedNotification]),
    describers: createRecordDescribers(
      [SECOND_FACTOR_RESET_RECORD],
      [[SECOND_FACTOR_RESET_RECORD, describeSecondFactorResets(database)]],
    ),
    switches: switchesWithOff(),
    logger: recordingLogger(),
  });
  const envelope = await signedEnvelopeFor(consumer.name, keys, {
    eventId: String(event['id']),
    eventType: secondFactorRemovedV1.type,
    tenantId: TENANT,
    aggregateType: 'second_factor_reset',
    aggregateId: resetId,
    payload: event['payload'] as Record<string, unknown>,
  });
  await runConsumerDelivery(
    {
      database,
      keys: keys.verifyOnly(),
      clock: { now: () => new Date() },
      logger: recordingLogger(),
    },
    consumer,
    envelope,
  );
  return rows(
    `select recipient_user_id as user_id from notification where record_id = $1 and record_type = $2`,
    [resetId, SECOND_FACTOR_RESET_RECORD],
  );
}

/** The audit entries of a reset that failed, found by the membership the reset was asked for. */
async function failureActions(resetId: string): Promise<string[]> {
  const found = await rows(
    `select a.action from audit_event a
       join second_factor_reset r on r.membership_id = a.record_id
      where r.id = $1 and a.action like 'auth.second_factor_reset.failed%'`,
    [resetId],
  );
  return found.map((row) => String(row['action']));
}

/** A provider that stops answering, before a removal was started or after it. */
function unansweredAfter(step: 'nothing' | 'removal'): FactorAdmin['resetSecondFactor'] {
  return async (_subject, _signal, chooseRemoval) => {
    if (step === 'removal') await chooseRemoval(['otp-1']);
    throw new EffectFailure('RESET_PROVIDER_UNAVAILABLE', { retryable: true });
  };
}

async function requested(target: Person): Promise<{ url: string; resetId: string }> {
  const url = await path(target.organisationId, target.userId);
  const response = await ask(admin, url);
  expect(response.statusCode, response.body).toBe(HttpStatus.ACCEPTED);
  return { url, resetId: response.json<{ resetId: string }>().resetId };
}

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(POOL_SIZE);
  await run(`insert into tenants (id, name) values ($1, 'Host Developments')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name) values ($1, $2, 'Tower')`, [
    PROJECT,
    TENANT,
  ]);
  await run(`insert into projects (id, tenant_id, name) values ($1, $2, 'Villa')`, [
    OTHER_PROJECT,
    TENANT,
  ]);
  people = seatsOn(run, TENANT);

  const hostPerson = await people.seat(PROJECT);
  await run(
    `update organisations set tenant_owned = true, party_types = '{developer}' where id = $1`,
    [hostPerson.organisationId],
  );
  await companyRole(hostPerson.userId, 'tenant_admin');
  const adminPerson = await people.seat(PROJECT);
  await companyRole(adminPerson.userId, 'organisation_admin');
  const strangerPerson = await people.seat(PROJECT);
  await companyRole(strangerPerson.userId, 'organisation_admin');

  const environment = {
    CRYPTO_KEY_PROVIDER: 'development',
    CRYPTO_DEV_ROOT_KEY: randomBytes(ROOT_KEY_BYTES).toString('base64'),
  };
  app = await startAuthApp(
    { ...environment, IDENTITY_ADMIN_CLIENT_ID: 'pm-identity-admin' },
    undefined,
    database,
  );
  withoutReset = await startAuthApp(environment, undefined, database);

  host = await signedIn(hostPerson);
  admin = await signedIn(adminPerson);
  stranger = await signedIn(strangerPerson);
  member = await people.colleague(PROJECT, adminPerson);
  plain = await signedIn(await people.colleague(PROJECT, adminPerson));
  await stepUp(host);
  await stepUp(admin);
  await stepUp(stranger);
});

beforeEach(async () => {
  // Each test starts with nothing waiting.
  await run(`update second_factor_reset set status = 'succeeded' where status <> 'succeeded'`);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('asking for a reset', () => {
  it('asks the administrator for their own second factor first', async () => {
    const withPasswordOnly = await signedIn(admin.person);

    const response = await ask(withPasswordOnly, await path(member.organisationId, member.userId));

    expect(response.statusCode, response.body).toBe(HttpStatus.UNAUTHORIZED);
    expect(response.json()).toMatchObject({
      code: 'STEP_UP_REQUIRED',
      params: { acr: 'pm-mfa' },
    });
  });

  it('writes it down once, with the audit entry and one event, however often it is asked', async () => {
    const target = await colleague();

    const first = await requested(target);
    const again = await requested(target);

    expect(again.resetId).toBe(first.resetId);
    expect(
      await rows(`select status, requested_by from second_factor_reset where user_id = $1`, [
        target.userId,
      ]),
    ).toEqual([{ status: 'queued', requested_by: admin.person.userId }]);
    expect(
      await rows(`select id from outbox_event where aggregate_id = $1`, [first.resetId]),
    ).toHaveLength(1);
    expect(
      await rows(
        `select actor_id, record_type from audit_event
          where action = 'auth.second_factor_reset.requested' and record_id = $1`,
        [await membershipOf(target.userId, target.organisationId)],
      ),
    ).toEqual([{ actor_id: admin.person.userId, record_type: 'membership' }]);
    expect((await look(admin, first.url)).json()).toMatchObject({
      reset: { resetId: first.resetId, status: 'queued', completedAt: null, failureCode: null },
    });
  });

  it('is refused once their own second factor is older than five minutes', async () => {
    const url = await path((await colleague()).organisationId, (await colleague()).userId);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + OLDER_THAN_STEP_UP_MS });
    try {
      const response = await ask(admin, url);

      expect(response.statusCode, response.body).toBe(HttpStatus.UNAUTHORIZED);
      expect(response.json()).toMatchObject({ code: 'STEP_UP_REQUIRED' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('is never for oneself', async () => {
    const url = await path(admin.person.organisationId, admin.person.userId);

    const response = await ask(admin, url);

    expect(response.statusCode, response.body).toBe(HttpStatus.FORBIDDEN);
  });

  it('is refused to a member who administers nothing', async () => {
    await stepUp(plain);
    const url = await path(member.organisationId, member.userId);

    // Hidden, as every company route is from who may not act there.
    expect((await ask(plain, url)).statusCode).toBe(HttpStatus.NOT_FOUND);
    expect((await look(plain, url)).statusCode).toBe(HttpStatus.NOT_FOUND);
  });

  it("is refused to another company's administrator, and for another company's member", async () => {
    const url = await path(member.organisationId, member.userId);
    // The member's id under the stranger's own company: there is no such member there.
    const borrowed = url.replace(member.organisationId, stranger.person.organisationId);

    expect((await ask(stranger, url)).statusCode).toBe(HttpStatus.NOT_FOUND);
    expect((await look(stranger, url)).statusCode).toBe(HttpStatus.NOT_FOUND);
    expect((await ask(stranger, borrowed)).statusCode).toBe(HttpStatus.NOT_FOUND);
    expect((await look(stranger, borrowed)).statusCode).toBe(HttpStatus.NOT_FOUND);
  });

  it("leaves the host's administrator to the host's administrator", async () => {
    // Somebody who administers the host company's people without being its administrator.
    const deputy = await signedIn(await people.colleague(PROJECT, host.person));
    await companyRole(deputy.person.userId, 'organisation_admin');
    await stepUp(deputy);
    const url = await path(host.person.organisationId, host.person.userId);

    const response = await ask(deputy, url);

    expect(response.statusCode, response.body).toBe(HttpStatus.FORBIDDEN);
  });

  it("leaves a person of two companies to the host's administrator", async () => {
    const shared = await colleague();
    const elsewhere = await people.secondCompany(shared, OTHER_PROJECT);
    const url = await path(shared.organisationId, shared.userId);

    const refused = await ask(admin, url);
    expect(refused.statusCode, refused.body).toBe(HttpStatus.FORBIDDEN);
    const accepted = await ask(host, url);
    expect(accepted.statusCode).toBe(HttpStatus.ACCEPTED);
    // Who may not reset this person does not see what became of a reset either.
    expect((await look(admin, url)).statusCode).toBe(HttpStatus.FORBIDDEN);
    // The one reset of this person shows wherever they are looked at.
    expect((await look(host, await path(elsewhere, shared.userId))).json()).toMatchObject({
      reset: { resetId: accepted.json<{ resetId: string }>().resetId, status: 'queued' },
    });
  });

  it('has nothing to reset for a person who never signed in', async () => {
    const invited = await colleague();
    await run(`update users set identity_id = null where id = $1`, [invited.userId]);

    const response = await ask(admin, await path(invited.organisationId, invited.userId));

    expect(response.statusCode, response.body).toBe(HttpStatus.CONFLICT);
    expect(response.json()).toMatchObject({ code: 'NOT_ACCEPTED' });
  });

  it('says so where the installation cannot reset factors', async () => {
    const there = await signedIn(admin.person, withoutReset);
    await stepUp(there, withoutReset);

    const response = await ask(there, await path(member.organisationId, member.userId));

    expect(response.statusCode, response.body).toBe(HttpStatus.CONFLICT);
    expect(response.json()).toMatchObject({ code: 'SECOND_FACTOR_RESET_UNAVAILABLE' });
  });

  it('is held by the database to somebody other than the person', async () => {
    const own = run(
      `insert into second_factor_reset (id, tenant_id, membership_id, user_id, requested_by)
       values ($1, $2, $3, $4, $4)`,
      [
        randomUUID(),
        TENANT,
        await membershipOf(member.userId, member.organisationId),
        member.userId,
      ],
    );

    await expect(own).rejects.toThrow('second_factor_reset_not_own');
  });
});

describe('the worker', () => {
  it("resets the person's factor at the provider, and records that it did", async () => {
    const target = await colleague();
    const { url, resetId } = await requested(target);
    const subjects: string[] = [];

    await deliver(resetId, (subject) => {
      subjects.push(subject);
      return Promise.resolve();
    });

    expect(subjects).toEqual([target.subject]);
    const { reset } = (await look(admin, url)).json<{ reset: Record<string, unknown> }>();
    expect(reset).toMatchObject({ status: 'succeeded', failureCode: null });
    expect(reset['completedAt']).not.toBeNull();
    expect(
      await rows(
        `select actor_type from audit_event
          where action = 'auth.second_factor_reset.done' and record_id = $1`,
        [await membershipOf(target.userId, target.organisationId)],
      ),
    ).toEqual([{ actor_type: 'system' }]);
  });

  it('tries again while the provider does not answer, and ends as failed after the last try', async () => {
    const target = await colleague();
    const { url, resetId } = await requested(target);
    const unavailable = () =>
      Promise.reject(new EffectFailure('RESET_PROVIDER_UNAVAILABLE', { retryable: true }));
    const status = async () =>
      (await look(admin, url)).json<{ reset: { status: string; failureCode: string | null } }>()
        .reset;

    // One after another: each delivery is the next attempt on the same row.
    await Array.from({ length: MAX_DELIVERY_ATTEMPTS - 1 }, (_, i) => i + 1).reduce(
      (earlier, attempt) =>
        earlier.then(async () => {
          await expect(deliver(resetId, unavailable, undefined, attempt)).rejects.toThrow();
          expect((await status()).status).toBe('queued');
        }),
      Promise.resolve(),
    );
    // The last delivery, even where an earlier one failed before it could write anything.
    await expect(deliver(resetId, unavailable, undefined, LAST)).rejects.toThrow();

    expect(await status()).toMatchObject({
      status: 'failed',
      failureCode: 'RESET_PROVIDER_UNAVAILABLE',
    });
    // A failed one does not stand in the way of asking again.
    expect((await requested(target)).resetId).not.toBe(resetId);
  });

  it('ends as failed when the provider never answers the last try', async () => {
    const { url, resetId } = await requested(await colleague());
    // As the real client does: it gives up when told to, and says the provider did not answer.
    const silent = (_subject: string, signal: AbortSignal) =>
      new Promise<void>((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          reject(new EffectFailure('RESET_PROVIDER_UNAVAILABLE', { retryable: true }));
        });
      });

    await expect(deliver(resetId, silent, SHORT_DEADLINE_MS, LAST)).rejects.toThrow();

    expect((await look(admin, url)).json()).toMatchObject({
      reset: { status: 'failed', failureCode: 'RESET_PROVIDER_UNAVAILABLE' },
    });
    expect(await failureActions(resetId)).toEqual(['auth.second_factor_reset.failed']);
  });

  it('ends as failed when our own side fails on the last try', async () => {
    const { url, resetId } = await requested(await colleague());
    const broken = () => Promise.reject(new Error('the note could not be written'));

    await expect(deliver(resetId, broken, undefined, LAST)).rejects.toThrow();

    expect((await look(admin, url)).json()).toMatchObject({
      reset: { status: 'failed', failureCode: 'RESET_INTERNAL_ERROR' },
    });
  });

  it('ends as failed when the last try cannot even read what to do', async () => {
    const { url, resetId } = await requested(await colleague());
    const unreadable = {
      current: () => {
        throw new Error('the request could not be read');
      },
    };

    await expect(
      deliver(resetId, undefined, undefined, LAST, { admin: unreadable }),
    ).rejects.toThrow();

    expect((await look(admin, url)).json()).toMatchObject({
      reset: { status: 'failed', failureCode: 'RESET_INTERNAL_ERROR' },
    });
  });

  it('ends as failed, and still tells the person, when the success cannot be recorded', async () => {
    const target = await colleague();
    const { url, resetId } = await requested(target);
    const writer = new AuditWriter();
    const audit: SecondFactorResetDependencies['audit'] = {
      record: (tx, entry) =>
        entry.action === 'auth.second_factor_reset.done'
          ? Promise.reject(new Error('the audit could not be written'))
          : writer.record(tx, entry),
    };
    const removed: FactorAdmin['resetSecondFactor'] = async (_subject, _signal, chooseRemoval) => {
      await chooseRemoval(['otp-1']);
    };

    await expect(deliver(resetId, removed, undefined, LAST, { audit })).rejects.toThrow();

    expect((await look(admin, url)).json()).toMatchObject({
      reset: { status: 'failed', failureCode: 'RESET_INTERNAL_ERROR', removalStarted: true },
    });
    expect(await toldAbout(resetId)).toHaveLength(1);
  });

  it.each([
    ['to read what to do', 2],
    ['to record the success', 3],
  ])('ends as failed when the last try gets no transaction %s', async (_stage, nth) => {
    const { url, resetId } = await requested(await colleague());
    const removed: FactorAdmin['resetSecondFactor'] = async (_subject, _signal, chooseRemoval) => {
      await chooseRemoval(['otp-1']);
    };

    await expect(deliver(resetId, removed, undefined, LAST, {}, nth)).rejects.toThrow();

    expect((await look(admin, url)).json()).toMatchObject({
      reset: { status: 'failed', failureCode: 'RESET_INTERNAL_ERROR' },
    });
  });

  it('audits a reset that failed after a removal was started, and tells the person', async () => {
    const target = await colleague();
    const { url, resetId } = await requested(target);

    await expect(deliver(resetId, unansweredAfter('removal'), undefined, LAST)).rejects.toThrow();

    expect((await look(admin, url)).json()).toMatchObject({
      reset: { status: 'failed', removalStarted: true },
    });
    expect(await failureActions(resetId)).toEqual([
      'auth.second_factor_reset.failed_after_removal_started',
    ]);
    expect(await toldAbout(resetId)).toEqual([{ user_id: target.userId }]);
  });

  it('remembers a removal from an earlier try when the last one fails before reaching it', async () => {
    const { url, resetId } = await requested(await colleague());
    await expect(deliver(resetId, unansweredAfter('removal'))).rejects.toThrow();
    await expect(deliver(resetId, unansweredAfter('nothing'), undefined, LAST)).rejects.toThrow();

    expect((await look(admin, url)).json()).toMatchObject({
      reset: { status: 'failed', removalStarted: true },
    });
  });

  it('gives a later try the factors the first one found, and no factor enrolled since', async () => {
    const { resetId } = await requested(await colleague());
    const chosen: (readonly string[])[] = [];
    const found =
      (ids: readonly string[]): FactorAdmin['resetSecondFactor'] =>
      async (_subject, _signal, chooseRemoval) => {
        chosen.push(await chooseRemoval(ids));
        throw new EffectFailure('RESET_PROVIDER_UNAVAILABLE', { retryable: true });
      };

    await expect(deliver(resetId, found(['otp-1', 'codes-1']))).rejects.toThrow();
    await expect(deliver(resetId, found(['otp-new']))).rejects.toThrow();

    expect(chosen).toEqual([
      ['otp-1', 'codes-1'],
      ['otp-1', 'codes-1'],
    ]);
  });

  it('keeps an empty choice, and notes no removal for it', async () => {
    const { url, resetId } = await requested(await colleague());
    const chosen: (readonly string[])[] = [];
    const found =
      (ids: readonly string[]): FactorAdmin['resetSecondFactor'] =>
      async (_subject, _signal, chooseRemoval) => {
        chosen.push(await chooseRemoval(ids));
        throw new EffectFailure('RESET_PROVIDER_UNAVAILABLE', { retryable: true });
      };

    await expect(deliver(resetId, found([]))).rejects.toThrow();
    await expect(deliver(resetId, found(['otp-new']), undefined, LAST)).rejects.toThrow();

    expect(chosen).toEqual([[], []]);
    expect((await look(admin, url)).json()).toMatchObject({
      reset: { status: 'failed', removalStarted: false },
    });
  });

  it('keeps the note of a removal when the worker dies before the try ends', async () => {
    const target = await colleague();
    const { resetId } = await requested(target);
    await expect(deliver(resetId, unansweredAfter('removal'))).rejects.toThrow();
    // What a dead worker leaves: a running job whose lease ran out, as often as a job may.
    await run(
      `update second_factor_reset set status = 'running', lease_token = gen_random_uuid(),
          lease_until = now() - interval '1 second', expired_leases = 10 where id = $1`,
      [resetId],
    );

    await expect(deliver(resetId, unansweredAfter('nothing'))).rejects.toThrow();

    expect(await failureActions(resetId)).toEqual([
      'auth.second_factor_reset.failed_after_removal_started',
    ]);
    expect(await toldAbout(resetId)).toEqual([{ user_id: target.userId }]);
  });

  it('tells the person in the app when their factor was reset, and nobody else', async () => {
    const target = await colleague();
    const { resetId } = await requested(target);

    await deliver(resetId, () => Promise.resolve());

    expect(await toldAbout(resetId)).toEqual([{ user_id: target.userId }]);
  });

  it('tells it on both channels, and neither can be switched off', () => {
    expect(NOTIFICATION_CLASSES[secondFactorRemovedNotification.class]).toMatchObject({
      inAppLocked: true,
      emailLocked: true,
      emailByDefault: true,
    });
  });

  it('shows a reset only to the person it was about', async () => {
    const target = await colleague();
    const { resetId } = await requested(target);
    const seenBy = async (userId: string) => {
      const viewer = {
        tenantId: TENANT,
        userId,
        organisationId: target.organisationId,
        locale: 'en' as const,
      };
      const seen = await describeSecondFactorResets(database)(viewer, [
        { type: SECOND_FACTOR_RESET_RECORD, id: resetId },
      ]);
      return [...seen.keys()];
    };

    expect(await seenBy(target.userId)).toEqual([resetId]);
    expect(await seenBy(admin.person.userId)).toEqual([]);
  });

  it('fails, and says why, when it was given no client for the provider', async () => {
    const { url, resetId } = await requested(await colleague());

    await expect(deliver(resetId)).rejects.toThrow();

    expect((await look(admin, url)).json()).toMatchObject({
      reset: { status: 'failed', failureCode: 'RESET_NOT_CONFIGURED' },
    });
  });

  it('is the only one told who a person is at the provider, within its own tenant', async () => {
    const question = sql`select second_factor_reset_subject(${member.userId}::uuid, ${ISSUER}) as s`;
    const answer = async (tenantId: string, asRequest: boolean) =>
      database.withTenant(tenantId, async (tx) => {
        if (asRequest) {
          await tx.execute(sql`select set_config('app.principal_keys', 'someone', true)`);
        }
        return (await tx.execute<{ s: string | null }>(question)).rows[0]?.s;
      });

    expect(await answer(TENANT, false)).toBe(member.subject);
    expect(await answer(TENANT, true)).toBeNull();
    expect(await answer(randomUUID(), false)).toBeNull();
  });
});
