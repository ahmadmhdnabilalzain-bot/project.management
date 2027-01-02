/**
 * A permit that ended (M08-1a): what the commands, the database, the timer login and the expiry
 * sweep do with it.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import pg from 'pg';
import { buildPermitWorkflow, permitRegistration } from '../src/modules/hse/index.js';
import {
  ENDED_PERMITS_SQL,
  type EndedPermit,
  permitExpiryJob,
} from '../src/modules/hse/permits/permit-expiry.job.js';
import { WorkflowRegistry } from '../src/modules/platform/workflow/index.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import {
  act,
  active,
  adviser,
  as,
  BASE,
  endNow,
  fixture,
  headersOf,
  holder,
  issuer,
  ok,
  prepared,
  read,
  refused,
  run,
  submit,
  usePermitWorld,
  appDatabase,
} from './support/permit-world.js';

usePermitWorld();

/** The login of the timers, as the worker holds it. */
function timerPool(): pg.Pool {
  const url = new URL(fixture.adminPool.options.connectionString ?? '');
  url.username = 'pm_timer';
  url.password = 'pm_timer_dev';
  return new pg.Pool({ connectionString: url.toString(), max: 1 });
}

describe('a permit that ended', () => {
  it('reads as expired and takes no command, before the sweep has run', async () => {
    const id = await active();
    await endNow(id);
    expect(await read(holder, id)).toMatchObject({ status: 'expired', usableNow: false });
    for (const [person, path, body] of [
      [adviser, '/suspend', { reason: 'Stop.' }],
      [holder, '/close', { handbackNote: 'Done.', siteLeftSafe: true }],
      [holder, '/accept', {}],
      [holder, '/readings', { kind: 'hot_work_area_cleared' }],
    ] as const) {
      await refused(act(person, id, path, body), 422, 'PTW_PAST_VALIDITY');
    }
  });

  it('cannot be issued after its end', async () => {
    const id = await prepared();
    await ok(submit(id));
    const { openStep } = await read(issuer, id);
    if (openStep === null) throw new Error('No open step for the issuer.');
    await endNow(id);
    const browser = await as(issuer);
    await refused(
      browser.request(
        'POST',
        `${BASE}/workflow/steps/${openStep.stepId}/decisions`,
        headersOf(openStep.rowVersion, randomUUID()),
        undefined,
        { outcome: 'approved' },
      ),
      422,
      'PTW_PAST_VALIDITY',
    );
  });

  it('is held by the database: no revival, no longer end, no change of a closed one', async () => {
    const id = await active();
    await endNow(id);
    await expect(
      run(`update ptw_permits set status = 'suspended' where id = $1`, [id]),
    ).rejects.toThrow();
    await expect(
      run(
        `update ptw_permits set status = 'expired', valid_to = now() + interval '1 hour'
             where id = $1`,
        [id],
      ),
    ).rejects.toThrow();
    await run(`update ptw_permits set status = 'expired' where id = $1`, [id]);
    await expect(
      run(`update ptw_permits set status = 'active' where id = $1`, [id]),
    ).rejects.toThrow();
  });

  it('is found by the timer login, which reads ids and ends and changes nothing', async () => {
    const id = await active();
    await endNow(id);
    const pool = timerPool();
    try {
      const { rows } = await pool.query<EndedPermit>(ENDED_PERMITS_SQL, [
        new Date(),
        500,
        null,
        null,
      ]);
      expect(rows.map((row) => row.id)).toContain(id);
      await expect(pool.query('select description from ptw_permits')).rejects.toThrow(/permission/);
      await expect(pool.query(`update ptw_permits set status = 'expired'`)).rejects.toThrow(
        /permission/,
      );
    } finally {
      await pool.end();
    }
  });

  it('is written down by the sweep, which closes its approval and passes over the others', async () => {
    const running = await active();
    const late = await prepared();
    await ok(submit(late));
    await endNow(late);
    const pool = timerPool();
    const registry = new WorkflowRegistry(['ptw'], () => true);
    registry.register(permitRegistration(buildPermitWorkflow(new AuditWriter())));
    const logger = { info: () => undefined, warn: () => undefined, error: () => undefined };
    const job = permitExpiryJob.create({
      database: appDatabase(),
      timers: { pool, registry, deemedWithheldBefore: new Date(0) },
      logger,
    } as never);
    if (!('run' in job)) throw new Error('The job is not available.');
    try {
      await job.run({
        signal: new AbortController().signal,
        // Nothing kept from an earlier run: the pass starts at the oldest.
        state: { read: () => Promise.resolve(undefined), write: () => Promise.resolve() },
      });
    } finally {
      await pool.end();
    }
    const { rows } = await run(
      `select p.id, p.status, i.status as approval from ptw_permits p
         left join workflow_instance i on i.id = p.workflow_instance_id where p.id = any($1)`,
      [[running, late]],
    );
    expect(rows).toContainEqual({ id: running, status: 'active', approval: 'closed' });
    expect(rows).toContainEqual({ id: late, status: 'expired', approval: 'closed' });
  });
});
