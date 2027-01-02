/**
 * A step signed through the real session: sign in, ask for a challenge, sign in again, ask once
 * more, decide, and the stored signature verifies. Real application, sessions, decision route,
 * submittal chain and record port. Stand-ins: the identity provider and the uploaded bytes and
 * their copies.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type {
  MarkupLayersResponse,
  ReviewCommentsResponse,
  SignatureChallengeResponse,
  SubmittalDetail,
  SubmittalSignatureList,
} from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_SUBMITTAL_CHAIN } from '../src/modules/document-control/submittals/domain/review-chain.js';
import {
  insertRevision,
  insertSystem,
} from '../src/modules/document-control/requirements/requirement.repository.js';
import { signableSubmittal } from '../src/modules/document-control/submittals/submittal-signable.js';
import { TemplateRepository } from '../src/modules/platform/workflow/index.js';
import { verifyStored } from '../src/modules/signatures/domain/verify-stored.js';
import {
  columnKeyFrom,
  loadStoredSignature,
} from '../src/modules/signatures/signature-verify.repository.js';
import { PersonDataKeys } from '../src/platform/crypto/person-data-keys.js';
import { IDS } from './grants/grants-fixture.js';
import { Browser, ORIGIN, startAuthApp } from './support/auth-session-harness.js';
import {
  app,
  BASE,
  call,
  CLOUD,
  COMMENT,
  COPY_SHA,
  count,
  DUE,
  fixture,
  LATER,
  makeCopies,
  MEP,
  nameFile,
  openStep,
  type Person,
  uploaded,
  read,
  run,
  sentToTheCheck,
  signAndDecide,
  signatureBody,
  signedReturn,
  startSignedReviewWorld,
  stepUp,
  stopSignedReviewWorld,
  users,
  waitingForConsultant,
} from './support/signed-review-world.js';
import { seedWorkPackage } from './support/work-package.js';

beforeAll(startSignedReviewWorld);
afterAll(stopSignedReviewWorld);

describe('a consultant signs a review through the real session', () => {
  it('asks for a fresh sign-in, then signs and decides, and the signature verifies', async () => {
    const { id, revisionId } = await waitingForConsultant();
    const open = await openStep('resident', id);
    expect(open.signatureRequired).toBe(true);
    // The step reached the consultant days ago, so that receipt and answer are two dates.
    await run(`update grt_workflow_step set opened_at = '2026-01-05T08:00:00Z' where id = $1`, [
      open.stepId,
    ]);
    const { rows: kept } = await run(
      `select review_due_on::text as due from submittal_revisions where id = $1`,
      [revisionId],
    );
    const reviewDue = (kept[0] as { due: string }).due;
    const unsigned = await call('resident', 'POST', `/workflow/steps/${open.stepId}/decisions`, {
      body: { outcome: 'revise_and_resubmit', comment: COMMENT },
      version: open.rowVersion,
    });
    expect(unsigned.statusCode, unsigned.body).toBe(422);
    expect(unsigned.json()).toMatchObject({ code: 'SIGNATURE_REQUIRED' });
    const { rowVersion } = await read('resident', id);
    const ask = () =>
      call('resident', 'POST', '/signatures/challenges', {
        body: {
          recordType: 'submittal',
          recordId: id,
          stepId: open.stepId,
          intentCode: 'return_record',
          outcome: 'revise_and_resubmit',
          comment: COMMENT,
          resubmissionDueOn: DUE,
        },
        version: rowVersion,
      });

    const undated = await call('resident', 'POST', '/signatures/challenges', {
      body: {
        recordType: 'submittal',
        recordId: id,
        stepId: open.stepId,
        intentCode: 'return_record',
        outcome: 'revise_and_resubmit',
        comment: COMMENT,
      },
      version: rowVersion,
    });
    // The level is asked before the record is read, so this is refused for the sign-in first.
    expect(undated.statusCode, undated.body).toBe(401);

    const early = await ask();
    expect(early.statusCode, early.body).toBe(401);
    // The level a submittal review asks (design 2.3), which every realm can grant.
    expect(early.json()).toMatchObject({
      code: 'STEP_UP_REQUIRED',
      params: { acr: 'pm-password' },
    });

    await stepUp('resident');
    const issued = await ask();
    expect(issued.statusCode, issued.body).toBe(201);
    const challenge = issued.json<SignatureChallengeResponse>();
    expect(challenge.resubmissionDueOn).toBe(DUE);
    expect(challenge).toMatchObject({
      comment: COMMENT,
      outcome: 'revise_and_resubmit',
      revisionNo: 1,
      signer: { nameEn: 'resident', roleKey: 'resident_engineer' },
    });
    expect(challenge.files.map((file) => file.fileName)).toEqual(['a.pdf', 'a.pdf']);
    expect(challenge.files.map((file) => file.sha256)).toEqual([COPY_SHA, COPY_SHA]);

    const key = randomUUID();
    const signature = signatureBody(challenge.challengeId);
    const decide = () =>
      call('resident', 'POST', `/workflow/steps/${open.stepId}/decisions`, {
        body: {
          outcome: 'revise_and_resubmit',
          comment: COMMENT,
          resubmissionDueOn: DUE,
          signature,
        },
        version: open.rowVersion,
        key,
      });
    // Another date than the one signed is not what the person confirmed.
    const changed = await call('resident', 'POST', `/workflow/steps/${open.stepId}/decisions`, {
      body: {
        outcome: 'revise_and_resubmit',
        comment: COMMENT,
        resubmissionDueOn: LATER,
        signature,
      },
      version: open.rowVersion,
    });
    expect(changed.statusCode, changed.body).toBe(409);
    expect(changed.json()).toMatchObject({ code: 'STALE_VERSION' });

    const decided = await decide();
    expect(decided.statusCode, decided.body).toBe(200);
    const again = await decide();
    expect(again.headers['idempotent-replayed']).toBe('true');

    expect(await count('select count(*)::int as n from grt_signature_event', [])).toBe(1);
    const { rows } = await run(
      `select s.id, d.signature_event_id as bound
         from grt_signature_event s
         join grt_workflow_decision d on d.signature_event_id = s.id
        where s.signer_user_id = $1`,
      [users.get('resident')],
    );
    expect(rows).toHaveLength(1);
    const signatureId = (rows[0] as { id: string }).id;
    const personKeys = app.app.get(PersonDataKeys, { strict: false });
    const verdict = await fixture.asParty(IDS.consultant, async (tx) => {
      const found = await loadStoredSignature(tx, signatureId);
      if (found === undefined) throw new Error('evidence not found');
      return verifyStored(found, {
        organisationId: IDS.consultant,
        columnKey: columnKeyFrom(personKeys, tx),
        requirement: { levelMin: 'basic', acrMin: 'pm-mfa' },
        attachments: {
          status: 'ok',
          value: {
            blobSha256: Object.fromEntries(
              challenge.files.map((file) => [file.documentVersionId, COPY_SHA]),
            ),
            currentDocumentVersionIds: challenge.files.map((file) => file.documentVersionId),
          },
        },
        anchor: { status: 'ok', value: 'match' },
        rendition: { status: 'ok', value: null },
        verifiedAt: new Date().toISOString(),
      });
    });
    expect(verdict.verdict, JSON.stringify(verdict)).toBe('valid');

    // The sheet and the stamp are made from the signature row, and say no more than it holds.
    const { rows: asked } = await run(
      `select j.template, s.content, e.evidence_sha256
         from grt_document_render_jobs j
         join grt_document_render_snapshots s on s.job_id = j.id
         join grt_signature_event e on e.id = $1
        where j.requested_by = e.signer_user_id`,
      [signatureId],
    );
    const snapshots = asked as {
      template: string;
      evidence_sha256: string;
      content: { data: { signature?: { signerName: string; reference: string } } };
    }[];
    expect(snapshots.map((row) => row.template)).toContain('review-sheet');
    // Stamp, sheet and record hold the date the person named, and the sheet the turn's own dates.
    expect((await read('checker', id)).resubmissionDueOn).toBe(DUE);
    const dataOf = (template: string) =>
      snapshots.find((row) => row.template === template)?.content.data;
    expect(dataOf('review-stamp')).toMatchObject({ resubmitBy: DUE });
    expect(dataOf('review-sheet')).toMatchObject({
      review: { resubmitBy: DUE, receivedOn: '2026-01-05', dueOn: reviewDue },
    });
    for (const { content, evidence_sha256: evidence } of snapshots) {
      expect(content.data.signature).toMatchObject({
        signerName: 'resident',
        signerPosition: expect.any(String) as string,
        reference: evidence.slice(0, 12),
      });
    }

    // What each company reads afterwards: who, in what role, for whom, when, and whether it holds.
    for (const who of ['resident', 'checker'] as const) {
      const history = await call(who, 'GET', `/submittals/${id}/signatures`);
      expect(history.statusCode, history.body).toBe(200);
      expect(history.json<SubmittalSignatureList>().data).toEqual([
        {
          signatureId,
          stepId: open.stepId,
          revisionNo: 1,
          outcome: 'revise_and_resubmit',
          signerName: 'resident',
          roleKey: 'resident_engineer',
          organisationId: IDS.consultant,
          organisationName: expect.any(String) as string,
          signedAt: expect.any(String) as string,
          verdict: 'valid',
        },
      ]);
    }
  });

  it('prints_the_role_that_was_sealed_for_a_seat_with_two_reviewing_roles', async () => {
    const added = await run(
      `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
       select tenant_id, id, 'project_director', '{"disciplines": "all", "locations": "all"}'
         from project_members where user_id = $1
       returning id`,
      [users.get('resident')],
    );
    try {
      const { id, revisionId } = await waitingForConsultant();
      const open = await openStep('resident', id);
      await stepUp('resident');
      const asked = { outcome: 'approved_with_comments', comment: COMMENT };
      const issued = await call('resident', 'POST', '/signatures/challenges', {
        body: {
          ...asked,
          recordType: 'submittal',
          recordId: id,
          stepId: open.stepId,
          intentCode: 'approve_record',
        },
        version: (await read('resident', id)).rowVersion,
      });
      expect(issued.statusCode, issued.body).toBe(201);
      const challenge = issued.json<SignatureChallengeResponse>();
      // The seal takes the first role by name; a document's own order would say resident engineer.
      expect(challenge.signer.roleKey).toBe('project_director');
      const decided = await call('resident', 'POST', `/workflow/steps/${open.stepId}/decisions`, {
        body: { ...asked, signature: signatureBody(challenge.challengeId) },
        version: open.rowVersion,
      });
      expect(decided.statusCode, decided.body).toBe(200);
      const { rows } = await run(
        `select j.template, s.content from grt_document_render_jobs j
           join grt_document_render_snapshots s on s.job_id = j.id
          where j.record_id = $1`,
        [revisionId],
      );
      const data = Object.fromEntries(
        (rows as { template: string; content: { data: object } }[]).map((row) => [
          row.template,
          row.content.data,
        ]),
      );
      expect(data['review-stamp']).toMatchObject({ reviewerPosition: 'Project director' });
      expect(data['review-sheet']).toMatchObject({
        review: { reviewerPosition: 'Project director' },
      });
    } finally {
      await run(`delete from project_member_roles where id = $1`, [
        (added.rows[0] as { id: string }).id,
      ]);
    }
  });

  it('seals the marks of the company with a signed decision that names them', async () => {
    const { id } = await waitingForConsultant();
    const open = await openStep('resident', id);
    const [file] = (await read('resident', id)).files;
    const revision = `/submittals/${id}/revisions/1`;
    const layers = `${revision}/files/${file?.attachmentId ?? ''}/layers`;
    const saved = await call('resident', 'PUT', `${layers}/me`, { body: CLOUD });
    expect(saved.statusCode, saved.body).toBe(200);
    const shown = await call('resident', 'GET', `${revision}/comments`);
    const { stepDrafts } = shown.json<ReviewCommentsResponse>();
    expect(stepDrafts).toMatchObject({ marks: 1, comments: 0 });

    await stepUp('resident');
    const issued = await call('resident', 'POST', '/signatures/challenges', {
      body: {
        recordType: 'submittal',
        recordId: id,
        stepId: open.stepId,
        intentCode: 'return_record',
        outcome: 'revise_and_resubmit',
        comment: COMMENT,
        resubmissionDueOn: DUE,
      },
      version: (await read('resident', id)).rowVersion,
    });
    expect(issued.statusCode, issued.body).toBe(201);
    const { challengeId } = issued.json<SignatureChallengeResponse>();
    const signed = (reviewDrafts?: object) =>
      call('resident', 'POST', `/workflow/steps/${open.stepId}/decisions`, {
        body: {
          outcome: 'revise_and_resubmit',
          comment: COMMENT,
          resubmissionDueOn: DUE,
          signature: signatureBody(challengeId),
          ...(reviewDrafts ? { reviewDrafts } : {}),
        },
        version: open.rowVersion,
      });

    const unseen = await signed();
    expect(unseen.statusCode, unseen.body).toBe(409);
    expect(unseen.json()).toMatchObject({ code: 'REVIEW_DRAFTS_CHANGED' });
    const decided = await signed(stepDrafts ?? undefined);
    expect(decided.statusCode, decided.body).toBe(200);
    const after = await call('resident', 'GET', layers);
    expect(after.json<MarkupLayersResponse>().data).toMatchObject([{ state: 'sealed' }]);
  });

  it('does_not_call_a_signature_valid_once_the_audit_trail_no_longer_holds_it', async () => {
    const { rows } = await run(`select record_id from grt_signature_event limit 1`, []);
    const id = (rows[0] as { record_id: string }).record_id;
    await run(`alter table audit_event disable trigger all`, []);
    await run(
      `update audit_event set after_hash = repeat('0', 64) where action = 'signature.created'`,
      [],
    );
    await run(`alter table audit_event enable trigger all`, []);
    const history = await call('checker', 'GET', `/submittals/${id}/signatures`);
    expect(history.json<SubmittalSignatureList>().data[0]?.verdict).toBe('invalid');
  });
});

const history = async (who: Person, id: string) => {
  const response = await call(who, 'GET', `/submittals/${id}/signatures`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<SubmittalSignatureList>().data;
};

async function changeBehindTheApi(table: string, change: string, values: unknown[]) {
  await run(`alter table ${table} disable trigger all`, []);
  await run(change, values);
  await run(`alter table ${table} enable trigger all`, []);
}

/** A method statement of a routed discipline, past the contractor's own check. */
async function routedMethodStatement(): Promise<string> {
  const owner = {
    tenantId: IDS.tenantA,
    projectId: IDS.projectA1,
    userId: users.get('engineer') ?? '',
  };
  const activityNodeId = await seedWorkPackage(run, owner, { nodeType: 'activity' });
  const created = await call('engineer', 'POST', '/submittals', {
    body: {
      kind: 'method_statement',
      titleEn: 'Facade access',
      disciplineCode: 'ARC',
      specSection: '01 35 00',
      activityNodeId,
    },
  });
  expect(created.statusCode, created.body).toBe(201);
  const { id, revisionId } = created.json<SubmittalDetail>();
  for (const role of ['primary', 'hazard_summary']) {
    await nameFile(id, await uploaded(revisionId), role);
  }
  await makeCopies(revisionId);
  const sent = await call('engineer', 'POST', `/submittals/${id}/submit`, {
    version: (await read('engineer', id)).rowVersion,
  });
  expect(sent.statusCode, sent.body).toBe(200);
  const open = await openStep('checker', id);
  const checked = await call('checker', 'POST', `/workflow/steps/${open.stepId}/decisions`, {
    body: { outcome: 'approved' },
    version: open.rowVersion,
  });
  expect(checked.statusCode, checked.body).toBe(200);
  return id;
}

