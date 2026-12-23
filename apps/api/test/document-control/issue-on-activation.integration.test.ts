import type { EventEnvelope } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RecordFileLinks } from '../../src/modules/attachments/record-file-links.js';
import { DrawingService } from '../../src/modules/document-control/register/drawing.service.js';
import {
  ISSUE_ON_ACTIVATION_CONSUMER,
  issueOnActivationConsumer,
} from '../../src/modules/document-control/register/issue-on-activation.consumer.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import type { ScopedDatabase } from '../../src/platform/database/deferred-database.js';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { RecordGrantService } from '../../src/platform/grants/record-grant.service.js';
import { NumberingService } from '../../src/platform/numbering/numbering.service.js';
import { InMemoryObjectStorage } from '../../src/platform/storage/index.js';
import { recordingLogger, signedEnvelopeFor } from '../events/support.js';
import { IDS, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';
import { createCapturingLogger } from '../support/capturing-logger.js';
import { setFileStatus, storeDrawingFile } from '../support/drawing-files.js';

// A company that becomes active gets the published drawings, against real row security.

let fixture: GrantsFixture;
let service: DrawingService;
const keys = new InMemoryEventKeys();
const logger = recordingLogger();

beforeAll(async () => {
  keys.rotateTo('k1');
  fixture = await startGrantsFixture({ poolMax: 3 });
  const audit = new AuditWriter();
  service = new DrawingService(
    fixture.database,
    new NumberingService(createCapturingLogger().logger),
    new RecordGrantService(audit),
    audit,
    new RecordFileLinks(new InMemoryObjectStorage(), 60),
    { isApproved: () => Promise.resolve(true) },
  );
});

afterAll(async () => {
  await fixture.stop();
});

const as = (orgId: string) => ({
  tenantId: IDS.tenantA,
  projectId: IDS.projectA1,
  userId: IDS.user,
  orgId,
});

const setStatus = (orgId: string, status: string) =>
  fixture.postgres.adminPool.query(
    `update participants set status = $3 where project_id = $1 and organisation_id = $2`,
    [IDS.projectA1, orgId, status],
  );

/** A drawing of `originator`, published while the client was not on the project. */
async function publishedWithoutTheClient(originator: string, reviewer: string) {
  const caller = as(originator);
  await setStatus(IDS.client, 'removed');
  try {
    const drawing = await service.create(caller, {
      titleEn: 'Plan',
      disciplineCode: 'ARC',
      drawingType: 'shop_drawing',
    });
    const revision = await service.createRevision(caller, drawing.id, { reasonForIssue: 'First' });
    const fileId = await storeDrawingFile(fixture.postgres.adminPool, {
      ...caller,
      revisionId: revision.id,
    });
    await service.move(caller, drawing.id, revision.id, 'share', 1, {
      recipientOrgIds: [reviewer],
    });
    await service.move(caller, drawing.id, revision.id, 'publish', 2, {});
    return { drawingId: drawing.id, revisionId: revision.id, fileId };
  } finally {
    await setStatus(IDS.client, 'active');
  }
}

interface DeliveryOptions {
  readonly batchSize?: number;
  readonly timeoutMs?: number;
  /** Runs inside the drawing's transaction, right after its "issued" audit entry is written. */
  readonly onIssued?: (drawingId: string) => Promise<void>;
  /** The database of the delivery's own transactions. */
  readonly deliveryDatabase?: ScopedDatabase;
}

function auditHooked(onIssued: DeliveryOptions['onIssued']): AuditWriter {
  const audit = new AuditWriter();
  const record = audit.record.bind(audit);
  audit.record = async (tx, entry) => {
    const recorded = await record(tx, entry);
    await onIssued?.(String((entry.after as { drawingId?: string }).drawingId));
    return recorded;
  };
  return audit;
}

const consumer = ({ batchSize, timeoutMs, onIssued }: DeliveryOptions) =>
  issueOnActivationConsumer({
    database: fixture.database,
    grants: new RecordGrantService(new AuditWriter()),
    audit: auditHooked(onIssued),
    logger,
    ...(batchSize === undefined ? {} : { batchSize }),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });

/** A signed "this company became active", to deliver once or several times. */
function activation(organisationId: string, tenantId: string = IDS.tenantA) {
  const participantId = randomUUID();
  return signedEnvelopeFor(ISSUE_ON_ACTIVATION_CONSUMER, keys, {
    eventType: 'participant.activated.v1',
    aggregateType: 'participant',
    aggregateId: participantId,
    tenantId,
    projectId: IDS.projectA1,
    actor: { type: 'user', id: IDS.user },
    payload: { participant_id: participantId, organisation_id: organisationId },
  });
}

const deliver = (envelope: EventEnvelope, options: DeliveryOptions = {}) =>
  runConsumerDelivery(
    {
      database: options.deliveryDatabase ?? fixture.database,
      keys: keys.verifyOnly(),
      clock: systemClock,
      logger,
    },
    consumer(options),
    envelope,
  );

/** One delivery of a new event, signed and checked like a real one. */
const activated = async (organisationId: string, options?: DeliveryOptions) =>
  deliver(await activation(organisationId), options);

/** Two published drawings of the contractor, in the order a run takes them. */
async function twoInRunOrder() {
  const both = [
    await publishedWithoutTheClient(IDS.contractor, IDS.consultant),
    await publishedWithoutTheClient(IDS.contractor, IDS.consultant),
  ].sort((a, b) => a.drawingId.localeCompare(b.drawingId));
  const [first, second] = both;
  if (first === undefined || second === undefined) throw new Error('two drawings expected');
  return { first, second };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function gate() {
  let open = (): void => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

/** Returns once a session waits for a lock, or `work` has ended without ever waiting. */
async function untilBlockedOrDone(work: Promise<unknown>): Promise<void> {
  const state = { done: false };
  const ended = () => {
    state.done = true;
  };
  void work.then(ended, ended);
  const poll = async (): Promise<void> => {
    const waiting = await fixture.postgres.adminPool.query(
      `select 1 from pg_stat_activity where wait_event_type = 'Lock'`,
    );
    if (state.done || waiting.rows.length > 0) return;
    await sleep(20);
    return poll();
  };
  await poll();
}

const clientSees = async (drawingId: string) =>
  (await service.get(as(IDS.client), drawingId)).revisions.map((row) => row.id);

const issuedEntries = async (revisionId: string) =>
  (
    await fixture.postgres.adminPool.query<{ actor_type: string }>(
      `select actor_type from audit_event
       where action = 'drawing_revision.issued' and record_id = $1`,
      [revisionId],
    )
  ).rows;

describe('a company that becomes active', () => {
  it('gets the published drawings of every originator, recorded as the system', async () => {
    const ofContractor = await publishedWithoutTheClient(IDS.contractor, IDS.consultant);
    const ofConsultant = await publishedWithoutTheClient(IDS.consultant, IDS.contractor);
    expect(await clientSees(ofContractor.drawingId)).toEqual([]);

    await expect(activated(IDS.client)).resolves.toBe('applied');

    expect(await clientSees(ofContractor.drawingId)).toEqual([ofContractor.revisionId]);
    expect(await clientSees(ofConsultant.drawingId)).toEqual([ofConsultant.revisionId]);
    expect(await issuedEntries(ofContractor.revisionId)).toEqual([{ actor_type: 'system' }]);
  });

  it('is given each drawing once, however often the event comes', async () => {
    const drawing = await publishedWithoutTheClient(IDS.contractor, IDS.consultant);

    await activated(IDS.client);
    await activated(IDS.client);

    expect(await issuedEntries(drawing.revisionId)).toHaveLength(1);
  });

  it('gets every drawing when there are more than one batch of them', async () => {
    const drawings = [
      await publishedWithoutTheClient(IDS.contractor, IDS.consultant),
      await publishedWithoutTheClient(IDS.contractor, IDS.consultant),
      await publishedWithoutTheClient(IDS.contractor, IDS.consultant),
    ];

    await activated(IDS.client, { batchSize: 2 });

    for (const drawing of drawings) {
      expect(await clientSees(drawing.drawingId)).toEqual([drawing.revisionId]);
    }
  });

  it('does not wait for a suspended originator, and says which was passed over', async () => {
    const ofContractor = await publishedWithoutTheClient(IDS.contractor, IDS.consultant);
    const ofConsultant = await publishedWithoutTheClient(IDS.consultant, IDS.contractor);
    await setStatus(IDS.consultant, 'suspended');
    try {
      await expect(activated(IDS.client)).resolves.toBe('applied');
    } finally {
      await setStatus(IDS.consultant, 'active');
    }

    expect(await clientSees(ofContractor.drawingId)).toEqual([ofContractor.revisionId]);
    expect(await clientSees(ofConsultant.drawingId)).toEqual([]);
    expect(logger.lines.join('\n')).toContain(IDS.consultant);
  });

  it('gets the drawings of an originator that was suspended, once that one is active again', async () => {
    const ofConsultant = await publishedWithoutTheClient(IDS.consultant, IDS.contractor);
    await setStatus(IDS.consultant, 'suspended');
    try {
      await activated(IDS.client);
      expect(await clientSees(ofConsultant.drawingId)).toEqual([]);
    } finally {
      await setStatus(IDS.consultant, 'active');
    }

    const resumed = await activation(IDS.consultant);
    await expect(deliver(resumed)).resolves.toBe('applied');
    // And once more, as a second activation would.
    await activated(IDS.consultant);

    expect(await clientSees(ofConsultant.drawingId)).toEqual([ofConsultant.revisionId]);
    // The publish gave it to the contractor; the client is the only one added, once.
    expect(await issuedEntries(ofConsultant.revisionId)).toHaveLength(1);
  });

  it('is left out when its file is no longer clean', async () => {
    const drawing = await publishedWithoutTheClient(IDS.contractor, IDS.consultant);
    await setFileStatus(fixture.postgres.adminPool, drawing.fileId, 'deleted');

    await activated(IDS.client);

    expect(await clientSees(drawing.drawingId)).toEqual([]);
  });

  it('gets nothing if it is no longer active when the event arrives', async () => {
    const drawing = await publishedWithoutTheClient(IDS.contractor, IDS.consultant);
    await setStatus(IDS.client, 'suspended');
    try {
      await expect(activated(IDS.client)).resolves.toBe('applied');
    } finally {
      await setStatus(IDS.client, 'active');
    }

    expect(await clientSees(drawing.drawingId)).toEqual([]);
  });

  it('holds one drawing at a time, so a withdrawal of another one does not deadlock', async () => {
    const { first, second } = await twoInRunOrder();
    const written = gate();
    const release = gate();

    const delivery = activated(IDS.client, {
      onIssued: async (drawingId) => {
        if (drawingId !== first.drawingId) return;
        written.open();
        await release.opened;
      },
    });
    await written.opened;
    // Locks the second drawing, then waits for the audit chain the run holds.
    const withdrawal = service.move(
      as(IDS.contractor),
      second.drawingId,
      second.revisionId,
      'withdraw',
      3,
      { reason: 'Superseded' },
    );
    await untilBlockedOrDone(withdrawal);
    release.open();

    await expect(Promise.all([delivery, withdrawal])).resolves.toMatchObject([
      'applied',
      { container: 'archived' },
    ]);
  });

  it('keeps no delivery transaction open while it works', async () => {
    const drawing = await publishedWithoutTheClient(IDS.contractor, IDS.consultant);
    const impatient = <T>(fn: (tx: TenantTransaction) => Promise<T>) => {
      return async (tx: TenantTransaction) => {
        await tx.execute(sql`set local idle_in_transaction_session_timeout = '300ms'`);
        return fn(tx);
      };
    };
    const deliveryDatabase: ScopedDatabase = {
      withTenant: (tenantId, fn) => fixture.database.withTenant(tenantId, impatient(fn)),
      withScope: (scope, fn) => fixture.database.withScope(scope, impatient(fn)),
    };

    await expect(
      activated(IDS.client, { deliveryDatabase, onIssued: () => sleep(600) }),
    ).resolves.toBe('applied');

    expect(await clientSees(drawing.drawingId)).toEqual([drawing.revisionId]);
  });

  it('goes on where a run stopped half way', async () => {
    const { first, second } = await twoInRunOrder();
    const envelope = await activation(IDS.client);

    await expect(
      deliver(envelope, {
        onIssued: (drawingId) =>
          drawingId === second.drawingId
            ? Promise.reject(new Error('the database went away'))
            : Promise.resolve(),
      }),
    ).rejects.toThrow();
    expect(await clientSees(first.drawingId)).toEqual([first.revisionId]);
    expect(await clientSees(second.drawingId)).toEqual([]);

    await expect(deliver(envelope)).resolves.toBe('applied');

    expect(await clientSees(second.drawingId)).toEqual([second.revisionId]);
    expect(await issuedEntries(first.revisionId)).toHaveLength(1);
    // A third delivery of the finished event does nothing at all.
    await expect(deliver(envelope)).resolves.toBe('duplicate');
  });

  it('stops at its time limit, and the next delivery finishes the work', async () => {
    const { first, second } = await twoInRunOrder();
    const envelope = await activation(IDS.client);

    await expect(
      deliver(envelope, { timeoutMs: 1_000, onIssued: () => sleep(1_500) }),
    ).rejects.toThrow();
    // Time for an effect that ignores its signal to reach the next drawing.
    await sleep(2_500);
    expect(await clientSees(second.drawingId)).toEqual([]);

    await expect(deliver(envelope)).resolves.toBe('applied');
    expect(await clientSees(first.drawingId)).toEqual([first.revisionId]);
    expect(await clientSees(second.drawingId)).toEqual([second.revisionId]);
  });

  it.each([
    ['the company that became active', IDS.client],
    ['the originating company', IDS.contractor],
  ])('issues nothing more once %s is suspended during the run', async (_who, suspended) => {
    const { first, second } = await twoInRunOrder();
    try {
      await activated(IDS.client, {
        onIssued: async (drawingId) => {
          if (drawingId === first.drawingId) await setStatus(suspended, 'suspended');
        },
      });
    } finally {
      await setStatus(suspended, 'active');
    }

    expect(await clientSees(first.drawingId)).toEqual([first.revisionId]);
    expect(await clientSees(second.drawingId)).toEqual([]);
  });

  it('waits for a first publish that has not committed yet', async () => {
    // Everything older is given first, so only the new drawing can make the run wait.
    await activated(IDS.client);
    const caller = as(IDS.contractor);
    const drawing = await service.create(caller, {
      titleEn: 'Plan',
      disciplineCode: 'ARC',
      drawingType: 'shop_drawing',
    });
    const revision = await service.createRevision(caller, drawing.id, { reasonForIssue: 'First' });
    await storeDrawingFile(fixture.postgres.adminPool, { ...caller, revisionId: revision.id });
    await service.move(caller, drawing.id, revision.id, 'share', 1, {
      recipientOrgIds: [IDS.consultant],
    });
    // Not `removed`: that takes the company's grants away, and the run would have others to give.
    await setStatus(IDS.client, 'suspended');
    const published = gate();
    const commit = gate();
    const publishing = fixture.database.withScope(
      { tenantId: caller.tenantId, projectId: caller.projectId, partyOrgId: caller.orgId },
      async (tx) => {
        await service.move(caller, drawing.id, revision.id, 'publish', 2, {}, tx);
        published.open();
        await commit.opened;
      },
    );
    await published.opened;
    // The company joins after the publish has read who is on the project.
    await setStatus(IDS.client, 'active');

    const delivery = activated(IDS.client);
    await untilBlockedOrDone(delivery);
    commit.open();
    await Promise.all([publishing, delivery]);

    expect(await clientSees(drawing.id)).toEqual([revision.id]);
  });

  it('is acknowledged when its tenant no longer exists', async () => {
    await expect(deliver(await activation(IDS.client, randomUUID()))).resolves.toBe('tenant_gone');
  });
});
