/**
 * A DXF on a submittal revision of the story, and the worker that makes its PDF. Only the stored
 * bytes and the converter are stand-ins.
 */
import { createHash, randomUUID } from 'node:crypto';
import { documentDrawingConversionRequestedV1 } from '@pm/contracts';
import { expect } from 'vitest';
import { CadError } from '../../src/platform/documents/cad/dxf-converter.js';
import { dxfConversionConsumer } from '../../src/platform/documents/jobs/dxf-conversion.consumer.js';
import { requestDrawingConversion } from '../../src/platform/documents/jobs/request-drawing-conversion.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { signEnvelope } from '../../src/platform/events/envelope.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { InMemoryObjectStorage } from '../../src/platform/storage/index.js';
import { IDS } from '../grants/grants-fixture.js';
import { createCapturingLogger } from '../support/capturing-logger.js';
import { fixture, run, userOf } from './submittal-story.fixture.js';

const SOURCE = new TextEncoder().encode('0\nSECTION');
const HASH = createHash('sha256').update(SOURCE).digest('hex');
const storage = new InMemoryObjectStorage();

/** A scanned DXF on the revision, as the scan leaves it. */
export async function storedDxf(revisionId: string): Promise<string> {
  const id = randomUUID();
  const key = `t/${IDS.tenantA}/${IDS.projectA1}/stored/protected-${id}`;
  await run(
    `insert into grt_attachments (id, tenant_id, project_id, record_type, record_id,
       uploaded_org_id, uploaded_by, original_filename, declared_content_type, size_bytes,
       storage_key)
     values ($1, $2, $3, 'submittal_revision', $4, $5, $6, 'S-101.dxf', 'image/vnd.dxf', 9, $7)`,
    [id, IDS.tenantA, IDS.projectA1, revisionId, IDS.contractor, userOf('engineer'), key],
  );
  await run(`update grt_attachments set status = 'quarantined', sha256 = $2 where id = $1`, [
    id,
    HASH,
  ]);
  await run(`update grt_attachments set status = 'clean' where id = $1`, [id]);
  await storage.put({ key, contentType: 'image/vnd.dxf', body: SOURCE });
  return id;
}

const jobs = new Map<string, string>();

/** What the scan's clean verdict asks for, on an installation that has the converter. */
export async function askPdf(revisionId: string, attachmentId: string): Promise<void> {
  const orgId = IDS.contractor;
  const jobId = await fixture.asParty(orgId, (tx) =>
    requestDrawingConversion(tx, new Outbox(), {
      projectId: IDS.projectA1,
      recordType: 'submittal_revision',
      recordId: revisionId,
      attachmentId,
      orgId,
      sourceSha256: HASH,
    }),
  );
  jobs.set(attachmentId, jobId);
}

/** The worker's job, as the relay delivers it. */
export async function convert(attachmentId: string, failure?: 'TOO_LARGE') {
  const orgId = IDS.contractor;
  const jobId = jobs.get(attachmentId) ?? '';
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const consumer = dxfConversionConsumer({
    convert: () =>
      failure === undefined
        ? Promise.resolve({
            pdf: new TextEncoder().encode(`%PDF-1.7 ${jobId}`),
            pages: [{ name: 'Layout1', widthMm: 297, heightMm: 210, scale: 'as-drawn' as const }],
            problems: [{ kind: 'replaced-font', name: 'romans.shx', count: 1 }],
          })
        : Promise.reject(new CadError(failure)),
    storage,
    maxSourceBytes: 1024,
  });
  const envelope = await signEnvelope(
    {
      eventId: randomUUID(),
      eventType: documentDrawingConversionRequestedV1.type,
      consumer: consumer.name,
      tenantId: IDS.tenantA,
      projectId: IDS.projectA1,
      aggregateType: 'conversion_job',
      aggregateId: jobId,
      aggregateVersion: 1,
      occurredAt: new Date().toISOString(),
      correlationId: 'req-convert',
      causationId: null,
      traceparent: null,
      tracestate: null,
      actor: { type: 'organisation', id: orgId },
      rulePackVersion: null,
      payload: { job_id: jobId, attachment_id: attachmentId, org_id: orgId },
    },
    keys,
  );
  const delivered = runConsumerDelivery(
    {
      database: fixture.database,
      keys,
      clock: systemClock,
      logger: createCapturingLogger().logger,
    },
    consumer,
    envelope,
  );
  // A file that cannot be converted ends the job and dead-letters the delivery.
  if (failure === undefined) await delivered;
  else await expect(delivered).rejects.toThrow();
}

/** A project node and one trade under it, which a shop drawing is filed on. */
export async function addTradeNode(): Promise<string> {
  const project = randomUUID();
  const trade = randomUUID();
  const node = `insert into wbs_nodes (id, tenant_id, project_id, parent_id, node_type, code,
     name_en, path, depth, created_by, updated_by)
   values ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9, $9)`;
  const author = userOf('engineer');
  const at = [IDS.tenantA, IDS.projectA1];
  await run(node, [project, ...at, null, 'project', 'TWR', '/TWR', 0, author]);
  await run(node, [trade, ...at, project, 'package', 'STR', '/TWR/STR', 1, author]);
  return trade;
}