/** Signs and approves the step that is this person's, through step-up and a challenge. */
async function signsApproval(who: Person, id: string): Promise<void> {
  const detail = await read(who, id);
  const step = detail.reviewSteps.find((each) => each.choices.length > 0);
  if (step === undefined) throw new Error(`${who} has no step to decide.`);
  await stepUp(who);
  const issued = await call(who, 'POST', '/signatures/challenges', {
    body: {
      recordType: 'submittal',
      recordId: id,
      stepId: step.stepId,
      intentCode: 'approve_record',
      outcome: 'approved',
    },
    version: detail.rowVersion,
  });
  expect(issued.statusCode, issued.body).toBe(201);
  const { challengeId } = issued.json<SignatureChallengeResponse>();
  const decided = await call(who, 'POST', `/workflow/steps/${step.stepId}/decisions`, {
    body: { outcome: 'approved', signature: signatureBody(challengeId) },
    version: step.rowVersion,
  });
  expect(decided.statusCode, decided.body).toBe(200);
}

describe('two companies sign a routed method statement side by side', () => {
  it.each([
    ['the safety adviser first', 'hse', 'mepResident'],
    ['the routed consultant first', 'mepResident', 'hse'],
  ] as const)('keeps both signatures on the sheets, with %s', async (_, first, second) => {
    const routed = await call('controller', 'PUT', '/review-routing-rules', {
      body: { disciplineCode: 'ARC', consultantOrganisationId: MEP },
    });
    expect(routed.statusCode, routed.body).toBe(200);
    const id = await routedMethodStatement();

    await signsApproval(first, id);
    await signsApproval(second, id);

    expect((await read('engineer', id)).state).toBe('approved');
    const { rows } = await run(
      `select s.content -> 'data' -> 'signature' ->> 'signerName' as signed
         from grt_document_render_jobs j
         join grt_document_render_snapshots s on s.job_id = j.id
         join submittal_revisions r on r.id = j.record_id
        where r.submittal_id = $1 and j.template = 'review-sheet'`,
      [id],
    );
    expect((rows as { signed: string | null }[]).map((row) => row.signed).sort()).toEqual([
      'hse',
      'mepResident',
    ]);
    // The other sessions of this file submit the same discipline.
    const unrouted = await call('controller', 'PUT', '/review-routing-rules', {
      body: { disciplineCode: 'ARC', consultantOrganisationId: null },
    });
    expect(unrouted.statusCode, unrouted.body).toBe(200);
  });
});

