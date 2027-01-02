/**
 * Checking a signature after it was made: verify, find the signatures behind a file, and take the
 * evidence away (design `digital-signatures-basic.md` 5.4 and 11.1). Every call goes through a real
 * session, as each company that is on the record or must not know it exists.
 */
import { createHash, randomUUID } from 'node:crypto';
import type {
  SignatureEvidenceBundle,
  SignatureFileCheck,
  SignatureVerification,
} from '@pm/contracts';
import { type StoredKey, verifyBundle } from '@pm/signature-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_SUBMITTAL_CHAIN } from '../src/modules/document-control/submittals/domain/review-chain.js';
import { TemplateRepository } from '../src/modules/platform/workflow/index.js';
import { IDS } from './grants/grants-fixture.js';
import {
  call,
  COPY_SHA,
  fixture,
  openStep,
  type Person,
  run,
  sentToTheCheck,
  sendNextRevision,
  signAndDecide,
  signedReturn,
  startSignedReviewWorld,
  stopSignedReviewWorld,
  users,
} from './support/signed-review-world.js';

/** What the upload helper records for every original. */
const UPLOAD_SHA = 'a'.repeat(64);
const STAMPED_SHA = 'be'.repeat(32);

let recordId: string;
let signatureId: string;

const signatureOf = async (record: string): Promise<string> => {
  const { rows } = await run(
    `select id from grt_signature_event where record_id = $1 order by signed_at desc limit 1`,
    [record],
  );
  return (rows[0] as { id: string }).id;
};

beforeAll(async () => {
  await startSignedReviewWorld();
  recordId = await signedReturn();
  signatureId = await signatureOf(recordId);
  // The hash the worker records once it has drawn the review stamp.
  await run(`alter table grt_document_render_jobs disable trigger user`, []);
  await run(
    `update grt_document_render_jobs set status = 'succeeded', result_sha256 = $1
      where template = 'review-stamp'`,
    [STAMPED_SHA],
  );
  await run(`alter table grt_document_render_jobs enable trigger user`, []);
});

afterAll(stopSignedReviewWorld);

const verify = (who: Person, id = signatureId) => call(who, 'POST', `/signatures/${id}/verify`);
const checkFile = (who: Person, sha256: string) =>
  call(who, 'POST', '/signatures/verify-file', { body: { sha256 } });
const evidence = (who: Person, id = signatureId) =>
  call(who, 'GET', `/signatures/${id}/evidence-bundle`);

const audited = async (action: string, who: Person): Promise<number> => {
  const { rows } = await run(
    `select count(*)::int as n from audit_event where action = $1 and actor_id = $2`,
    [action, users.get(who)],
  );
  return (rows[0] as { n: number }).n;
};

/**
 * Takes one part out of a sealed statement and recomputes the digests over it, which only an owner
 * of the database can do: the record then hashes right and reads wrong.
 */
async function cutFromStatement(
  id: string,
  part: '{context}' | '{subject,attachments}',
): Promise<void> {
  await run(`alter table grt_signature_event disable trigger all`, []);
  await run(
    `with cut as (
       select id, convert_to((convert_from(statement_json, 'UTF8')::jsonb #- $2::text[])::text,
                             'UTF8') as statement
         from grt_signature_event where id = $1
     ), resealed as (
       select e.id, cut.statement,
              convert_to(jsonb_set(convert_from(e.envelope_json, 'UTF8')::jsonb,
                '{statementSha256}', to_jsonb(encode(sha256(cut.statement), 'hex')))::text,
                'UTF8') as envelope
         from grt_signature_event e join cut on cut.id = e.id
     )
     update grt_signature_event e
        set statement_json = resealed.statement,
            statement_sha256 = encode(sha256(resealed.statement), 'hex'),
            envelope_json = resealed.envelope,
            evidence_sha256 = encode(sha256(resealed.envelope), 'hex')
       from resealed where e.id = resealed.id`,
    [id, part],
  );
  await run(`alter table grt_signature_event enable trigger all`, []);
}

