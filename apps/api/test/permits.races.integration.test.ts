/**
 * What a permit refuses when things change under a command: a second request at once, a company
 * suspended between two steps, and a file that arrives after the permit was sent.
 */
import { describe, expect, it } from 'vitest';
import {
  aCommandWaits,
  act,
  active,
  decide,
  file,
  holder,
  holding,
  issuer,
  ok,
  PROJECT,
  prepared,
  read,
  refused,
  run,
  send,
  submit,
  usePermitWorld,
} from './support/permit-world.js';

usePermitWorld();

describe('a permit that has been sent', () => {
  it('takes no further file, by upload or by change', async () => {
    const id = await prepared();
    const late = await file(id);
    await ok(submit(id));
    await refused(act(holder, id, '', { files: { rams: late } }, 'PATCH'), 422, 'PTW_NOT_EDITABLE');
    const upload = await send(holder, 'POST', '/attachments', {
      recordType: 'ptw',
      recordId: id,
      filename: 'late.pdf',
      contentType: 'application/pdf',
      sizeBytes: 10,
    });
    await refused(Promise.resolve(upload), 422, 'ATTACHMENT_RECORD_CLOSED');
  });

  it('is not issued once its company is suspended', async () => {
    const id = await prepared();
    await ok(submit(id));
    const stepBefore = (await read(issuer, id)).openStep;
    expect(stepBefore).not.toBeNull();
    const standing = (status: string) =>
      run(`update participants set status = $2 where id = $1`, [holder.participantId, status]);
    await standing('suspended');
    try {
      await refused(decide(issuer, id), 403);
      const { rows } = await run('select status from ptw_permits where id = $1', [id]);
      expect(rows).toEqual([{ status: 'pending_checks' }]);
    } finally {
      await standing('active');
    }
    await ok(decide(issuer, id));
  });
});

describe('two requests at once', () => {
  it('makes a command wait for the permit and then judge what the other wrote', async () => {
    const id = await active();
    const commit = await holding(
      `update ptw_permits set row_version = row_version + 1 where id = '${id}'`,
    );
    const second = act(holder, id, '/suspend', { reason: 'Unsafe.' });
    try {
      await aCommandWaits();
    } finally {
      await commit();
    }
    await refused(second, 409);
  });

  it('weighs the overlaps of one project one permit at a time', async () => {
    const id = await prepared();
    await ok(submit(id));
    await ok(decide(issuer, id));
    const commit = await holding(
      `select pg_advisory_xact_lock(hashtextextended('ptw.places:${PROJECT}', 0))`,
    );
    const taken = act(holder, id, '/accept');
    try {
      await aCommandWaits();
    } finally {
      await commit();
    }
    await ok(taken);
  });
});
