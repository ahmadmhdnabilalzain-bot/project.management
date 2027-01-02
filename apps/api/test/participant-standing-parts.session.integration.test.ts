import type { Participation } from '@pm/contracts';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ParticipantService } from '../src/modules/tenancy/services/participant.service.js';
import { describeAppointments } from '../src/modules/tenancy/tenancy.notifications.js';
import {
  installation,
  admin,
  host,
  client,
  builder,
  rows,
  get,
  post,
  made,
  invited,
  participantsOf,
  appoint,
  project,
  provider,
  suspension,
  reinstatement,
  statusOf,
  auditOf,
  toldTo,
  openInstallation,
  closeInstallation,
} from './support/participant-standing-fixture.js';

/** A company that holds several parts on a project is stopped and brought back as a whole. */
beforeAll(openInstallation);
afterAll(closeInstallation);

const tenantOf = async (organisationId: string) =>
  String(
    (await rows('select tenant_id from organisations where id = $1', [organisationId]))[0]?.[
      'tenant_id'
    ],
  );

describe('a company that holds several parts', () => {
  const reason = { reason: 'Insurance lapsed' };
  let tower: Awaited<ReturnType<typeof project>>;
  let main: string;
  let enabling: string;
  let ended: string;

  const appointment = (projectId: string, partyType: string) =>
    post(host, participantsOf(projectId), { organisationId: builder.id, partyType });
  const set = (participantId: string, status: string) =>
    rows('update participants set status = $2 where id = $1', [participantId, status]);

  beforeAll(async () => {
    await admin.query(
      `update organisations
          set party_types = party_types || '{enabling_contractor,nominated_subcontractor}'
        where id = $1`,
      [builder.id],
    );
  });

  beforeEach(async () => {
    tower = await project();
    main = tower.contractor.participantId;
    enabling = (await appoint(tower.id, builder, 'enabling_contractor')).participantId;
    ended = (await appoint(tower.id, builder, 'nominated_subcontractor')).participantId;
    await set(ended, 'removed');
  });

  it('is suspended in all of them, and told once with the name of the project', async () => {
    const before = await toldTo(builder.id, 'tenancy.company_suspended');

    const done = await made<Participation>(host, suspension(tower.id, enabling), reason);

    expect(done).toMatchObject({ participantId: enabling, status: 'suspended' });
    expect([await statusOf(main), await statusOf(enabling), await statusOf(ended)]).toEqual([
      'suspended',
      'suspended',
      'removed',
    ]);
    expect(await auditOf(main)).toEqual(['participant.suspended']);
    expect(await auditOf(ended)).toEqual([]);
    const after = await toldTo(builder.id, 'tenancy.company_suspended');
    expect(after).toHaveLength(before.length + 1);

    const feed = await get(builder.administrator, '/me/notifications?language=en');
    expect(feed.statusCode, feed.body).toBe(200);
    expect(feed.json<{ data: unknown[] }>().data[0]).toMatchObject({
      typeKey: 'tenancy.company_suspended',
      record: { type: 'participant', id: enabling, projectName: 'Tower' },
    });
  });

  it('is brought back in exactly the parts that suspension stopped', async () => {
    // Stopped before, by something else: the reinstatement is not for this one.
    await set(ended, 'suspended');
    await made(host, suspension(tower.id, main), reason);

    await made(host, reinstatement(tower.id, enabling), reason);

    expect([await statusOf(main), await statusOf(enabling), await statusOf(ended)]).toEqual([
      'active',
      'active',
      'suspended',
    ]);
  });

  it('gets no new part and no waiting part while suspended', async () => {
    await set(enabling, 'invited');
    await made(host, suspension(tower.id, main), reason);

    const appointed = await appointment(tower.id, 'nominated_subcontractor');
    const activated = await post(host, `${participantsOf(tower.id)}/${enabling}/activation`);

    for (const response of [appointed, activated]) {
      expect(response.statusCode, response.body).toBe(409);
      expect(response.json()).toMatchObject({ code: 'COMPANY_SUSPENDED' });
    }
    expect(await statusOf(enabling)).toBe('invited');

    await made(host, reinstatement(tower.id, main), reason);
    await made(host, `${participantsOf(tower.id)}/${enabling}/activation`);
  });

  // An appointment that would only wait for acceptance is refused too, not left waiting.
  it('is not even invited into a new part while suspended', async () => {
    await made(host, suspension(tower.id, main), reason);

    const invitation = provider(ParticipantService).invite(
      { tenantId: await tenantOf(builder.id), actorUserId: host.userId },
      { projectId: tower.id, organisationId: builder.id, partyType: 'nominated_subcontractor' },
    );

    await expect(invitation).rejects.toMatchObject({ code: 'COMPANY_SUSPENDED' });
  });

  it('is not left the client it is through another of its parts', async () => {
    await admin.query(
      `update organisations set party_types = party_types || '{cost_consultant}' where id = $1`,
      [client.id],
    );
    const other = await appoint(tower.id, client, 'cost_consultant');

    const response = await post(host, suspension(tower.id, other.participantId), reason);

    expect(response.statusCode, response.body).toBe(409);
    expect(response.json()).toMatchObject({ code: 'LAST_CLIENT_COMPANY' });
  });

  /**
   * Holds the project's appointments as a suspension or an appointment does, starts the request,
   * and changes the register before letting it through.
   */
  async function behind<T>(
    projectId: string,
    request: () => Promise<T>,
    change: (holder: pg.PoolClient) => Promise<unknown>,
  ): Promise<T> {
    const holder = await admin.connect();
    let pending: Promise<T> | undefined;
    try {
      await holder.query('begin');
      await holder.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `project_participants:${projectId}`,
      ]);
      pending = request();
      await expect
        .poll(
          async () =>
            (await rows(`select 1 from pg_locks where locktype = 'advisory' and not granted`))
              .length,
          { timeout: 10_000 },
        )
        .toBe(1);
      await change(holder);
      await holder.query('commit');
      return await pending;
    } catch (error) {
      // Free the lock, so that the request ends and the connection goes back clean.
      await holder.query('rollback');
      await pending?.catch(() => undefined);
      throw error;
    } finally {
      holder.release();
    }
  }

  it('is not appointed past a suspension that is being made', async () => {
    const response = await behind(
      tower.id,
      () => appointment(tower.id, 'nominated_subcontractor'),
      (holder) =>
        holder.query(`update participants set status = 'suspended' where id = $1`, [main]),
    );

    expect(response.json()).toMatchObject({ code: 'COMPANY_SUSPENDED' });
  });

  it('is stopped in a part that appears while it is being suspended', async () => {
    const response = await behind(
      tower.id,
      () => post(host, suspension(tower.id, main), reason),
      (holder) => holder.query(`update participants set status = 'active' where id = $1`, [ended]),
    );

    expect(response.statusCode, response.body).toBe(201);
    expect(await statusOf(ended)).toBe('suspended');
  });
});

describe('what a notice about an appointment shows', () => {
  it('is its project, to an administrator of the appointed company only', async () => {
    const tower = await project();
    const shownTo = async (userId: string, organisationId: string) =>
      (
        await describeAppointments(installation.app)(
          { tenantId: await tenantOf(organisationId), userId, organisationId, locale: 'en' },
          [{ type: 'participant', id: tower.contractor.participantId }],
        )
      ).size;
    const { administrator } = tower.contractor;
    const colleague = await invited(administrator, builder.id);

    expect(await shownTo(administrator.userId, builder.id)).toBe(1);
    expect(await shownTo(colleague.userId, builder.id)).toBe(0);
    expect(await shownTo(tower.owner.administrator.userId, client.id)).toBe(0);
  });
});
