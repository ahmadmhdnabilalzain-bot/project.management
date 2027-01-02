/**
 * Markup and review comments with real sessions: who may write, who sees what and when, what the
 * decision seals and what nobody can change afterwards. Only the identity provider and the
 * uploaded bytes are stand-ins.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type {
  MarkupDocument,
  MarkupLayersResponse,
  ReviewComment,
  ReviewCommentsResponse,
  SubmittalDetail,
} from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SUBMITTAL_CHAIN_WITHOUT_SIGNATURE } from '../../src/modules/document-control/submittals/domain/review-chain.js';
import {
  DEVIATION_REGISTER,
  type DeviationRaise,
  type DeviationRegister,
} from '../../src/modules/document-control/submittals/deviation-register.port.js';
import { TemplateRepository } from '../../src/modules/platform/workflow/index.js';
import { IDS, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';
import {
  Browser,
  closeAuthApps,
  ISSUER,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from '../support/auth-session-harness.js';
import { makeCopy } from '../support/made-copies.js';

const PEOPLE = {
  engineer: { org: IDS.contractor, role: 'site_engineer' },
  checker: { org: IDS.contractor, role: 'contractor_document_controller' },
  resident: { org: IDS.consultant, role: 'resident_engineer' },
  colleague: { org: IDS.consultant, role: 'resident_engineer' },
  developer: { org: IDS.client, role: 'developer_representative' },
} as const;
type Person = keyof typeof PEOPLE;

const BASE = `/api/v1/projects/${IDS.projectA1}`;
const WORDS = 'Show the movement joint at grid C.';
const FILE_BYTES = 2048;
const cloud: MarkupDocument = {
  schema: 1,
  annotations: [
    { page: 1, kind: 'cloud', geometry: { rect: [1000, 2000, 5000, 4000] } },
    { page: 1, kind: 'text', geometry: { rect: [1000, 8000, 90000, 12000] }, text: WORDS },
  ],
};

/** The register of deviations does not exist yet: the test keeps what it is handed. */
const raised: DeviationRaise[] = [];
const register: DeviationRegister = {
  raise: (_tx, deviation) => {
    raised.push(deviation);
    return Promise.resolve({ deviationId: 'DEV-1', created: true });
  },
};

let fixture: GrantsFixture;
let app: StartedAuthApp;
const users = new Map<Person, string>();
const browsers = new Map<Person, Browser>();

const run = (text: string, values: unknown[] = []) =>
  fixture.postgres.adminPool.query(text, values);
const count = async (table: string, revisionId: string) =>
  Number(
    (
      (
        await run(`select count(*) as n from ${table} where submittal_revision_id = $1`, [
          revisionId,
        ])
      ).rows[0] as { n: string }
    ).n,
  );

async function seat(name: Person): Promise<void> {
  const { org, role } = PEOPLE[name];
  const [identity, userId, memberId] = [randomUUID(), randomUUID(), randomUUID()];
  users.set(name, userId);
  await run(`insert into identity (identity_id, issuer, subject) values ($1, $2, $3)`, [
    identity,
    ISSUER,
    name,
  ]);
  await run(
    `insert into users (id, tenant_id, identity_id, display_name) values ($1, $2, $3, $4)`,
    [userId, IDS.tenantA, identity, name],
  );
  await run(`insert into identity_tenant (identity_id, tenant_id) values ($1, $2)`, [
    identity,
    IDS.tenantA,
  ]);
  await run(
    `insert into memberships (tenant_id, user_id, organisation_id, status)
     values ($1, $2, $3, 'active')`,
    [IDS.tenantA, userId, org],
  );
  await run(
    `insert into project_members (id, tenant_id, project_id, user_id, participant_id)
     select $1, tenant_id, project_id, $2, id from participants
      where project_id = $3 and organisation_id = $4`,
    [memberId, userId, IDS.projectA1, org],
  );
  await run(
    `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
     values ($1, $2, $3, '{"disciplines": "all", "locations": "all"}')`,
    [IDS.tenantA, memberId, role],
  );
}