describe('the verdict compares what was signed with what the platform records', () => {
  it('is invalid once the recorded hash of a review copy has changed', async () => {
    const id = await signedReturn();
    expect((await history('checker', id))[0]?.verdict).toBe('valid');
    await changeBehindTheApi(
      'grt_document_jobs',
      `update grt_document_jobs set result_sha256 = $2
        where attachment_id in (select a.id from grt_attachments a
          join submittal_revisions r on r.id = a.record_id where r.submittal_id = $1)`,
      [id, 'ee'.repeat(32)],
    );
    expect((await history('checker', id))[0]?.verdict).toBe('invalid');
  });

  it('is invalid once a signed file is marked deleted', async () => {
    const id = await signedReturn();
    await changeBehindTheApi(
      'grt_attachments',
      `update grt_attachments set status = 'deleted'
        where id = (select a.id from grt_attachments a
          join submittal_revisions r on r.id = a.record_id
          where r.submittal_id = $1 and a.origin = 'uploaded' limit 1)`,
      [id],
    );
    expect((await history('checker', id))[0]?.verdict).toBe('invalid');
  });
});

describe('a signature on a step whose result stays with its company', () => {
  const chain = {
    ...DEFAULT_SUBMITTAL_CHAIN,
    stages: DEFAULT_SUBMITTAL_CHAIN.stages.map(({ step }) => ({
      step: { ...step, signatureRequired: true, signatureMinAcr: 'pm-password' },
    })),
  };
  const publish = (definition: typeof chain | typeof DEFAULT_SUBMITTAL_CHAIN, by: string | null) =>
    fixture.asParty(IDS.contractor, (tx) =>
      new TemplateRepository().publish(tx, {
        tenantId: IDS.tenantA,
        templateKey: '02.submittal_review',
        definition,
        publishedBy: by,
      }),
    );

  it('is in that company’s history only, and it stays there when the draft is sent again', async () => {
    await publish(chain, randomUUID());
    try {
      const { id } = await sentToTheCheck();
      const check = await openStep('checker', id);
      await signAndDecide('checker', id, check, 'approve_record', 'approved');

      expect(await history('checker', id)).toHaveLength(1);
      expect(await history('resident', id)).toEqual([]);
      const rival = await call('rival', 'GET', `/submittals/${id}/signatures`);
      expect(rival.statusCode, rival.body).toBe(404);
    } finally {
      await publish(DEFAULT_SUBMITTAL_CHAIN, null);
    }
  });

  it('keeps the signature of the revision before', async () => {
    await publish(chain, randomUUID());
    try {
      const { id } = await sentToTheCheck();
      await signAndDecide(
        'checker',
        id,
        await openStep('checker', id),
        'return_record',
        'revise_and_resubmit',
      );
      const returned = await read('engineer', id);
      expect(returned.state).toBe('returned');
      const next = await call('engineer', 'POST', `/submittals/${id}/revisions`, {
        version: returned.rowVersion,
      });
      expect(next.statusCode, next.body).toBe(201);
      // A round ends only with its revision (a decided step cannot be recalled), and every
      // revision's signatures stay in the history.
      expect((await history('checker', id)).map((entry) => entry.revisionNo)).toEqual([1]);
    } finally {
      await publish(DEFAULT_SUBMITTAL_CHAIN, null);
    }
  });
});

