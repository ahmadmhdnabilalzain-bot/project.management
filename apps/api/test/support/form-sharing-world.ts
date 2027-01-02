/**
 * What the sharing of submitted forms needs on top of the form-filling world: more companies and
 * places, the activation event, and ways to make two requests meet.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { expect, vi } from 'vitest';
import type { ShippedForm } from '../../src/modules/forms/seed/system-checklists.js';
import { SystemFormSeeder } from '../../src/modules/forms/seed/system-form-seeder.js';
import { formReadersOnActivationConsumer } from '../../src/modules/forms/submissions/share-on-activation.consumer.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { RecordGrantService } from '../../src/platform/grants/record-grant.service.js';
import { recordingLogger, signedEnvelopeFor } from '../events/support.js';
import {
  PROJECT,
  TENANT,
  app,
  client,
  company,
  database,
  filler,
  fixture,
  run,
} from './form-filling-world.js';
import { applyUnit } from './migration-stepping.js';
import type { Person } from './seats.js';

/** Seeds a form of the test's own beside the shipped ones, as the installation's upgrade does. */
export async function seedForm(document: ShippedForm['document'], seedVersion = 1): Promise<void> {
  await app.app
    .get(SystemFormSeeder)
    .seed({ tenantId: TENANT, hostOrgId: client.organisationId }, [{ seedVersion, document }]);
}

/** Another company on the project, active unless the test moves it. */
export const join = (partyType: string, role: string): Promise<Person> => company(partyType, role);

export const setStatus = (person: Person, status: 'active' | 'suspended') =>
  run(`update participants set status = $2 where id = $1`, [person.participantId, status]);

/** The event of an activation, delivered to the consumer that shares the forms. */
export async function announceActivation(person: Person): Promise<void> {
  const payload = {
    participant_id: person.participantId,
    organisation_id: person.organisationId,
  };
  const consumer = formReadersOnActivationConsumer({
    database,
    grants: new RecordGrantService(new AuditWriter()),
    logger: recordingLogger(),
  });
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const envelope = await signedEnvelopeFor(consumer.name, keys, {
    eventId: randomUUID(),
    eventType: 'participant.activated.v1',
    tenantId: TENANT,
    projectId: PROJECT,
    aggregateType: 'participant',
    aggregateId: person.participantId,
    payload,
    actor: { type: 'user', id: person.userId },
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
}

/** Which companies hold a read-only copy of a form. */
export async function copyHolders(submissionId: string): Promise<string[]> {
  const { rows } = await run(
    `select org_id from record_party_grant where record_type = 'form_submission'
       and record_id = $1 and grant_role = 'copy'`,
    [submissionId],
  );
  return (rows as { org_id: string }[]).map((row) => row.org_id).sort();
}

/** Limits a person to trades and places, as the project's administrator does. */
export const limit = (person: Person, disciplines: unknown, locations: unknown) =>
  run(
    `update project_member_roles set abac_conditions =
       jsonb_build_object('disciplines', $2::jsonb, 'locations', $3::jsonb)
     where project_member_id = (select id from project_members where user_id = $1)`,
    [person.userId, JSON.stringify(disciplines), JSON.stringify(locations)],
  );

/** Another building of the site, made once. */
let second: Promise<string> | undefined;
export const secondPlace = (): Promise<string> =>
  (second ??= run(
    `insert into location_nodes (tenant_id, project_id, node_type, code, name_en, path, depth,
       created_by, updated_by)
     values ($1, $2, 'building', 'B2X', 'Block 2', '/B2X', 0, $3, $3) returning id`,
    [TENANT, PROJECT, filler.userId],
  ).then(({ rows }) => (rows[0] as { id: string }).id));

/** Runs statements as the schema owner in one transaction, as a migration does. */
export async function asMigrator(statements: readonly string[]): Promise<void> {
  const url = new URL(fixture.adminPool.options.connectionString ?? '');
  url.username = 'pm_migrator';
  url.password = 'pm_migrator_dev';
  const owner = new pg.Pool({ connectionString: url.toString(), max: 1 });
  try {
    await applyUnit(owner, { stopBefore: 0, statements });
  } finally {
    await owner.end();
  }
}

/** How many sessions of the database wait for a lock. */
const untilWaiting = (count: number) =>
  vi.waitFor(
    async () => {
      const { rows } = await run(
        `select count(*)::int as waiting from pg_stat_activity where wait_event_type = 'Lock'`,
      );
      expect(rows).toEqual([{ waiting: count }]);
    },
    { timeout: 15_000, interval: 20 },
  );

/**
 * Starts each request while another transaction holds a lock, the next once the one before waits,
 * and lets go only when all of them wait: so they truly overlap, whatever the machine's speed.
 */
export async function whileHeld<T>(
  lock: string,
  requests: readonly (() => Promise<T>)[],
  values: readonly unknown[] = [],
): Promise<T[]> {
  const holder = await fixture.adminPool.connect();
  try {
    await holder.query('begin');
    await holder.query(lock, [...values]);
    const started: Promise<T>[] = [];
    for (const request of requests) {
      started.push(request());
      await untilWaiting(started.length);
    }
    await holder.query('commit');
    return await Promise.all(started);
  } catch (error) {
    // The connection goes back to the pool: it must not take the lock with it.
    await holder.query('rollback');
    throw error;
  } finally {
    holder.release();
  }
}

/** Runs requests that all wait for the form's row. */
export const atOnce = <T>(
  submissionId: string,
  requests: readonly (() => Promise<T>)[],
): Promise<T[]> =>
  whileHeld('select id from form_submissions where id = $1 for update', requests, [submissionId]);
