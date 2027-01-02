import type { Principal } from '@pm/policy';
import type { SubmittalFileRole } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SubmittalDraftService } from '../../src/modules/document-control/submittals/submittal-draft.service.js';
import { SubmittalFileService } from '../../src/modules/document-control/submittals/submittal-file.service.js';
import { SubmittalRepository } from '../../src/modules/document-control/submittals/submittal.repository.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { SubmittalFileRepository } from '../../src/modules/document-control/submittals/submittal-file.repository.js';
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
    // A revision's files are the company's as a whole: the person is not looked at.
    const principal = { orgId: partyOrgId } as Principal;
    return admitFile?.(tx, { ...scope(partyOrgId), recordId, userId: randomUUID(), principal });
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

/** An uploaded file on a revision, as the upload routes would leave it. */
async function upload(revisionId: string, orgId: string = IDS.contractor): Promise<string> {
  const id = randomUUID();
  await fixture.postgres.adminPool.query(
    `insert into grt_attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
       uploaded_org_id, original_filename, declared_content_type, size_bytes, storage_key)
     values ($1, $2, $3, 'submittal_revision', $4, $5, $6, 'a.pdf', 'application/pdf', 10, $7)`,
    [id, IDS.tenantA, IDS.projectA1, revisionId, HANDLER, orgId, `t/protected-${id}`],
  );
  return id;
}

describe('what each file of a revision is', () => {
  const repository = new SubmittalFileRepository();
  const set = (revisionId: string, attachmentId: string, org: string = IDS.contractor) =>
    fixture.asParty(org, (tx) =>
      repository.setFile(tx, {
        tenantId: IDS.tenantA,
        projectId: IDS.projectA1,
        revisionId,
        userId: HANDLER,
        attachmentId,
        role: 'datasheet',
      }),
    );
  const remove = (revisionId: string, attachmentId: string) =>
    fixture.asParty(IDS.contractor, (tx) => repository.removeFile(tx, revisionId, attachmentId));
  const submitted = (id: string) =>
    fixture.postgres.adminPool.query(
      `update submittal_revisions set state = 'in_review' where id = $1`,
      [id],
    );
  /** The database's own message, under the query error that wraps it. */
  const refusedBecause = (text: RegExp) => ({
    cause: { message: expect.stringMatching(text) as string },
  });

  it('moves the version with each change, and refuses a stale one or a role of another kind', async () => {
    const id = await revision();
    const file = await upload(id);
    const { rows } = await fixture.postgres.adminPool.query<{ submittal_id: string }>(
      `select submittal_id from submittal_revisions where id = $1`,
      [id],
    );
    const drafts = new SubmittalDraftService(
      fixture.database,
      new SubmittalRepository(),
      fixture.grants,
      new AuditWriter(),
      { now: () => new Date() },
      { info: () => undefined },
      { decisionsOf: () => Promise.resolve([]) },
    );
    const service = new SubmittalFileService(
      drafts,
      repository,
      { discard: () => Promise.resolve() },
      new AuditWriter(),
    );
    const caller = { tenantId: IDS.tenantA, userId: HANDLER, orgId: IDS.contractor };
    const access = {
      mayView: () => true,
      mayCreate: () => true,
      mayEdit: () => true,
      maySubmit: () => true,
      mayClose: () => true,
      mayDecide: () => true,
    };
    const target = { id: rows[0]?.submittal_id ?? '', attachmentId: file, version: 1 };
    const name = (version: number, role: SubmittalFileRole) =>
      service.setFile(caller, IDS.projectA1, access, { ...target, version }, role);

    await expect(name(1, 'primary')).rejects.toMatchObject({ code: 'REFERENCE_INVALID' });

    await expect(name(1, 'datasheet')).resolves.toMatchObject({
      rowVersion: 2,
      files: [{ attachmentId: file, role: 'datasheet' }],
    });
    await expect(name(1, 'supporting')).rejects.toMatchObject({ status: 409 });
    await expect(
      service.removeFile(caller, IDS.projectA1, access, { ...target, version: 2 }),
    ).resolves.toMatchObject({ rowVersion: 3, files: [] });
  });

  it('names a file of a draft, renames its role in place and takes it off', async () => {
    const id = await revision();
    const file = await upload(id);

    await set(id, file);
    await set(id, file);

    await expect(remove(id, file)).resolves.toBe(true);
    await expect(remove(id, file)).resolves.toBe(false);
  });

  it('refuses a file of another revision, and one another company uploaded', async () => {
    const [id, other] = [await revision(), await revision()];

    await expect(set(id, await upload(other))).rejects.toMatchObject(
      refusedBecause(/its own revision/),
    );
    await expect(set(id, await upload(id, IDS.consultant))).rejects.toMatchObject(
      refusedBecause(/its own revision/),
    );
  });

  it('freezes the files of a revision that left draft, whoever writes', async () => {
    const id = await revision();
    const [kept, late] = [await upload(id), await upload(id)];
    await set(id, kept);
    await submitted(id);

    const frozen = refusedBecause(/submitted revision cannot change/);
    await expect(set(id, late)).rejects.toMatchObject(frozen);
    await expect(set(id, kept)).rejects.toMatchObject(frozen);
    await expect(remove(id, kept)).rejects.toMatchObject(frozen);
    await expect(
      fixture.postgres.adminPool.query(`delete from submittal_files where attachment_id = $1`, [
        kept,
      ]),
    ).rejects.toThrow(/submitted revision cannot change/);
  });

  it('shows the files of a revision to no company without a grant on it', async () => {
    const id = await revision();
    await set(id, await upload(id));
    const count = (org: string) =>
      fixture.asParty(org, async (tx) => {
        const rows = await tx.execute(
          sql`select 1 from submittal_files where submittal_revision_id = ${id}`,
        );
        return rows.rows.length;
      });

    await expect(count(IDS.contractor)).resolves.toBe(1);
    await expect(count(IDS.consultant)).resolves.toBe(0);
  });
});
