/** Asking for copies at submit: what a company that may not write is answered. */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { copyRequests } from '../../src/modules/document-control/submittals/submittal-copy-requests.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { IDS } from '../grants/grants-fixture.js';
import { draft, startSubmitFixture, fixture } from './submittal-submit.fixture.js';

beforeAll(startSubmitFixture);
afterAll(() => fixture.stop());

describe('asking for a copy as a suspended company', () => {
  it('is refused as forbidden, not as a fault of ours', async () => {
    const { file, revisionId } = await draft({ bare: true });
    const attachmentId = await file(null, 'quarantined');
    // Clean, and no job: as a file uploaded before copies were made.
    await fixture.postgres.adminPool.query(
      `update grt_attachments set status = 'clean' where id = $1`,
      [attachmentId],
    );
    await fixture.postgres.adminPool.query(
      `update participants set status = 'suspended'
        where project_id = $1 and organisation_id = $2`,
      [IDS.projectA1, IDS.contractor],
    );
    const scope = {
      tenantId: IDS.tenantA,
      projectId: IDS.projectA1,
      partyOrgId: IDS.contractor,
    };

    await expect(
      copyRequests(fixture.database, new Outbox()).askAgain(scope, [attachmentId]),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    const jobs = await fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(sql`select 1 from grt_document_jobs where record_id = ${revisionId}`),
    );
    expect(jobs.rows).toEqual([]);
  });
});
