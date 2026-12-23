import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startPostgres, type PostgresFixture } from './support/infrastructure.js';
import { databaseUpTo, type PartlyMigrated } from './support/migrate-up-to.js';

/** The timer split (draft P-TMR) on databases that already hold timers written under 0011 and 0014. */
const ORG = randomUUID();
const PERSON = randomUUID();
const PARTICIPANT = randomUUID();
const CONTRACT = randomUUID();

let postgres: PostgresFixture;
let scratch: string;
let databases = 0;
const opened: PartlyMigrated[] = [];

beforeAll(async () => {
  postgres = await startPostgres();
  scratch = mkdtempSync(join(tmpdir(), 'workflow-timer-move-'));
});

afterAll(async () => {
  for (const database of opened) {
    await database.close();
  }
  rmSync(scratch, { recursive: true, force: true });
  await postgres.stop();
});

const FAMILIES = {
  wsh: 'workflow_instance',
  grt: 'grt_workflow_instance',
  con: 'con_workflow_instance',
} as const;
type RecordClass = keyof typeof FAMILIES;

/** A database at `lastIndex` with one open instance per class, as that release stored it. */
async function databaseWithInstances(lastIndex: 11 | 14) {
  databases += 1;
  const database = await databaseUpTo(
    postgres,
    scratch,
    `timer_move_${String(databases)}`,
    lastIndex,
  );
  opened.push(database);
  const [tenant, project, record] = [randomUUID(), randomUUID(), randomUUID()];
  await database.admin.query(`insert into tenants (id, name) values ($1, 'T')`, [tenant]);
  await database.admin.query(`insert into projects (id, tenant_id, name) values ($1, $2, 'P')`, [
    project,
    tenant,
  ]);
  await database.admin.query(
    `insert into workflow_template_version (tenant_id, template_key, version, definition, definition_hash)
     values ($1, 'wf.move', 1, '{}', repeat('a', 64))`,
    [tenant],
  );
  const instances = { wsh: randomUUID(), grt: randomUUID(), con: randomUUID() };
  for (const [recordClass, table] of Object.entries(FAMILIES)) {
    const extra: Record<string, string> = {
      ...(lastIndex === 14 ? { submitter_ids: JSON.stringify([PERSON]) } : {}),
      ...(recordClass === 'con' ? { contract_id: CONTRACT } : {}),
    };
    const columns = Object.keys(extra).map((column) => `, ${column}`);
    const values = Object.keys(extra).map((_, index) => `, $${String(index + 7)}`);
    await database.admin.query(
      `insert into ${table} (id, tenant_id, project_id, record_type, record_id, template_key, template_version,
         cycle, status, submitter_id, submitter_organisation_id, facts_public, plan, extra_constraints,
         deemed_provision, row_version${columns.join('')})
       values ($1, $2, $3, 'submittal', $4, 'wf.move', 1, 1, 'open', $5, $6, '{}', '{}', '[]', false, 1${values.join('')})`,
      [
        instances[recordClass as RecordClass],
        tenant,
        project,
        record,
        PERSON,
        ORG,
        ...Object.values(extra),
      ],
    );
  }
  const timer = async (
    recordClass: RecordClass,
    extra: Record<string, unknown> = {},
    instanceId: string = instances[recordClass],
  ): Promise<string> => {
    const stepId = randomUUID();
    // The step the timer counts down, as the engine wrote it. An unknown instance has none.
    if (instanceId === instances[recordClass]) {
      const step: Record<string, unknown> = {
        id: stepId,
        tenant_id: tenant,
        project_id: project,
        instance_id: instanceId,
        step_key: stepId,
        stage_index: 0,
        cycle: 1,
        status: 'open',
        candidates: '[]',
        ...(recordClass === 'grt' ? { record_type: 'submittal', record_id: record } : {}),
        ...(recordClass === 'con' ? { contract_id: CONTRACT } : {}),
      };
      const table = FAMILIES[recordClass].replace('instance', 'step');
      await database.admin.query(
        `insert into ${table} (${Object.keys(step).join(', ')})
         values (${Object.keys(step)
           .map((_, index) => `$${String(index + 1)}`)
           .join(', ')})`,
        Object.values(step),
      );
    }
    const row = {
      id: randomUUID(),
      tenant_id: tenant,
      project_id: project,
      instance_class: recordClass,
      instance_id: instanceId,
      step_id: stepId,
      kind: 'breach',
      level: 0,
      fire_at: '2030-01-01T00:00:00Z',
      status: 'pending',
      party_org_id: ORG,
      participant_id: PARTICIPANT,
      ...extra,
    };
    const names = Object.keys(row);
    await database.admin.query(
      `insert into workflow_timer (${names.join(', ')})
       values (${names.map((_, index) => `$${String(index + 1)}`).join(', ')})`,
      Object.values(row),
    );
    return row.id;
  };
  return { database, record, timer };
}