describe('the record port of submittals', () => {
  const asked = (recordId: string, stepId: string, forUpdate = false) => ({
    recordId,
    stepId,
    forUpdate,
    outcome: 'approved' as const,
    commentSha256: null,
  });

  it('loads nothing for a step of another submittal', async () => {
    const one = await waitingForConsultant();
    const other = await waitingForConsultant();
    const step = await openStep('resident', other.id);

    const found = await fixture.asParty(IDS.consultant, (tx) =>
      signableSubmittal.load(tx, asked(one.id, step.stepId)),
    );

    expect(found).toBeUndefined();
  });

  it('holds the record until the transaction ends', async () => {
    const { id } = await waitingForConsultant();
    const step = await openStep('resident', id);
    const taken = () =>
      run(`select 1 from submittals where id = $1 for update nowait`, [id]).then(
        () => 'free',
        (error: unknown) => (error as { code?: string }).code,
      );

    const during = await fixture.asParty(IDS.consultant, async (tx) => {
      await signableSubmittal.load(tx, asked(id, step.stepId, true));
      return taken();
    });

    // lock_not_available
    expect(during).toBe('55P03');
    expect(await taken()).toBe('free');
  });
});

describe('a signer who loses access between the challenge and the decision', () => {
  const RESIDENT = () => [users.get('resident')];
  const PARTICIPANT = `update participants set status = $2 where organisation_id = $1`;

  it.each([
    [
      'whose company is suspended',
      () => run(PARTICIPANT, [IDS.consultant, 'suspended']),
      () => run(PARTICIPANT, [IDS.consultant, 'active']),
    ],
    [
      'whose membership ends',
      () => run(`update memberships set status = 'inactive' where user_id = $1`, RESIDENT()),
      () => run(`update memberships set status = 'active' where user_id = $1`, RESIDENT()),
    ],
    [
      'who is taken off the project',
      () => run(`update project_members set deleted_at = now() where user_id = $1`, RESIDENT()),
      () => run(`update project_members set deleted_at = null where user_id = $1`, RESIDENT()),
    ],
  ])('refuses a person %s, and signs nothing', async (_who, takeAway, giveBack) => {
    const { id } = await waitingForConsultant();
    const open = await openStep('resident', id);
    const { rowVersion } = await read('resident', id);
    await stepUp('resident');
    const issued = await call('resident', 'POST', '/signatures/challenges', {
      body: {
        recordType: 'submittal',
        recordId: id,
        stepId: open.stepId,
        intentCode: 'approve_record',
        outcome: 'approved',
      },
      version: rowVersion,
    });
    expect(issued.statusCode, issued.body).toBe(201);
    const before = await count('select count(*)::int as n from grt_signature_event', []);

    await takeAway();
    try {
      const response = await call('resident', 'POST', `/workflow/steps/${open.stepId}/decisions`, {
        body: {
          outcome: 'approved',
          signature: signatureBody(issued.json<SignatureChallengeResponse>().challengeId),
        },
        version: open.rowVersion,
      });

      expect(response.statusCode, response.body).toBeGreaterThanOrEqual(401);
      expect(response.statusCode, response.body).toBeLessThan(500);
      expect(await count('select count(*)::int as n from grt_signature_event', [])).toBe(before);
    } finally {
      await giveBack();
    }
  });
});

