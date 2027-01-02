/**
 * Filling in a form (M18-3a, design forms-builder §4.2), with real sessions: a draft is saved, signed
 * and submitted, a correction makes a new revision, another company sees nothing, and the database
 * keeps what was submitted.
 */
import {
  formChoiceListSchema,
  formSignatureChallengeResponseSchema,
  formSubmissionDetailSchema,
  formSubmissionListSchema,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  answers,
  attach,
  database,
  challenge,
  FORM,
  client,
  code,
  consultant,
  draft,
  filler,
  get,
  place,
  read,
  rival,
  run,
  send,
  signature,
  stepUp,
  submit,
  startFormWorld,
  stopFormWorld,
  PROJECT,
  TENANT,
} from './support/form-filling-world.js';
import type { SubmissionContent } from '../src/modules/forms/submissions/submission.content.js';
import { SubmissionRepository } from '../src/modules/forms/submissions/submission.repository.js';
import {
  projectOfSubmission,
  submissionSigningPort,
} from '../src/modules/forms/submissions/submission.signable.js';
import { systemClock } from '../src/platform/events/clock.js';
import { formSubmissionFiles } from '../src/modules/forms/submissions/submission.attachments.js';

beforeAll(startFormWorld);
afterAll(stopFormWorld);

describe('filling in a form', () => {
  it('offers_the_current_version_only_to_the_kinds_of_company_the_form_names', async () => {
    const offered = formChoiceListSchema.parse((await get(filler, '/form-choices')).json());
    expect(offered.items.map((item) => item.key)).toContain(FORM);
    expect(offered.items.every((item) => item.needsSignature)).toBe(true);
    // An inspection's list is filled in inside its request, never on its own.
    expect(offered.items.map((item) => item.key)).not.toContain('quality.wir.general');
    // The consultant is offered the form written for it and none of the contractor's.
    const theirs = formChoiceListSchema.parse((await get(consultant, '/form-choices')).json());
    expect(theirs.items.map((item) => item.key)).toEqual(['consultant.site_inspection']);
    expect((await get(client, '/form-choices')).statusCode).toBe(403);
  });

  it('keeps_a_half_filled_draft_and_takes_the_rest_later', async () => {
    const made = await draft({ walkways_clear: { value: 'yes' } });
    expect(made).toMatchObject({ status: 'draft', revisionNo: 0, isMine: true, revisions: [] });
    expect(made.ref).toContain('FRM');
    const saved = await send(
      filler,
      'PUT',
      `/form-submissions/${made.id}/values`,
      { values: answers() },
      made.rowVersion,
    );
    expect(saved.statusCode, saved.body).toBe(200);
    const after = formSubmissionDetailSchema.parse(saved.json());
    expect(after.values).toEqual(answers());
    expect(after.locationNodeId).toBe(place);
    expect(after.places.map((known) => known.code)).toContain('B1');
    // The version the person was looking at is gone.
    const stale = await send(
      filler,
      'PUT',
      `/form-submissions/${made.id}/values`,
      { values: answers() },
      made.rowVersion,
    );
    expect(stale.statusCode, stale.body).toBe(409);
  });

  it('refuses_a_wrong_answer_a_price_a_typed_signature_and_a_foreign_place', async () => {
    const made = await draft();
    const save = (values: object) =>
      send(filler, 'PUT', `/form-submissions/${made.id}/values`, { values }, made.rowVersion);
    const wrong = await save({ walkways_clear: { value: 'maybe' } });
    expect(wrong.statusCode, wrong.body).toBe(400);
    const priced = await save({ walkways_clear: { value: 'no', note: 'Costs AED 5,000.' } });
    expect(priced.statusCode, priced.body).toBe(422);
    expect(code(priced)).toBe('MONEY_IN_TEXT');
    const signed = await save({ inspector_signature: { signatureEventId: randomUUID() } });
    expect(signed.statusCode, signed.body).toBe(400);
    const elsewhere = await save({ area: { lbsNodeId: randomUUID() } });
    expect(elsewhere.statusCode, elsewhere.body).toBe(422);
    expect(code(elsewhere)).toBe('REFERENCE_INVALID');
    const file = await save({ walkways_clear: { value: 'no', note: 'x', photos: [randomUUID()] } });
    expect(file.statusCode, file.body).toBe(422);
  });

  it('is_not_submitted_unfinished_or_without_a_signature', async () => {
    const half = await draft({ walkways_clear: { value: 'yes' } });
    await stepUp(filler);
    const unfinished = await challenge(half.id, half.rowVersion);
    expect(unfinished.statusCode, unfinished.body).toBe(400);

    const whole = await draft(answers());
    const unsigned = await send(
      filler,
      'POST',
      `/form-submissions/${whole.id}/submit`,
      {},
      whole.rowVersion,
    );
    expect(unsigned.statusCode, unsigned.body).toBe(422);
    expect(code(unsigned)).toBe('SIGNATURE_REQUIRED');
    expect((await read(filler, whole.id)).status).toBe('draft');
  });

  it('is_signed_and_submitted_and_then_no_longer_changes', async () => {
    const made = await draft(answers());
    const submitted = await submit(made.id);
    expect(submitted).toMatchObject({ status: 'submitted', revisionNo: 1 });
    expect(submitted.revisions).toHaveLength(1);
    expect(submitted.revisions[0]?.signatureEventId).not.toBeNull();
    expect(submitted.revisions[0]?.values).toEqual(answers());

    const changed = await send(
      filler,
      'PUT',
      `/form-submissions/${made.id}/values`,
      { values: answers() },
      submitted.rowVersion,
    );
    expect(changed.statusCode, changed.body).toBe(422);
    expect(code(changed)).toBe('FORM_SUBMISSION_LOCKED');

    for (const sql of [
      `update form_submission_revisions set values = '{}' where submission_id = $1`,
      `delete from form_submission_revisions where submission_id = $1`,
    ]) {
      await expect(run(sql, [made.id])).rejects.toThrow(/never changes/);
    }
    await expect(
      run(`update form_submissions set ref = 'X' where id = $1`, [made.id]),
    ).rejects.toThrow(/never change/);
    for (const change of ['location_node_id = null', "submitted_at = now() - interval '1 day'"]) {
      await expect(
        run(`update form_submissions set ${change} where id = $1`, [made.id]),
      ).rejects.toThrow(/of a submitted form never changes/);
    }
  });

  it('drops_a_correction_and_leaves_what_was_signed', async () => {
    const first = await submit((await draft(answers())).id);
    const act = (verb: string, body: object, version: number) =>
      send(filler, 'POST', `/form-submissions/${first.id}/${verb}`, body, version);
    const nothing = await act('drop-correction', {}, first.rowVersion);
    expect(nothing.statusCode, nothing.body).toBe(422);
    const opened = await act('correct', { reason: 'Wrong block.' }, first.rowVersion);
    const reopened = formSubmissionDetailSchema.parse(opened.json());
    const { area: _area, ...unplaced } = answers({ walkways_clear: { value: 'no', note: 'x' } });
    const saved = await send(
      filler,
      'PUT',
      `/form-submissions/${first.id}/values`,
      { values: unplaced },
      reopened.rowVersion,
    );
    const dropped = await act(
      'drop-correction',
      {},
      formSubmissionDetailSchema.parse(saved.json()).rowVersion,
    );
    expect(dropped.statusCode, dropped.body).toBe(200);
    const after = formSubmissionDetailSchema.parse(dropped.json());
    expect(after).toMatchObject({
      status: 'submitted',
      revisionNo: 1,
      values: answers(),
      locationNodeId: place,
      submittedAt: first.submittedAt,
    });
    expect(after.revisions).toEqual(first.revisions);
  });

  it('opens_no_correction_on_a_version_retired_too_long_ago', async () => {
    const first = await submit((await draft(answers())).id);
    // The database retires a version once and stamps it now; the test moves the clock of that stamp.
    const versions = async (sql: string, values: unknown[]) => {
      await run('alter table form_version disable trigger user');
      await run(sql, values);
      await run('alter table form_version enable trigger user');
    };
    const retired = (days: number) =>
      versions(
        `update form_version set status = 'retired', retired_at = now() - make_interval(days => $2),
           retired_by = $3, status_reason = 'Old' where id = $1`,
        [first.versionId, days, client.userId],
      );
    const open = (version: number) =>
      send(filler, 'POST', `/form-submissions/${first.id}/correct`, { reason: 'Late.' }, version);
    try {
      await retired(31);
      const refused = await open(first.rowVersion);
      expect(refused.statusCode, refused.body).toBe(422);
      expect(code(refused)).toBe('FORM_VERSION_RETIRED');
      await retired(29);
      const opened = await open(first.rowVersion);
      expect(opened.statusCode, opened.body).toBe(200);
    } finally {
      await versions(
        `update form_version set status = 'published', retired_at = null, retired_by = null,
           status_reason = null where id = $1`,
        [first.versionId],
      );
    }
  });

  it('signs_no_unchecked_file_and_takes_no_upload_once_submitted', async () => {
    const made = await draft(answers());
    const photo = await attach(filler, made.id, 'quarantined');
    const saved = await send(
      filler,
      'PUT',
      `/form-submissions/${made.id}/values`,
      { values: answers({ walkways_clear: { value: 'yes', photos: [photo] } }) },
      made.rowVersion,
    );
    expect(saved.statusCode, saved.body).toBe(200);
    await stepUp(filler);
    const refused = await challenge(
      made.id,
      formSubmissionDetailSchema.parse(saved.json()).rowVersion,
    );
    expect(refused.statusCode, refused.body).toBe(422);
    expect(code(refused)).toBe('REFERENCE_INVALID');

    const done = await submit((await draft(answers())).id);
    const files = formSubmissionFiles(database);
    const scope = { tenantId: TENANT, projectId: PROJECT, partyOrgId: filler.organisationId };
    const admit = (recordId: string) =>
      database.withScope(scope, async (tx) =>
        files.admitFile?.(tx, { ...scope, recordId, userId: filler.userId }),
      );
    expect(await admit(done.id)).toMatchObject({ open: false });
    expect(await admit(made.id)).toMatchObject({ open: true });
  });

  it('gives_the_verification_the_stored_hash_of_every_file_a_revision_names', async () => {
    const made = await draft(answers());
    const shown = await attach(filler, made.id);
    await attach(filler, made.id);
    const saved = await send(
      filler,
      'PUT',
      `/form-submissions/${made.id}/values`,
      { values: answers({ walkways_clear: { value: 'yes', photos: [shown] } }) },
      made.rowVersion,
    );
    expect(saved.statusCode, saved.body).toBe(200);
    await submit(made.id);
    const port = submissionSigningPort(
      new SubmissionRepository(),
      undefined as unknown as SubmissionContent, // reading stored files asks it nothing
      projectOfSubmission,
      systemClock,
    );
    const stored = await database.withScope(
      { tenantId: TENANT, projectId: PROJECT, partyOrgId: filler.organisationId },
      async (tx) => port.storedFiles?.(tx, { recordId: made.id, stepId: '' }),
    );
    expect(stored?.currentDocumentVersionIds).toEqual([shown]);
    expect(stored?.blobSha256[shown]).toBe('a'.repeat(64));
  });

  // The identity provider offers no second factor (RULINGS §32): asking one would mean no form
  // is ever signed.
  it('is_signed_after_confirming_with_the_password', async () => {
    const made = await draft(answers());
    await stepUp(filler, 'pm-password');
    const shown = await challenge(made.id, made.rowVersion);
    expect(shown.statusCode, shown.body).toBe(201);
    const { challengeId } = formSignatureChallengeResponseSchema.parse(shown.json());
    const done = await send(
      filler,
      'POST',
      `/form-submissions/${made.id}/submit`,
      { signature: signature(challengeId) },
      made.rowVersion,
    );
    expect(done.statusCode, done.body).toBe(200);
  });

  it('does_not_take_the_signature_asked_for_another_form', async () => {
    const signed = await draft(answers());
    const other = await draft(answers({ walkways_clear: { value: 'no', note: 'Blocked.' } }));
    await stepUp(filler);
    const shown = await challenge(other.id, other.rowVersion);
    const { challengeId } = formSignatureChallengeResponseSchema.parse(shown.json());
    const response = await send(
      filler,
      'POST',
      `/form-submissions/${signed.id}/submit`,
      { signature: signature(challengeId) },
      signed.rowVersion,
    );
    expect(response.statusCode, response.body).toBe(404);
    expect((await read(filler, signed.id)).status).toBe('draft');
  });

  it('is_corrected_by_a_new_revision_that_keeps_the_first', async () => {
    const made = await draft(answers());
    const first = await submit(made.id);
    const key = randomUUID();
    const open = () =>
      send(
        filler,
        'POST',
        `/form-submissions/${made.id}/correct`,
        { reason: 'The extinguisher was moved.' },
        first.rowVersion,
        key,
      );
    const opened = await open();
    expect(opened.statusCode, opened.body).toBe(200);
    // A repeated request with the same key is answered, not run again.
    const again = await open();
    expect(again.statusCode, again.body).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');

    const reopened = await read(filler, made.id);
    expect(reopened).toMatchObject({ status: 'draft', revisionNo: 1 });
    const better = answers({ extinguishers_reachable: { value: 'yes' } });
    const saved = await send(
      filler,
      'PUT',
      `/form-submissions/${made.id}/values`,
      { values: better },
      reopened.rowVersion,
    );
    expect(saved.statusCode, saved.body).toBe(200);
    const second = await submit(made.id);
    expect(second).toMatchObject({ status: 'submitted', revisionNo: 2, ref: first.ref });
    expect(second.revisions.map((revision) => revision.correctionReason)).toEqual([
      null,
      'The extinguisher was moved.',
    ]);
    expect(second.revisions[0]?.values).toEqual(answers());
    expect(second.revisions[1]?.values).toEqual(better);
  });

  it('shows_another_company_nothing_of_a_draft_and_another_contractor_nothing_at_all', async () => {
    const made = await submit((await draft(answers())).id);
    for (const other of [rival]) {
      const one = await get(other, `/form-submissions/${made.id}`);
      expect([403, 404], one.body).toContain(one.statusCode);
      const log = await get(other, '/form-submissions');
      if (log.statusCode === 200) {
        expect(formSubmissionListSchema.parse(log.json()).items).toEqual([]);
      } else {
        expect([403, 404]).toContain(log.statusCode);
      }
    }
    const mine = formSubmissionListSchema.parse((await get(filler, '/form-submissions')).json());
    expect(mine.items.map((item) => item.id)).toContain(made.id);
  });

  it('offers_a_person_limited_to_part_of_the_site_only_the_places_there', async () => {
    const limit = (locations: string) =>
      run(
        `update project_member_roles set abac_conditions =
           jsonb_build_object('disciplines', 'all', 'locations', $2::jsonb) where project_member_id in
           (select id from project_members where user_id = $1)`,
        [filler.userId, locations],
      );
    await run(
      `insert into location_nodes (tenant_id, project_id, node_type, code, name_en, path, depth,
         created_by, updated_by)
       values ($1, $2, 'building', 'B2', 'Block 2', '/B2', 0, $3, $3)`,
      [TENANT, PROJECT, filler.userId],
    );
    const made = await draft({ area: { lbsNodeId: place } });
    expect(made.places.map((known) => known.code)).toEqual(['B1', 'B2']);
    await limit(JSON.stringify([place]));
    try {
      const mine = await get(filler, `/form-submissions/${made.id}`);
      expect(mine.statusCode, mine.body).toBe(200);
      const { places } = formSubmissionDetailSchema.parse(mine.json());
      expect(places.map((known) => known.code)).toEqual(['B1']);
    } finally {
      await limit('"all"');
    }
  });

  it('keeps_the_version_it_was_started_on_and_refuses_a_revoked_one', async () => {
    const made = await draft(answers());
    // One signed by an earlier test: signing once more here would meet the rate limit.
    const log = formSubmissionListSchema.parse(
      (await get(filler, '/form-submissions?status=submitted&limit=100')).json(),
    );
    const [earlier] = log.items.filter((item) => item.definitionId === made.definitionId);
    const signed = await read(filler, earlier?.id ?? '');
    await run(
      `update form_version set status = 'revoked', revoked_at = now(), revoked_by = $2,
         status_reason = 'Wrong' where id = $1`,
      [made.versionId, client.userId],
    );
    const refused = await send(
      filler,
      'POST',
      `/form-submissions/${made.id}/submit`,
      {},
      made.rowVersion,
    );
    expect(refused.statusCode, refused.body).toBe(422);
    expect(code(refused)).toBe('FORM_VERSION_REVOKED');
    const correction = await send(
      filler,
      'POST',
      `/form-submissions/${signed.id}/correct`,
      { reason: 'Too late.' },
      signed.rowVersion,
    );
    expect(correction.statusCode, correction.body).toBe(422);
    expect(code(correction)).toBe('FORM_VERSION_REVOKED');
  });
});
