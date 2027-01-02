/**
 * A stop of a consultant or of the client side stays until somebody who may lift it lifts it: the
 * end of the permit's time does not lift it (leader's ruling on M08). Through real sessions, and
 * against the database itself.
 */
import { permitListSchema } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { ENDED_PERMITS_SQL } from '../src/modules/hse/permits/permit-expiry.job.js';
import {
  act,
  active,
  adviser,
  appDatabase,
  authoriser,
  colleague,
  decide,
  endNow,
  get,
  holder,
  issuer,
  newPlace,
  ok,
  prepared,
  PROJECT,
  read,
  refused,
  run,
  submit,
  TENANT,
  usePermitWorld,
} from './support/permit-world.js';

usePermitWorld();

const STOP = { reason: 'Unsafe.' };
const STANDS = 'PTW_STOP_STANDS';
const second = () => colleague(adviser, 'consultant_hse_adviser');

const write = (organisationId: string, statement: string) =>
  appDatabase()
    .withScope({ tenantId: TENANT, projectId: PROJECT, partyOrgId: organisationId }, (tx) =>
      tx.execute(statement as never),
    )
    .then(() => 'written')
    .catch((error: unknown) => String((error as { cause?: unknown }).cause ?? error));

const EXPIRE = `status = 'expired', suspended_reason = null, suspended_by = null,
  suspended_org_id = null, suspended_at = null`;

const listed = async (status: string): Promise<string[]> => {
  const response = await get(holder, `/permits?status=${status}&limit=100`);
  return permitListSchema.parse(response.json()).items.map((item) => item.id);
};

const swept = async (): Promise<string[]> => {
  const later = new Date(Date.now() + 1_000);
  const { rows } = await run(ENDED_PERMITS_SQL, [later, 200, null, null]);
  return (rows as { id: string }[]).map((row) => row.id);
};

describe('a consultant’s stop past the permit’s end', () => {
  it('still stands, holds the place, and ends the permit only when lifted', async () => {
    const place = await newPlace();
    const stopped = await active({ place });
    await ok(act(adviser, stopped, '/suspend', STOP));
    await endNow(stopped);

    expect(await read(holder, stopped)).toMatchObject({ status: 'suspended', usableNow: false });
    expect(await listed('suspended')).toContain(stopped);
    expect(await listed('expired')).not.toContain(stopped);
    expect(await swept()).not.toContain(stopped);
    const next = await prepared({ place });
    await refused(submit(next), 422, STANDS);
    await refused(act(authoriser, stopped, '/lift-suspension'), 403);
    await refused(
      act(holder, stopped, '/close', { handbackNote: 'Done.', siteLeftSafe: true }),
      422,
      'PTW_NOT_ACTIVE',
    );

    await ok(act(await second(), stopped, '/lift-suspension'));
    expect(await read(holder, stopped)).toMatchObject({
      status: 'expired',
      suspendedReason: null,
    });
    await ok(act(holder, next, '/readings', { kind: 'hot_work_area_cleared' }));
    await ok(submit(next));
  });

  it('is not written away or moved by a contractor, before the end or after it', async () => {
    const stopped = await active();
    await ok(act(adviser, stopped, '/suspend', STOP));
    const elsewhere = await newPlace();
    const attempts = [
      EXPIRE,
      `status = 'expired'`,
      `location_node_id = '${elsewhere}'`,
      `valid_to = now() + interval '1 minute'`,
    ];
    for (const change of attempts) {
      const got = await write(
        holder.organisationId,
        `update ptw_permits set ${change} where id = '${stopped}'`,
      );
      expect(got, change).not.toBe('written');
    }
    await endNow(stopped);
    const got = await write(
      holder.organisationId,
      `update ptw_permits set ${EXPIRE} where id = '${stopped}'`,
    );
    expect(got).toContain('does not lift that stop');
  });

  it('is not so for a contractor’s own stop, which ends with the permit', async () => {
    const place = await newPlace();
    const stopped = await active({ place });
    await ok(act(holder, stopped, '/suspend', STOP));
    await endNow(stopped);

    expect(await read(holder, stopped)).toMatchObject({ status: 'expired' });
    expect(await swept()).toContain(stopped);
    await refused(act(adviser, stopped, '/lift-suspension'), 422, 'PTW_PAST_VALIDITY');
    await ok(submit(await prepared({ place })));
  });
});

describe('a stop on a permit that is issued and not yet taken over', () => {
  async function issued(): Promise<string> {
    const id = await prepared();
    await ok(submit(id));
    await ok(decide(issuer, id));
    return id;
  }

  it('keeps it from going to work, and lifting gives it back as issued', async () => {
    const id = await issued();
    await ok(act(adviser, id, '/suspend', STOP));
    await refused(act(holder, id, '/accept'), 422, 'PTW_NOT_ISSUED');

    await ok(act(holder, id, '/readings', { kind: 'hot_work_area_cleared' }));
    await ok(act(await second(), id, '/lift-suspension'));
    expect(await read(holder, id)).toMatchObject({ status: 'issued', usableNow: false });
    await ok(act(holder, id, '/accept'));
    expect(await read(holder, id)).toMatchObject({ status: 'active' });
  });

  it('gives it back as issued also after a consultant took over a contractor’s stop', async () => {
    const id = await issued();
    await ok(act(holder, id, '/suspend', STOP));
    await ok(act(adviser, id, '/suspend', STOP));
    await ok(act(holder, id, '/readings', { kind: 'hot_work_area_cleared' }));
    await ok(act(await second(), id, '/lift-suspension'));
    expect(await read(holder, id)).toMatchObject({ status: 'issued' });
  });
});