describe('verify one signature', () => {
  it.each(['checker', 'controller'] as const)(
    'answers %s with a valid verdict, and records that it was checked',
    async (who) => {
      const before = await audited('signature.verification_run', who);

      const response = await verify(who);

      expect(response.statusCode, response.body).toBe(200);
      const result = response.json<SignatureVerification>();
      expect(result).toMatchObject({ signatureId, verdict: 'valid' });
      expect(result.findings.filter((finding) => finding.severity === 'integrity')).toEqual([]);
      expect(await audited('signature.verification_run', who)).toBe(before + 1);
    },
  );

  it.each(['resident', 'engineer'] as const)(
    'refuses %s, who holds no signature:verify',
    async (who) => {
      const response = await verify(who);

      expect(response.statusCode, response.body).toBe(403);
      expect(response.json()).toMatchObject({ code: 'FORBIDDEN' });
    },
  );

  it('does not tell a company outside the record that the signature exists', async () => {
    const theirs = await verify('rival');
    const unknown = await verify('rival', randomUUID());

    expect(theirs.statusCode, theirs.body).toBe(404);
    expect(unknown.statusCode, unknown.body).toBe(404);
    expect(theirs.json<{ code: string }>().code).toBe(unknown.json<{ code: string }>().code);
  });

  it('reports every failing finding of a record changed behind the application', async () => {
    const other = await signedReturn();
    const id = await signatureOf(other);
    await run(`alter table audit_event disable trigger all`, []);
    await run(
      `update audit_event set after_hash = repeat('0', 64)
        where action = 'signature.created' and record_id = $1`,
      [other],
    );
    await run(`alter table audit_event enable trigger all`, []);
    const before = await audited('signature.verification_failed', 'checker');

    const result = (await verify('checker', id)).json<SignatureVerification>();

    expect(result.verdict).toBe('invalid');
    expect(result.findings.map((finding) => finding.code)).toContain('ANCHOR_MISMATCH');
    expect(await audited('signature.verification_failed', 'checker')).toBe(before + 1);
  });
});

describe('a signature whose sealed statement can no longer be read', () => {
  let damaged: string;

  beforeAll(async () => {
    damaged = await signatureOf(await signedReturn());
    await cutFromStatement(damaged, '{context}');
  });

  it('answers “invalid” to whoever may check it, and records the failure', async () => {
    const before = await audited('signature.verification_failed', 'checker');

    const response = await verify('checker', damaged);

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ verdict: 'invalid' });
    expect(await audited('signature.verification_failed', 'checker')).toBe(before + 1);
  });

  it('is still not there for a company outside the record', async () => {
    expect((await verify('rival', damaged)).statusCode).toBe(404);
  });

  it('is still found from its file, so that it can be checked', async () => {
    const response = await checkFile('checker', COPY_SHA);

    expect(response.statusCode, response.body).toBe(200);
    const ids = response.json<SignatureFileCheck>().matches.map((match) => match.signatureId);
    expect(ids).toContain(damaged);
    expect(ids).toContain(signatureId);
  });

  it('gives its signer’s company no bundle, and says that the record is damaged', async () => {
    const response = await evidence('controller', damaged);

    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'SIGNATURE_EVIDENCE_DAMAGED' });
  });
});

describe('a signature whose list of signed files can no longer be read', () => {
  let damaged: string;

  beforeAll(async () => {
    damaged = await signatureOf(await signedReturn());
    await cutFromStatement(damaged, '{subject,attachments}');
  });

  it('answers “invalid” when it is verified', async () => {
    const response = await verify('checker', damaged);

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ verdict: 'invalid' });
  });

  it('does not stop the search for a file it may have signed', async () => {
    const response = await checkFile('checker', UPLOAD_SHA);

    expect(response.statusCode, response.body).toBe(200);
    const ids = response.json<SignatureFileCheck>().matches.map((match) => match.signatureId);
    expect(ids).toContain(signatureId);
    expect(ids).not.toContain(damaged);
  });
});

