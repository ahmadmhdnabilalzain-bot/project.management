import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { submittalRevisionFiles } from '../../src/modules/document-control/submittals/submittal-attachments.js';

import { type GrantsFixture, IDS, startGrantsFixture } from '../grants/grants-fixture.js';

const HANDLER = 'f2f2f2f2-f2f2-4f2f-8f2f-f2f2f2f2f2f2';

let fixture: GrantsFixture;

beforeAll(async () => {
  fixture = await startGrantsFixture();
  const identity = randomUUID();
  await fixture.postgres.adminPool.query(
    `insert into identity (identity_id, issuer, subject) values ($1, 'test', 'files-handler')`,
    [identity],
  );
  await fixture.postgres.adminPool.query(
    `insert into users (id, tenant_id, identity_id, display_name) values ($1, $2, $3, 'Handler')`,
    [HANDLER, IDS.tenantA, identity],
  );
});

afterAll(async () => {
  await fixture.stop();
});

const scope = (partyOrgId: string) => ({
  tenantId: IDS.tenantA,
  projectId: IDS.projectA1,
  partyOrgId,
});

/** A submittal of the contractor with one revision, both granted to the given reviewers too. */
async function revision(reviewers: readonly string[] = []): Promise<string> {
  const [submittalId, revisionId] = [randomUUID(), randomUUID()];
  await fixture.asParty(IDS.contractor, async (tx) => {
    await tx.execute(sql`
      insert into submittals (id, tenant_id, project_id, owner_org_id, kind, handler_user_id)
      values (${submittalId}, ${IDS.tenantA}, ${IDS.projectA1}, ${IDS.contractor}, 'mas',
        ${HANDLER})`);
    await tx.execute(sql`
      insert into submittal_revisions (id, tenant_id, project_id, owner_org_id, submittal_id,
        revision_no, title_en)
      values (${revisionId}, ${IDS.tenantA}, ${IDS.projectA1}, ${IDS.contractor}, ${submittalId},
        1, 'Stone')`);
    for (const [type, id] of [
      ['submittal', submittalId],
      ['submittal_revision', revisionId],
    ]) {
      for (const [org, via] of [
        [IDS.contractor, 'originator'],
        ...reviewers.map((org) => [org, 'reviewer']),
      ]) {
        await tx.execute(
          sql`select pm_grants.grant_record_access(${type}::text, ${id}::uuid, ${org}::uuid, ${via}::text)`,
        );
      }
    }
  });
  return revisionId;
}

const files = () => submittalRevisionFiles(fixture.database);

const admit = (partyOrgId: string, recordId: string) =>
  fixture.asParty(partyOrgId, async (tx) => {
    const { admitFile } = files();
    return admitFile?.(tx, { ...scope(partyOrgId), recordId, userId: randomUUID() });
  });

describe('files on a submittal revision', () => {
  it('takes a file of the owning company while the revision is a draft, and not after', async () => {
    const id = await revision([IDS.consultant]);

    await expect(admit(IDS.contractor, id)).resolves.toEqual({
      ownerOrgId: IDS.contractor,
      open: true,
    });
    await fixture.postgres.adminPool.query(
      `update submittal_revisions set state = 'in_review' where id = $1`,
      [id],
    );
    await expect(admit(IDS.contractor, id)).resolves.toMatchObject({ open: false });
  });

  it('names the owner to a reviewer, so that their upload is refused', async () => {
    const id = await revision([IDS.consultant]);

    const admission = await admit(IDS.consultant, id);

    // A reviewer who cannot lock the row gets nothing; one who can is told they do not own it.
    expect(admission?.ownerOrgId ?? IDS.contractor).toBe(IDS.contractor);
    expect(admission?.guestMayAdd).toBeUndefined();
  });

  it('does not exist for a company that holds no grant on it', async () => {
    const id = await revision();

    await expect(admit(IDS.consultant, id)).resolves.toBeUndefined();
    await expect(files().resolve(scope(IDS.consultant), id)).resolves.toBeUndefined();
    await expect(files().resolve(scope(IDS.contractor), id)).resolves.toMatchObject({
      id,
      ownerOrgId: IDS.contractor,
    });
  });

  it('resolves nothing without a company, and nothing for a discarded draft', async () => {
    const id = await revision();
    const { tenantId, projectId } = scope(IDS.contractor);

    await expect(files().resolve({ tenantId, projectId }, id)).resolves.toBeUndefined();
    await fixture.postgres.adminPool.query(
      `update submittal_revisions set state = 'discarded' where id = $1`,
      [id],
    );
    await expect(files().resolve(scope(IDS.contractor), id)).resolves.toBeUndefined();
    await expect(admit(IDS.contractor, id)).resolves.toBeUndefined();
  });
});