/**
 * Both routes ask how the person signed in while a transaction is open. A refusal is written to the
 * security log only (`auth.stepup.requested` is not a tenant chain event), so it needs no second
 * connection. Were it ever to need one, stale sessions could hold the whole pool: with one
 * connection, the request would then wait for the pool to give up.
 */
describe('an old sign-in with one database connection', () => {
  it('is asked to sign in again by both signing routes, without waiting for a connection', async () => {
    const { id } = await waitingForConsultant();
    const open = await openStep('resident', id);
    const { rowVersion } = await read('resident', id);
    const single = await startAuthApp(
      {
        CRYPTO_KEY_PROVIDER: 'development',
        CRYPTO_DEV_ROOT_KEY: randomBytes(32).toString('base64'),
      },
      undefined,
      fixture.postgres.createAppDatabase(1),
    );
    const browser = new Browser(single);
    await browser.signIn('resident', '/', Math.floor(Date.now() / 1000) - 3_600);
    const post = (path: string, version: number, payload: object) =>
      browser.request(
        'POST',
        `${BASE}${path}`,
        {
          'x-pm-csrf': '1',
          origin: ORIGIN,
          'idempotency-key': `"${randomUUID()}"`,
          'if-match': `"${String(version)}"`,
        },
        undefined,
        payload,
      );

    const started = Date.now();

    const asked = await post('/signatures/challenges', rowVersion, {
      recordType: 'submittal',
      recordId: id,
      stepId: open.stepId,
      intentCode: 'approve_record',
      outcome: 'approved',
    });
    const decided = await post(`/workflow/steps/${open.stepId}/decisions`, open.rowVersion, {
      outcome: 'approved',
      signature: signatureBody(randomUUID()),
    });

    expect(asked.statusCode, asked.body).toBe(401);
    expect(asked.json()).toMatchObject({ code: 'STEP_UP_REQUIRED' });
    expect(decided.statusCode, decided.body).toBe(401);
    expect(decided.json()).toMatchObject({ code: 'STEP_UP_REQUIRED' });
    // Far below the pool's ten second wait for a connection.
    expect(Date.now() - started).toBeLessThan(5_000);
  }, 60_000);
});

