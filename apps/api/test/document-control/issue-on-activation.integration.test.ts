import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RecordFileLinks } from '../../src/modules/attachments/record-file-links.js';
import { DrawingService } from '../../src/modules/document-control/register/drawing.service.js';
import { issueOnActivationConsumer } from '../../src/modules/document-control/register/issue-on-activation.consumer.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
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

const consumer = (batchSize?: number) =>
  issueOnActivationConsumer({
    database: fixture.database,
    grants: new RecordGrantService(new AuditWriter()),
    audit: new AuditWriter(),
    logger,
    ...(batchSize === undefined ? {} : { batchSize }),
  });

/** One delivery of "this company became active", signed and checked like a real one. */
async function activated(organisationId: string, batchSize?: number) {
  const definition = consumer(batchSize);
  const participantId = randomUUID();
  const envelope = await signedEnvelopeFor(definition.name, keys, {
    eventType: 'participant.activated.v1',
    aggregateType: 'participant',
    aggregateId: participantId,
    tenantId: IDS.tenantA,
    projectId: IDS.projectA1,
    actor: { type: 'user', id: IDS.user },
    payload: { participant_id: participantId, organisation_id: organisationId },
  });
  return runConsumerDelivery(
    { database: fixture.database, keys: keys.verifyOnly(), clock: systemClock, logger },
    definition,
    envelope,
  );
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

    await activated(IDS.client, 2);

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
});