describe('find the signatures behind a file', () => {
  const matches = async (who: Person, sha256: string) => {
    const response = await checkFile(who, sha256);
    expect(response.statusCode, response.body).toBe(200);
    return response.json<SignatureFileCheck>().matches;
  };

  it.each([
    ['the copy that was signed', COPY_SHA, 'signed'],
    ['the upload it was made from', UPLOAD_SHA, 'source'],
    ['the stamped drawing', STAMPED_SHA, 'generated'],
  ])('finds %s', async (_what, sha256, relation) => {
    const found = await matches('checker', sha256);

    expect(found).toContainEqual({
      signatureId,
      relation,
      recordType: 'submittal',
      recordId,
      ref: expect.any(String) as string,
      signedAt: expect.any(String) as string,
    });
  });

  it('finds nothing for bytes that no signature covers', async () => {
    const sha256 = createHash('sha256').update('another file').digest('hex');

    expect(await matches('checker', sha256)).toEqual([]);
  });

  it('does not tie a signature to an upload that was taken off the draft before it', async () => {
    const removed = createHash('sha256').update('taken off the draft').digest('hex');
    const other = await signedReturn({ removedBeforeSending: removed });

    expect(await matches('checker', removed)).toEqual([]);
    // The files that stayed on that draft are still found as what its signature was made from.
    expect((await matches('checker', UPLOAD_SHA)).map((match) => match.recordId)).toContain(other);
  });

  it('finds nothing for a company that cannot read the record', async () => {
    expect(await matches('rival', COPY_SHA)).toEqual([]);
    expect(await matches('rival', STAMPED_SHA)).toEqual([]);
  });

  it('refuses a person who holds no signature:verify', async () => {
    const response = await checkFile('resident', COPY_SHA);

    expect(response.statusCode, response.body).toBe(403);
  });

  it('refuses anything that is not a SHA-256', async () => {
    const response = await checkFile('checker', 'not a hash');

    expect(response.statusCode, response.body).toBe(400);
    expect(response.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

/** What someone with the bundle and the tenant's public keys can check, with no platform. */
async function offline(bundle: SignatureEvidenceBundle) {
  const { rows } = await run(`select kid, public_key from signature_key`, []);
  const keys: StoredKey[] = (rows as { kid: string; public_key: string }[]).map((key) => ({
    kid: key.kid,
    publicKey: { kty: 'OKP', crv: 'Ed25519', x: key.public_key },
    status: 'active',
    retiredAt: null,
    compromisedAt: null,
  }));
  return verifyBundle(
    bundle,
    { keys, requirement: { levelMin: 'basic', acrMin: 'pm-password' } },
    new Date().toISOString(),
  );
}

describe('take the evidence of a signature away', () => {
  it('gives a bundle that verifies offline against the tenant’s key', async () => {
    const response = await evidence('controller');

    expect(response.statusCode, response.body).toBe(200);
    const bundle = response.json<SignatureEvidenceBundle>();
    const result = await offline(bundle);
    // Offline, the live state cannot be read: nothing fails, and nothing is called valid.
    expect(result.verdict, JSON.stringify(result.findings)).toBe('indeterminate');
    expect(result.findings.filter((finding) => finding.severity === 'integrity')).toEqual([]);
    expect(bundle.anchor.verdict).toBe('match');
    expect(await audited('signature.evidence_exported', 'controller')).toBe(1);
  });

  // The bundle holds the signer's login identifiers, so it stays with the signer's company.
  it('keeps the evidence from another company that may check the same signature', async () => {
    const theirs = await evidence('checker');

    expect(theirs.statusCode, theirs.body).toBe(403);
    expect(theirs.json()).toMatchObject({ code: 'FORBIDDEN' });
    expect((await verify('checker')).json()).toMatchObject({ verdict: 'valid' });
    expect(await audited('signature.evidence_exported', 'checker')).toBe(0);
  });

  it('refuses a person who holds no signature:verify', async () => {
    const response = await evidence('resident');

    expect(response.statusCode, response.body).toBe(403);
  });

  it('does not tell a company outside the record that the signature exists', async () => {
    const response = await evidence('rival');

    expect(response.statusCode, response.body).toBe(404);
  });
});

describe('a person who reads the record but may verify only another discipline', () => {
  // Resident engineer everywhere (reads, verifies nothing), document controller for MEP only.
  beforeAll(async () => {
    await run(
      `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
       select tenant_id, id, 'consultant_document_controller',
              '{"disciplines": ["MEP"], "locations": "all"}'
         from project_members where user_id = $1`,
      [users.get('resident')],
    );
  });

  afterAll(async () => {
    await run(
      `delete from project_member_roles
        where role_key = 'consultant_document_controller'
          and project_member_id = (select id from project_members where user_id = $1)`,
      [users.get('resident')],
    );
  });

  it('is refused on an architectural record, by id and by file', async () => {
    // A new session is not needed: roles are read on every request.
    expect((await verify('resident')).statusCode).toBe(403);
    expect((await evidence('resident')).statusCode).toBe(403);
    const byFile = await checkFile('resident', COPY_SHA);
    expect(byFile.statusCode, byFile.body).toBe(200);
    expect(byFile.json<SignatureFileCheck>().matches).toEqual([]);
  });
});

describe('a signature of a step whose result stays with its company', () => {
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

  let internal: string;
  let answered: string;

  beforeAll(async () => {
    await publish(chain, randomUUID());
    const { id } = await sentToTheCheck();
    await signAndDecide('checker', id, await openStep('checker', id), 'approve_record', 'approved');
    internal = await signatureOf(id);
    await signAndDecide(
      'resident',
      id,
      await openStep('resident', id),
      'return_record',
      'revise_and_resubmit',
    );
    answered = await signatureOf(id);
  });

  afterAll(async () => {
    await publish(DEFAULT_SUBMITTAL_CHAIN, null);
  });

  it('is not there for another company: not to verify and not as evidence', async () => {
    expect((await verify('checker', internal)).statusCode).toBe(200);
    expect((await verify('controller', internal)).statusCode).toBe(404);
    expect((await evidence('controller', internal)).statusCode).toBe(404);
  });

  it('is not listed to another company that asks about the same file', async () => {
    const ids = async (who: Person) =>
      (await checkFile(who, COPY_SHA)).json<SignatureFileCheck>().matches.map((m) => m.signatureId);

    expect(await ids('checker')).toContain(internal);
    expect(await ids('controller')).toContain(answered);
    expect(await ids('controller')).not.toContain(internal);
  });

  it('is not given away inside the evidence of a later signature', async () => {
    // The signer's own company: the chain before its signature holds the other one's step.
    const signers = await evidence('controller', answered);

    expect(signers.statusCode, signers.body).toBe(422);
    expect(signers.json()).toMatchObject({ code: 'SIGNATURE_SUBJECT_NOT_VISIBLE' });
    expect((await evidence('checker', internal)).statusCode).toBe(200);
    expect((await evidence('checker', answered)).statusCode).toBe(403);
    // Verification needs no envelope to leave the server, so it still answers.
    expect((await verify('controller', answered)).statusCode).toBe(200);
  });

  it('keeps another company’s sign-in out of a bundle, and the chain still verifies', async () => {
    const { id } = await sentToTheCheck();
    await signAndDecide('checker', id, await openStep('checker', id), 'approve_record', 'approved');
    const first = await signatureOf(id);
    const consultants = await openStep('resident', id);
    await signAndDecide('resident', id, consultants, 'return_record', 'revise_and_resubmit');
    await sendNextRevision(id);
    await signAndDecide('checker', id, await openStep('checker', id), 'approve_record', 'approved');

    const response = await evidence('checker', await signatureOf(id));

    expect(response.statusCode, response.body).toBe(200);
    const bundle = response.json<SignatureEvidenceBundle>();
    const [theirs, own] = bundle.chain;
    expect(theirs).toEqual({
      withheld: {
        position: 2,
        evidenceSha256: expect.stringMatching(/^[0-9a-f]{64}$/) as string,
        signedBy: expect.any(String) as string,
        signedAt: expect.any(String) as string,
        note: 'The rest of this evidence is held by the company that signed.',
      },
    });
    const earlier = await run(
      `select convert_from(envelope_json, 'UTF8')::jsonb as envelope
         from grt_signature_event where id = $1`,
      [first],
    );
    expect(own).toEqual({ envelope: (earlier.rows[0] as { envelope: unknown }).envelope });
    const result = await offline(bundle);
    expect(result.verdict, JSON.stringify(result.findings)).toBe('indeterminate');
    expect(result.findings.filter((finding) => finding.severity === 'integrity')).toEqual([]);
    expect(result.findings.map((finding) => finding.code)).toContain('CHAIN_LINK_WITHHELD');
  });
});

describe('the limit on checks', () => {
  it('stops a person after thirty checks in a minute, and says how long to wait', async () => {
    const made =
      (await audited('signature.verification_run', 'controller')) +
      (await audited('signature.verification_refused', 'controller'));
    for (let n = made; n < 30; n += 1) {
      expect((await checkFile('controller', COPY_SHA)).statusCode).toBe(200);
    }

    const response = await checkFile('controller', COPY_SHA);

    expect(response.statusCode, response.body).toBe(429);
    expect(response.json()).toMatchObject({ code: 'RATE_LIMITED' });
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
    expect((await checkFile('checker', COPY_SHA)).statusCode).toBe(200);
  });

  it('lets only one of two checks sent at once take the last place', async () => {
    const made =
      (await audited('signature.verification_run', 'checker')) +
      (await audited('signature.verification_refused', 'checker'));
    expect(made).toBeLessThan(29);
    for (let n = made; n < 29; n += 1) {
      expect((await checkFile('checker', COPY_SHA)).statusCode).toBe(200);
    }

    const both = await Promise.all([
      checkFile('checker', COPY_SHA),
      checkFile('checker', COPY_SHA),
    ]);

    expect(both.map((response) => response.statusCode).sort()).toEqual([200, 429]);
  });

  it('counts the checks it refuses, so that asking for what is not there is limited too', async () => {
    const unknown = randomUUID();
    for (let n = 0; n < 30; n += 1) {
      expect((await verify('manager', unknown)).statusCode).toBe(404);
    }

    const response = await verify('manager', unknown);

    expect(response.statusCode, response.body).toBe(429);
    expect(await audited('signature.verification_refused', 'manager')).toBe(30);
  });
});