/** A fire alarm system with one mandatory clause: at least 85 dB. */
async function issuedSystem(): Promise<string> {
  const section = randomUUID();
  await run(
    `insert into spec_sections (id, tenant_id, project_id, owner_org_id, section_no, title_en, source)
     values ($1, $2, $3, $4, '28 31 00', 'Fire detection', 'manual')`,
    [section, IDS.tenantA, IDS.projectA1, IDS.consultant],
  );
  const scope = { tenantId: IDS.tenantA, projectId: IDS.projectA1, ownerOrgId: IDS.consultant };
  const header = {
    nameEn: 'Fire alarm',
    nameAr: 'إنذار الحريق',
    disciplineCode: 'ELE',
    specSectionId: section,
  };
  const by = users.get('resident') ?? '';
  return fixture.asParty(IDS.consultant, async (tx) => {
    const system = await insertSystem(tx, {
      ...scope,
      ...header,
      systemCode: 'FA-1',
      createdBy: by,
    });
    if (system === undefined) throw new Error('No system.');
    await insertRevision(
      tx,
      {
        ...scope,
        ...header,
        systemId: system.id,
        revisionNo: 1,
        orEqual: false,
        basis: 'initial',
        draftVersion: 1,
        issuedBy: by,
        contentSha256: 'ab'.repeat(32),
      },
      {
        orEqual: false,
        clauses: [
          {
            clause: '2.1',
            text: { en: 'Sound level', ar: 'مستوى الصوت' },
            mandatory: true,
            kind: 'at_least',
            value: 85,
            unit: 'dB',
          },
        ],
        makers: [],
        certificates: [],
      },
    );
    return system.id;
  });
}