const rows = async <T extends pg.QueryResultRow>(pool: pg.Pool, text: string): Promise<T[]> =>
  (await pool.query<T>(text)).rows;

describe('moving timers written by an earlier release', () => {
  it('puts each timer in the family of its class with its record or contract', async () => {
    const { database, record, timer } = await databaseWithInstances(11);
    const wsh = await timer('wsh', { status: 'fired', fired_at: '2029-01-01T00:00:00Z' });
    const grt = await timer('grt');
    const con = await timer('con', { status: 'cancelled' });

    await database.finish();

    expect(await rows(database.admin, `select id, status from workflow_timer`)).toEqual([
      { id: wsh, status: 'fired' },
    ]);
    expect(
      await rows(database.admin, `select id, status, record_id from grt_workflow_timer`),
    ).toEqual([{ id: grt, status: 'pending', record_id: record }]);
    expect(
      await rows(database.admin, `select id, status, contract_id from con_workflow_timer`),
    ).toEqual([{ id: con, status: 'cancelled', contract_id: CONTRACT }]);
    const kept = await rows<{ timer_id: string; attempts: number }>(
      database.admin,
      `select timer_id, attempts from workflow_timer_attempt order by timer_id`,
    );
    expect(kept).toEqual([wsh, grt, con].sort().map((id) => ({ timer_id: id, attempts: 0 })));
  });

  it('keeps the failure count, parks what was parked and closes the error code list', async () => {
    const { database, timer } = await databaseWithInstances(14);
    const parked = await timer('con', {
      status: 'failed',
      attempts: 8,
      last_error_code: 'TypeError',
    });
    const waiting = await timer('grt', {
      attempts: 2,
      next_attempt_at: '2030-02-01T00:00:00Z',
      last_error_code: '40001',
    });

    await database.finish();

    const kept = await rows(
      database.admin,
      `select timer_id, attempts, next_attempt_at, parked_at is not null as parked, last_error_code
         from workflow_timer_attempt order by attempts desc`,
    );
    expect(kept).toEqual([
      {
        timer_id: parked,
        attempts: 8,
        next_attempt_at: null,
        parked: true,
        last_error_code: 'UNEXPECTED',
      },
      {
        timer_id: waiting,
        attempts: 2,
        next_attempt_at: new Date('2030-02-01T00:00:00Z'),
        parked: false,
        last_error_code: 'DATABASE_ERROR',
      },
    ]);
    expect(await rows(database.admin, `select status from con_workflow_timer`)).toEqual([
      { status: 'pending' },
    ]);
  });

  it('releases a timer that an earlier release parked for lost access', async () => {
    const { database, timer } = await databaseWithInstances(14);
    const hidden = await timer('grt', {
      status: 'failed',
      attempts: 8,
      last_error_code: 'NO_ACCESS',
    });
    const broken = await timer('con', {
      status: 'failed',
      attempts: 8,
      last_error_code: 'TypeError',
    });

    await database.finish();

    const kept = await rows(
      database.admin,
      `select timer_id, parked_at is not null as parked, access_lost_at is not null as lost,
              error_attempts from workflow_timer_attempt order by parked`,
    );
    expect(kept).toEqual([
      { timer_id: hidden, parked: false, lost: true, error_attempts: 0 },
      { timer_id: broken, parked: true, lost: false, error_attempts: 8 },
    ]);
  });

  it.each(['con', 'grt'] as const)(
    'stops, changing nothing, on a %s timer whose instance is unknown',
    async (recordClass) => {
      const { database, timer } = await databaseWithInstances(11);
      await timer(recordClass, {}, randomUUID());

      await expect(database.finish()).rejects.toHaveProperty(
        'cause.constraint',
        'workflow_timer_move_needs_instance',
      );
      expect(await rows(database.admin, `select instance_class from workflow_timer`)).toEqual([
        { instance_class: recordClass },
      ]);
    },
  );
});