beforeAll(async () => {
  fixture = await startGrantsFixture({ poolMax: 4 });
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'On site', 'contract',
       gen_random_uuid())`,
    [IDS.tenantA, IDS.projectA1],
  );
  await fixture.asParty(IDS.contractor, (tx) =>
    new TemplateRepository().publish(tx, {
      tenantId: IDS.tenantA,
      templateKey: '02.submittal_review',
      // The tenant's own chain without a signature, which the product leaves alone: signing has its
      // own story (`signature-decision-session`).
      definition: SUBMITTAL_CHAIN_WITHOUT_SIGNATURE,
      publishedBy: randomUUID(),
    }),
  );
  app = await startAuthApp({}, undefined, fixture.database, [], (builder) => {
    builder.overrideProvider(DEVIATION_REGISTER).useValue(register);
  });
  for (const name of Object.keys(PEOPLE) as Person[]) {
    await seat(name);
    const browser = new Browser(app);
    await browser.signIn(name);
    browsers.set(name, browser);
  }
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

function call(
  who: Person,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  options: { body?: object; version?: number; key?: string } = {},
) {
  const browser = browsers.get(who);
  if (browser === undefined) throw new Error(`${who} is not signed in`);
  const headers = {
    'x-pm-csrf': '1',
    origin: ORIGIN,
    ...(method === 'POST' ? { 'idempotency-key': `"${options.key ?? randomUUID()}"` } : {}),
    ...(options.version === undefined ? {} : { 'if-match': `"${String(options.version)}"` }),
  };
  return browser.request(
    method,
    `${BASE}${path}`,
    method === 'GET' ? {} : headers,
    undefined,
    options.body,
  );
}

async function ok<T>(response: ReturnType<typeof call>, status = 200): Promise<T> {
  const answer = await response;
  expect(answer.statusCode, answer.body).toBe(status);
  return answer.json<T>();
}

/** A change the application could not make: sets up a state of the world. */
async function asReplica(text: string, values: unknown[]): Promise<void> {
  const client = await fixture.postgres.adminPool.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(text, values);
    await client.query('commit');
  } finally {
    client.release();
  }
}

const read = (who: Person, id: string) =>
  ok<SubmittalDetail>(call(who, 'GET', `/submittals/${id}`));

async function uploaded(revisionId: string): Promise<string> {
  const id = randomUUID();
  await run(
    `insert into grt_attachments (id, tenant_id, project_id, record_type, record_id,
       uploaded_org_id, uploaded_by, original_filename, declared_content_type, size_bytes,
       storage_key)
     values ($1, $2, $3, 'submittal_revision', $4, $5, $6, 'a.pdf', 'application/pdf', $7, $8)`,
    [
      id,
      IDS.tenantA,
      IDS.projectA1,
      revisionId,
      IDS.contractor,
      users.get('engineer'),
      FILE_BYTES,
      `test/protected-${id}`,
    ],
  );
  await run(`update grt_attachments set status = 'quarantined', sha256 = $2 where id = $1`, [
    id,
    'a'.repeat(64),
  ]);
  await run(`update grt_attachments set status = 'clean' where id = $1`, [id]);
  await makeCopy(fixture, { attachmentId: id, revisionId, userId: users.get('engineer') ?? '' });
  return id;
}

/** A material submittal sent for review, at the contractor's check. */
async function submitted() {
  const created = await ok<SubmittalDetail>(
    call('engineer', 'POST', '/submittals', {
      body: {
        kind: 'mas',
        titleEn: 'Lobby floor stone',
        disciplineCode: 'ARC',
        specSection: '09 30 00',
        countryOfOrigin: 'AE',
      },
    }),
    201,
  );
  const { id, revisionId } = created;
  const files: string[] = [];
  for (const role of ['datasheet', 'compliance_statement']) {
    const { rowVersion } = await read('engineer', id);
    const file = await uploaded(revisionId);
    files.push(file);
    await ok(
      call('engineer', 'PUT', `/submittals/${id}/files/${file}`, {
        body: { role },
        version: rowVersion,
      }),
    );
  }
  await ok(
    call('engineer', 'POST', `/submittals/${id}/submit`, {
      version: (await read('engineer', id)).rowVersion,
    }),
  );
  const [fileId] = files as [string];
  const revision = `/submittals/${id}/revisions/1`;
  return {
    id,
    revisionId,
    fileId,
    layers: `${revision}/files/${fileId}/layers`,
    comments: `${revision}/comments`,
  };
}

/** What a dialog would show: the drafts of the caller's company on the open step. */
const shownTo = async (who: Person, id: string) =>
  (await commentsOf(who, `/submittals/${id}/revisions/1/comments`)).stepDrafts;

/** As the screen does it: reads what is unfinished, and sends that back with the decision. */
async function decision(who: Person, id: string, body: object, shown?: object | null) {
  const open = (await read(who, id)).reviewSteps.find((step) => step.status === 'open');
  if (open === undefined) throw new Error('No open step to decide.');
  const reviewDrafts = shown === undefined ? await shownTo(who, id) : shown;
  return call(who, 'POST', `/workflow/steps/${open.stepId}/decisions`, {
    body: { ...body, ...(reviewDrafts === null ? {} : { reviewDrafts }) },
    version: open.rowVersion,
  });
}
const decide = async (who: Person, id: string, body: object) => ok(decision(who, id, body));

const layersOf = (who: Person, path: string) => ok<MarkupLayersResponse>(call(who, 'GET', path));
const commentsOf = (who: Person, path: string) =>
  ok<ReviewCommentsResponse>(call(who, 'GET', path));
const save = (who: Person, path: string, document = cloud, version?: number) =>
  call(who, 'PUT', `${path}/me`, {
    body: document,
    ...(version === undefined ? {} : { version }),
  });
const comment = (who: Person, path: string, body: object = { body: WORDS, lang: 'en' }) =>
  call(who, 'POST', path, { body });

describe('markup of a review, in real sessions', () => {
  it('is private until the decision, sealed by it, and shown when the review has ended', async () => {
    const s = await submitted();
    await decide('checker', s.id, { outcome: 'approved' });

    const empty = await layersOf('resident', s.layers);
    expect(empty).toMatchObject({ editable: true, myDraftLayerId: null, data: [] });
    expect(empty.canvasFileId).not.toBeNull();

    const saved = await save('resident', s.layers);
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.headers.etag).toBe('"1"');
    expect((await save('resident', s.layers)).statusCode).toBe(428);
    expect((await save('resident', s.layers, cloud, 1)).headers.etag).toBe('"2"');
    expect((await save('resident', s.layers, cloud, 1)).statusCode).toBe(409);

    // A second reviewer of the same step has a layer of their own.
    expect((await save('colleague', s.layers)).statusCode).toBe(200);
    const both = await layersOf('resident', s.layers);
    expect(both.data.map((layer) => [layer.mine, layer.state]).sort()).toEqual([
      [false, 'draft'],
      [true, 'draft'],
    ]);

    await ok(comment('resident', s.comments), 201);

    // The submitter learns nothing: no layer, no comment, no flag, and no change to the record.
    for (const who of ['engineer', 'checker', 'developer'] as const) {
      const answer = await call(who, 'GET', s.layers);
      if (answer.statusCode === 404) continue;
      expect(answer.json()).toMatchObject({ editable: false, myDraftLayerId: null, data: [] });
      expect((await commentsOf(who, s.comments)).data).toEqual([]);
    }
    expect((await save('engineer', s.layers)).statusCode).toBe(403);
    expect((await comment('engineer', s.comments)).statusCode).toBe(403);

    await decide('resident', s.id, { outcome: 'revise_and_resubmit', comment: 'Resubmit.' });

    const shown = await layersOf('engineer', s.layers);
    expect(shown).toMatchObject({ editable: false, myDraftLayerId: null });
    expect(shown.data.map((layer) => layer.state)).toEqual(['sealed', 'sealed']);
    expect(shown.data[0]?.document).toEqual(cloud);
    const [sealed] = (await commentsOf('engineer', s.comments)).data;
    expect(sealed).toMatchObject({
      state: 'sealed',
      body: WORDS,
      requiresAction: true,
      mine: false,
      rowVersion: null,
      organisationId: IDS.consultant,
    });
    expect(await count('markup_drafts', s.revisionId)).toBe(0);
    expect(await count('review_comment_drafts', s.revisionId)).toBe(0);

    expect((await save('resident', s.layers)).statusCode).toBe(403);
    expect((await comment('resident', s.comments)).statusCode).toBe(403);
  });

  it("keeps the contractor's internal check inside the contractor's company", async () => {
    const s = await submitted();
    expect((await save('checker', s.layers)).statusCode).toBe(200);
    await ok(comment('checker', s.comments), 201);
    expect((await call('resident', 'GET', s.layers)).statusCode).toBe(404);

    await decide('checker', s.id, { outcome: 'approved' });

    expect((await layersOf('resident', s.layers)).data).toEqual([]);
    expect((await commentsOf('resident', s.comments)).data).toEqual([]);
    expect((await layersOf('engineer', s.layers)).data).toMatchObject([{ state: 'sealed' }]);

    await decide('resident', s.id, { outcome: 'approved' });

    expect((await layersOf('resident', s.layers)).data).toEqual([]);
    expect((await layersOf('engineer', s.layers)).data).toHaveLength(1);
  });

  it('is not sealed unless its decider was shown exactly what it holds', async () => {
    const s = await submitted();
    await decide('checker', s.id, { outcome: 'approved' });
    const none = await shownTo('resident', s.id);
    expect(none).toMatchObject({ marks: 0, comments: 0 });
    await ok(comment('resident', s.comments), 201);

    const seen = await shownTo('resident', s.id);
    expect(seen).toMatchObject({ marks: 0, comments: 1 });
    // A colleague draws between the dialog and the decision.
    await ok(save('colleague', s.layers));
    expect((await commentsOf('resident', s.comments)).stepDrafts).toMatchObject({
      marks: 2,
      comments: 1,
    });
    expect((await layersOf('resident', s.layers)).data).toMatchObject([{ mine: false }]);

    for (const shown of [null, none, seen]) {
      const refused = await decision('resident', s.id, { outcome: 'approved' }, shown);
      expect(refused.statusCode, refused.body).toBe(409);
      expect(refused.json()).toMatchObject({ code: 'REVIEW_DRAFTS_CHANGED' });
    }
    expect(await count('markup_layers', s.revisionId)).toBe(0);
    expect((await read('resident', s.id)).state).toBe('in_review');

    // A change of the same size is seen too.
    const shown = await shownTo('resident', s.id);
    await ok(save('colleague', s.layers, cloud, 1));
    expect((await decision('resident', s.id, { outcome: 'approved' }, shown)).statusCode).toBe(409);
    await decide('resident', s.id, { outcome: 'approved' });
    expect(await count('markup_layers', s.revisionId)).toBe(1);
  });

  it('waits for a mark that is being saved while the decision arrives', async () => {
    const s = await submitted();
    await decide('checker', s.id, { outcome: 'approved' });
    await ok(save('colleague', s.layers));
    const shown = await shownTo('resident', s.id);
    const writer = await fixture.postgres.adminPool.connect();
    try {
      // A save in progress: it holds the step, and has not committed its mark yet.
      await writer.query('begin');
      const { rows } = await writer.query<{ workflow_step_id: string }>(
        `select s.workflow_step_id from submittal_review_steps s
          where s.submittal_revision_id = $1 and s.sealed_at is null for share`,
        [s.revisionId],
      );
      await writer.query(
        `update markup_drafts set updated_at = now() where workflow_step_id = $1`,
        [rows[0]?.workflow_step_id],
      );
      let answered = false;
      const pending = decision('resident', s.id, { outcome: 'approved' }, shown).finally(() => {
        answered = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      expect(answered).toBe(false);
      await writer.query('commit');
      expect((await pending).statusCode).toBe(409);
    } finally {
      writer.release();
    }
    expect(await count('markup_layers', s.revisionId)).toBe(0);
  });

  it('cannot be changed once sealed, by any role', async () => {
    const s = await submitted();
    await decide('checker', s.id, { outcome: 'approved' });
    await save('resident', s.layers);
    await ok(comment('resident', s.comments), 201);
    await decide('resident', s.id, { outcome: 'approved' });

    for (const table of ['markup_layers', 'markup_annotations', 'review_comments']) {
      const where = `where submittal_revision_id = '${s.revisionId}'`;
      await expect(
        run(`update ${table} set author_org_id = author_org_id ${where}`),
      ).rejects.toThrow(/sealed markup cannot be changed/);
      await expect(run(`delete from ${table} ${where}`)).rejects.toThrow(
        /sealed markup cannot be changed/,
      );
      await expect(run(`truncate ${table} cascade`)).rejects.toThrow(
        /sealed markup cannot be changed/,
      );
      const copy = `insert into ${table} select (jsonb_populate_record(t,
        jsonb_build_object('id', gen_random_uuid()))).* from ${table} t ${where} limit 1`;
      await expect(run(copy)).rejects.toThrow(/sealed only by the decision/);
    }
    // Nor can a draft be slipped in behind the decision.
    await expect(
      run(
        `insert into markup_drafts (tenant_id, project_id, submittal_revision_id, workflow_step_id,
           owner_org_id, author_user_id, attachment_id, document, updated_at)
         select tenant_id, project_id, submittal_revision_id, workflow_step_id, author_org_id,
           author_user_id, attachment_id, '{"schema": 1, "annotations": []}', now()
           from markup_layers where submittal_revision_id = $1 limit 1`,
        [s.revisionId],
      ),
    ).rejects.toThrow(/has been decided/);
  });

  it('refuses an approval while a comment asks for an action, and seals nothing', async () => {
    const s = await submitted();
    await decide('checker', s.id, { outcome: 'approved' });
    const written = await ok<ReviewComment>(
      comment('resident', s.comments, { body: WORDS, lang: 'en', requiresAction: true }),
      201,
    );

    const refused = await decision('resident', s.id, { outcome: 'approved' });
    expect(refused.statusCode, refused.body).toBe(422);
    expect(await count('review_comments', s.revisionId)).toBe(0);
    expect((await read('resident', s.id)).state).toBe('in_review');

    const path = `${s.comments}/${written.commentId}`;
    expect(
      (await call('colleague', 'PATCH', path, { body: { body: 'x' }, version: 1 })).statusCode,
    ).toBe(403);
    expect((await call('resident', 'PATCH', path, { body: { body: 'x' } })).statusCode).toBe(428);
    const changed = await ok<ReviewComment>(
      call('resident', 'PATCH', path, { body: { requiresAction: false }, version: 1 }),
    );
    expect(changed).toMatchObject({ requiresAction: false, rowVersion: 2, body: WORDS });
    expect((await call('resident', 'DELETE', path, { version: 1 })).statusCode).toBe(409);
    await ok(call('resident', 'DELETE', path, { version: 2 }));
    expect((await commentsOf('resident', s.comments)).data).toEqual([]);
    await decide('resident', s.id, { outcome: 'approved' });
  });

  it('writes a comment once for one key, and no words about money', async () => {
    const s = await submitted();
    const key = randomUUID();
    const first = await call('checker', 'POST', s.comments, {
      body: { body: WORDS, lang: 'en', anchor: { fileId: s.fileId, page: 1, x: 10, y: 20 } },
      key,
    });
    const again = await call('checker', 'POST', s.comments, {
      body: { body: WORDS, lang: 'en', anchor: { fileId: s.fileId, page: 1, x: 10, y: 20 } },
      key,
    });
    expect(again.statusCode, again.body).toBe(201);
    expect(again.json()).toEqual(first.json());
    expect((await commentsOf('checker', s.comments)).data).toHaveLength(1);

    const priced = { body: 'This costs AED 500,000 more.', lang: 'en' };
    expect((await comment('checker', s.comments, priced)).statusCode).toBe(422);
    const drawn: MarkupDocument = {
      schema: 1,
      annotations: [
        { page: 1, kind: 'text', geometry: { rect: [1, 1, 9000, 1200] }, text: 'AED 500,000' },
      ],
    };
    expect((await save('checker', s.layers, drawn)).statusCode).toBe(422);
  });

  it.each([
    ['A', 0],
    ['C', 1],
  ])(
    'shows an earlier step sealed %s to later reviewers, and after a withdrawal',
    async (letter, afterWithdrawal) => {
      const s = await submitted();
      await decide('checker', s.id, { outcome: 'approved' });
      await ok(save('resident', s.layers));
      // Seal the consultant's step while the round goes on, as a chain with two more steps would.
      const decider = await fixture.postgres.adminPool.connect();
      try {
        await decider.query('begin');
        const { rows } = await decider.query<{ workflow_step_id: string }>(
          `update submittal_review_steps set code_letter = $2
          where submittal_revision_id = $1 and step_key = 'consultantReview'
          returning workflow_step_id`,
          [s.revisionId, letter],
        );
        await decider.query(
          `insert into markup_layers (id, tenant_id, project_id, submittal_revision_id,
           workflow_step_id, author_org_id, author_user_id, attachment_id, canonical_sha256,
           colour_token)
         select id, tenant_id, project_id, submittal_revision_id, workflow_step_id, owner_org_id,
           author_user_id, attachment_id, $2, 'markup-1'
           from markup_drafts where workflow_step_id = $1`,
          [rows[0]?.workflow_step_id, 'cd'.repeat(32)],
        );
        await decider.query('commit');
      } finally {
        decider.release();
      }
      // A project manager with a login, which the seeded world lacks.
      const pmc = IDS.outsider;
      await run(
        `insert into participants (tenant_id, project_id, organisation_id, party_type, status,
         access_mode) values ($1, $2, $3, 'pmc', 'active', 'user') on conflict do nothing`,
        [IDS.tenantA, IDS.projectA1, pmc],
      );
      const client = IDS.client;
      for (const org of [pmc, client]) {
        await run(
          `insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id,
           grant_role, granted_by_org_id)
         values ($1, $2, 'submittal_revision', $3, $4, 'reviewer', $5)
         on conflict do nothing`,
          [IDS.tenantA, IDS.projectA1, s.revisionId, org, IDS.contractor],
        );
      }
      const open = (stepKey: string, stage: number, org: string) =>
        run(
          `insert into submittal_review_steps (tenant_id, project_id, submittal_revision_id,
           workflow_step_id, step_key, stage_index, organisation_id)
         values ($1, $2, $3, gen_random_uuid(), $4, $5, $6)`,
          [IDS.tenantA, IDS.projectA1, s.revisionId, stepKey, stage, org],
        );
      const sees = (org: string) =>
        fixture.asParty(org, async (tx) => {
          const found = await tx.execute(
            sql`select 1 from markup_layers where submittal_revision_id = ${s.revisionId}`,
          );
          return found.rows.length;
        });

      expect([await sees(pmc), await sees(client)]).toEqual([0, 0]);
      await open('pmcReview', 2, pmc);
      expect([await sees(pmc), await sees(client)]).toEqual([1, 0]);
      await open('clientReview', 3, client);
      expect([await sees(pmc), await sees(client)]).toEqual([1, 1]);
      // The side that waits for the answer is still told nothing.
      expect((await layersOf('engineer', s.layers)).data).toEqual([]);
      expect(await sees(IDS.contractor)).toBe(0);

      // A withdrawal ends the round for the submitter only if a step had sent the submittal back.
      await asReplica(`update submittal_revisions set state = 'withdrawn' where id = $1`, [
        s.revisionId,
      ]);
      expect(await sees(IDS.contractor)).toBe(afterWithdrawal);
    },
  );

  it('refuses a mark on a page the file does not have', async () => {
    const s = await submitted();
    const beyond: MarkupDocument = {
      schema: 1,
      annotations: [{ page: 3, kind: 'cloud', geometry: { rect: [1, 1, 10, 10] } }],
    };
    expect((await save('checker', s.layers, beyond)).statusCode).toBe(422);
    const anchored = { body: WORDS, lang: 'en', anchor: { fileId: s.fileId, page: 3, x: 1, y: 1 } };
    expect((await comment('checker', s.comments, anchored)).statusCode).toBe(422);
  });

  it('lets a colleague on the step remove a draft whose author has lost the role', async () => {
    const s = await submitted();
    await decide('checker', s.id, { outcome: 'approved' });
    const layer = await ok<{ layerId: string }>(save('colleague', s.layers));
    const asks = { body: WORDS, lang: 'en', requiresAction: true };
    const written = await ok<ReviewComment>(comment('colleague', s.comments, asks), 201);
    await run(
      `delete from project_member_roles r using project_members m
        where r.project_member_id = m.id and m.user_id = $1`,
      [users.get('colleague')],
    );
    expect((await decision('resident', s.id, { outcome: 'approved' })).statusCode).toBe(422);

    const path = `${s.comments}/${written.commentId}`;
    const words = { body: { body: 'Changed.' }, version: 1 };
    expect((await call('resident', 'PATCH', path, words)).statusCode).toBe(403);
    expect((await call('checker', 'DELETE', path, { version: 1 })).statusCode).toBe(403);
    await ok(call('resident', 'DELETE', path, { version: 1 }));
    const drawn = `${s.layers}/${layer.layerId}`;
    expect((await call('checker', 'DELETE', drawn, { version: 1 })).statusCode).toBe(403);
    expect((await call('resident', 'DELETE', drawn, { version: 2 })).statusCode).toBe(409);
    await ok(call('resident', 'DELETE', drawn, { version: 1 }));

    const { rows } = await run(
      `select action from audit_event where record_id = $1 and actor_id = $2
        and action like '%.delete' order by action`,
      [s.revisionId, users.get('resident')],
    );
    expect(rows).toEqual([{ action: 'markup_layer.delete' }, { action: 'review_comment.delete' }]);
    await decide('resident', s.id, { outcome: 'approved' });
    // Seated again for the tests that follow.
    await run(
      `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
       select tenant_id, id, 'resident_engineer', '{"disciplines": "all", "locations": "all"}'
         from project_members where user_id = $1`,
      [users.get('colleague')],
    );
  });

  it('keeps no character that would not print as it was typed', async () => {
    const s = await submitted();
    for (const bad of ['a\u0000b', 'a\ud800b', 'a\u202eb']) {
      expect((await comment('checker', s.comments, { body: bad, lang: 'en' })).statusCode).toBe(
        400,
      );
      const drawn = { schema: 1, annotations: [{ ...cloud.annotations[1], text: bad }] };
      expect((await save('checker', s.layers, drawn as MarkupDocument)).statusCode).toBe(400);
    }
    const arabic = '\u2067مسافة\u2069 a\u200db';
    const kept = await ok<ReviewComment>(
      comment('checker', s.comments, { body: arabic, lang: 'ar' }),
      201,
    );
    expect(kept.body).toBe(arabic);
  });

  it('makes a save that meets a decision wait for it, and then refuses it', async () => {
    const s = await submitted();
    const decider = await fixture.postgres.adminPool.connect();
    try {
      await decider.query('begin');
      await decider.query(
        `update submittal_review_steps set code_letter = 'A'
          where submittal_revision_id = $1 and step_key = 'contractorCheck'`,
        [s.revisionId],
      );
      let answered = false;
      const pending = save('checker', s.layers).then((answer) => {
        answered = true;
        return answer;
      });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      expect(answered).toBe(false);
      await decider.query('commit');
      expect((await pending).statusCode).toBe(403);
    } finally {
      decider.release();
    }
    expect(await count('markup_drafts', s.revisionId)).toBe(0);
  });

  it('refuses in the database a draft of another file or for another company', async () => {
    const [one, other] = [await submitted(), await submitted()];
    const insert = (fileId: string, org: string) =>
      run(
        `insert into markup_drafts (id, tenant_id, project_id, submittal_revision_id,
           workflow_step_id, owner_org_id, author_user_id, attachment_id, document)
         select gen_random_uuid(), tenant_id, project_id, submittal_revision_id, workflow_step_id,
           $3, $4, $2, '{"schema":1,"annotations":[]}'
           from submittal_review_steps where submittal_revision_id = $1`,
        [one.revisionId, fileId, org, users.get('checker')],
      );
    await expect(insert(other.fileId, IDS.contractor)).rejects.toThrow(/file of its own revision/);
    await expect(insert(one.fileId, IDS.consultant)).rejects.toThrow(/has been decided/);
  });

  it('holds the cap of comments when two arrive at once', async () => {
    const s = await submitted();
    await ok(comment('checker', s.comments), 201);
    await run(
      `insert into review_comment_drafts (id, tenant_id, project_id, submittal_revision_id,
         workflow_step_id, owner_org_id, author_user_id, body, lang)
       select gen_random_uuid(), tenant_id, project_id, submittal_revision_id, workflow_step_id,
         owner_org_id, author_user_id, body, lang
         from review_comment_drafts, generate_series(1, 198) where submittal_revision_id = $1`,
      [s.revisionId],
    );
    const answers = await Promise.all([
      comment('checker', s.comments),
      comment('checker', s.comments),
    ]);
    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([201, 422]);
  });

  it('checks the words of a changed comment, and the reader before a replay', async () => {
    const s = await submitted();
    const key = randomUUID();
    const body = { body: WORDS, lang: 'en' };
    const written = await ok<ReviewComment>(
      call('checker', 'POST', s.comments, { body, key }),
      201,
    );
    const priced = { body: { body: 'This costs AED 500,000 more.' }, version: 1 };
    const path = `${s.comments}/${written.commentId}`;
    expect((await call('checker', 'PATCH', path, priced)).statusCode).toBe(422);

    await asReplica(`update submittal_revisions set state = 'discarded' where id = $1`, [
      s.revisionId,
    ]);
    expect((await call('checker', 'POST', s.comments, { body, key })).statusCode).toBe(404);
  });

  it('keeps the draft of a cancelled step unwritable after the submittal is sent again', async () => {
    const s = await submitted();
    await ok(save('checker', s.layers));
    const written = await ok<ReviewComment>(comment('checker', s.comments), 201);
    await ok(
      call('engineer', 'POST', `/submittals/${s.id}/recall`, {
        body: { reason: 'Wrong sheet attached.' },
        version: (await read('engineer', s.id)).rowVersion,
      }),
    );
    await ok(
      call('engineer', 'POST', `/submittals/${s.id}/submit`, {
        version: (await read('engineer', s.id)).rowVersion,
      }),
    );
    expect((await layersOf('checker', s.layers)).data).toMatchObject([{ rowVersion: null }]);
    expect((await commentsOf('checker', s.comments)).data).toMatchObject([{ rowVersion: null }]);
    const path = `${s.comments}/${written.commentId}`;
    expect((await call('checker', 'DELETE', path, { version: 1 })).statusCode).toBe(403);
  });

  it('cannot be drawn on a file of another submittal', async () => {
    const [one, other] = [await submitted(), await submitted()];
    const crossed = one.layers.replace(one.fileId, other.fileId);
    expect((await call('checker', 'GET', crossed)).statusCode).toBe(404);
    expect((await save('checker', crossed)).statusCode).toBe(404);
    const anchored = {
      body: WORDS,
      lang: 'en',
      anchor: { fileId: other.fileId, page: 1, x: 1, y: 1 },
    };
    expect((await comment('checker', one.comments, anchored)).statusCode).toBe(404);
  });

  it('leaves the drafts of a recalled submittal with their company, unwritable and unsealed', async () => {
    const s = await submitted();
    await save('checker', s.layers);
    const written = await ok<ReviewComment>(comment('checker', s.comments), 201);

    await ok(
      call('engineer', 'POST', `/submittals/${s.id}/recall`, {
        body: { reason: 'Wrong sheet attached.' },
        version: (await read('engineer', s.id)).rowVersion,
      }),
    );

    expect((await layersOf('checker', s.layers)).data).toMatchObject([{ state: 'draft' }]);
    expect((await save('checker', s.layers, cloud, 1)).statusCode).toBe(403);
    const path = `${s.comments}/${written.commentId}`;
    expect((await call('checker', 'DELETE', path, { version: 1 })).statusCode).toBe(403);
    expect((await call('resident', 'GET', s.layers)).statusCode).toBe(404);
    expect(await count('markup_layers', s.revisionId)).toBe(0);
  });

  it('is closed to a person who lost the role, while the work stays for the others', async () => {
    const s = await submitted();
    await decide('checker', s.id, { outcome: 'approved' });
    await save('colleague', s.layers);
    const written = await ok<ReviewComment>(comment('colleague', s.comments), 201);

    await run(
      `delete from project_member_roles r using project_members m
        where r.project_member_id = m.id and m.user_id = $1`,
      [users.get('colleague')],
    );

    const path = `${s.comments}/${written.commentId}`;
    for (const answer of [
      await call('colleague', 'GET', s.layers),
      await call('colleague', 'GET', s.comments),
      await save('colleague', s.layers, cloud, 1),
      await comment('colleague', s.comments),
      await call('colleague', 'PATCH', path, { body: { body: 'x' }, version: 1 }),
      await call('colleague', 'DELETE', path, { version: 1 }),
    ]) {
      expect([403, 404], answer.body).toContain(answer.statusCode);
    }
    // What they drew is sealed with the step, so no mark is lost.
    await decide('resident', s.id, { outcome: 'approved' });
    expect((await layersOf('resident', s.layers)).data).toMatchObject([{ state: 'sealed' }]);
  });
});

describe('a departure from the specification, flagged in a comment', () => {
  const flag = { severity: 'major', specSectionRef: '09 30 00' };
  const flagged = { body: WORDS, lang: 'en', deviation: flag };

  const atTheResident = async () => {
    const s = await submitted();
    await decide('checker', s.id, { outcome: 'approved' });
    raised.length = 0;
    return s;
  };

  it('reaches the register once, when the step is sealed, without any words', async () => {
    const s = await atTheResident();
    const draft = await ok<ReviewComment>(comment('resident', s.comments, flagged), 201);
    expect(draft.deviation).toEqual(flag);
    await ok(comment('resident', s.comments), 201);
    expect(raised).toEqual([]);

    await decide('resident', s.id, { outcome: 'revise_and_resubmit', comment: 'Resubmit.' });

    expect(raised).toEqual([
      { sourceKind: 'submittal_review', sourceRecordId: s.id, sourceRevisionNo: 1, ...flag },
    ]);
    const { data } = await commentsOf('engineer', s.comments);
    expect(data.map((each) => each.deviation)).toEqual(expect.arrayContaining([flag, null]));
    const { rows } = await run(
      `select deviation_ref from review_comments
        where submittal_revision_id = $1 and is_deviation`,
      [s.revisionId],
    );
    expect(rows).toEqual([{ deviation_ref: 'DEV-1' }]);
  });

  it('is not taken on the contractor’s own check, which never reaches the other side', async () => {
    const s = await submitted();

    const added = await comment('checker', s.comments, flagged);
    const plain = await ok<ReviewComment>(comment('checker', s.comments), 201);
    const changed = await call('checker', 'PATCH', `${s.comments}/${plain.commentId}`, {
      body: { deviation: flag },
      version: plain.rowVersion ?? 0,
    });

    expect([added.statusCode, changed.statusCode]).toEqual([422, 422]);
  });

  it('is not raised once the reviewer has taken the flag back', async () => {
    const s = await atTheResident();
    const draft = await ok<ReviewComment>(comment('resident', s.comments, flagged), 201);
    const changed = await ok<ReviewComment>(
      call('resident', 'PATCH', `${s.comments}/${draft.commentId}`, {
        body: { deviation: null },
        version: draft.rowVersion ?? 0,
      }),
    );
    expect(changed.deviation).toBeNull();

    await decide('resident', s.id, { outcome: 'revise_and_resubmit', comment: 'Resubmit.' });

    expect(raised).toEqual([]);
  });
});