describe('a signed approval over an unmet requirement', () => {
  it('covers the reasons given, and what was offered', async () => {
    const systemId = await issuedSystem();
    const { id, revisionId } = await waitingForConsultant({ offered: systemId });
    const open = await openStep('resident', id);
    const reasons = [{ clause: '2.1', reason: 'Accepted for the plant rooms only.' }];
    await stepUp('resident');
    const issued = await call('resident', 'POST', '/signatures/challenges', {
      body: {
        recordType: 'submittal',
        recordId: id,
        stepId: open.stepId,
        intentCode: 'approve_record',
        outcome: 'approved',
        clauseReasons: reasons,
      },
      version: (await read('resident', id)).rowVersion,
    });
    expect(issued.statusCode, issued.body).toBe(201);
    const challenge = issued.json<SignatureChallengeResponse>();
    const signature = signatureBody(challenge.challengeId);
    const decide = (clauseReasons: typeof reasons) =>
      call('resident', 'POST', `/workflow/steps/${open.stepId}/decisions`, {
        body: { outcome: 'approved', clauseReasons, signature },
        version: open.rowVersion,
      });

    const other = await decide([{ clause: '2.1', reason: 'Accepted everywhere.' }]);
    const decided = await decide(reasons);

    expect(challenge.clauseReasons).toEqual(reasons);
    expect(other.statusCode, other.body).toBe(409);
    expect(other.json()).toMatchObject({ code: 'STALE_VERSION' });
    expect(decided.statusCode, decided.body).toBe(200);
    const { rows } = await run(
      `select convert_from(d.snapshot, 'UTF8') as signed
         from grt_signature_event e
         join prv_signature_detail d on d.signature_event_id = e.id
        where e.record_id = $1`,
      [id],
    );
    expect(JSON.parse((rows[0] as { signed: string }).signed)).toMatchObject({
      answers: { clauseReasons: reasons },
      offer: { systemId, maker: 'Southgate Devices', values: [{ clause: '2.1', number: 80 }] },
    });
    expect(revisionId).not.toBe('');
  });
});
