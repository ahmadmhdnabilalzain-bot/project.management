/**
 * What another company never sees of a filled-in form (M18-3a): the draft of a correction, the
 * version that moves with it, and a file that no submitted revision names.
 */
import {
  attachmentListSchema,
  formSubmissionDetailSchema,
  formSubmissionListSchema,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PROJECT,
  TENANT,
  answers,
  attach,
  consultant,
  database,
  draft,
  filler,
  get,
  read,
  rival,
  send,
  startFormWorld,
  stopFormWorld,
  submit,
} from './support/form-filling-world.js';
import type { Person } from './support/seats.js';

beforeAll(startFormWorld);
afterAll(stopFormWorld);

describe('the draft stays with its company', () => {
  const workingRows = (person: Person, id: string) =>
    database.withScope(
      { tenantId: TENANT, projectId: PROJECT, partyOrgId: person.organisationId },
      async (tx) => {
        const { rows } = await tx.execute(
          sql`select id from form_submissions where id = ${id}::uuid`,
        );
        return rows.length;
      },
    );

  it('row_security_gives_another_company_no_working_row_and_no_moving_version', async () => {
    const first = await submit((await draft(answers())).id);
    const before = await read(consultant, first.id);
    const opened = await send(
      filler,
      'POST',
      `/form-submissions/${first.id}/correct`,
      { reason: 'A mistake.' },
      first.rowVersion,
    );
    const saved = await send(
      filler,
      'PUT',
      `/form-submissions/${first.id}/values`,
      { values: answers({ walkways_clear: { value: 'no', note: 'Blocked.' } }) },
      formSubmissionDetailSchema.parse(opened.json()).rowVersion,
    );
    expect(saved.statusCode, saved.body).toBe(200);

    expect(await workingRows(filler, first.id)).toBe(1);
    expect(await workingRows(consultant, first.id)).toBe(0);
    expect(await read(consultant, first.id)).toEqual(before);
    expect(before.rowVersion).toBe(before.revisionNo);
  });
});

/** The files of a form that row security gives a company, without any route in between. */
const fileRows = (person: Person, formId: string) =>
  database.withScope(
    { tenantId: TENANT, projectId: PROJECT, partyOrgId: person.organisationId },
    async (tx) => {
      const { rows } = await tx.execute(
        sql`select id from grt_attachments where record_id = ${formId}::uuid order by id`,
      );
      return rows.map((row) => row['id'] as string);
    },
  );

describe('a file of an open correction', () => {
  const withPhotos = (...photos: string[]) => answers({ walkways_clear: { value: 'yes', photos } });

  it('is_in_no_row_another_company_reads_until_the_correction_is_submitted', async () => {
    const made = await draft(answers());
    const original = await attach(filler, made.id);
    await send(
      filler,
      'PUT',
      `/form-submissions/${made.id}/values`,
      { values: withPhotos(original) },
      made.rowVersion,
    );
    const first = await submit(made.id);
    const opened = await send(
      filler,
      'POST',
      `/form-submissions/${made.id}/correct`,
      { reason: 'One more photo.' },
      first.rowVersion,
    );
    const added = await attach(filler, made.id);
    const saved = await send(
      filler,
      'PUT',
      `/form-submissions/${made.id}/values`,
      { values: withPhotos(original, added) },
      formSubmissionDetailSchema.parse(opened.json()).rowVersion,
    );
    expect(saved.statusCode, saved.body).toBe(200);

    expect(await fileRows(consultant, made.id)).toEqual([original]);
    expect(await fileRows(filler, made.id)).toEqual([original, added].sort());

    await submit(made.id);

    expect(await fileRows(consultant, made.id)).toEqual([original, added].sort());
    expect(await fileRows(rival, made.id)).toEqual([]);

    // Another company reads the newest revision, and the form once.
    expect((await read(consultant, made.id)).revisionNo).toBe(2);
    const list = await get(consultant, '/form-submissions?limit=100');
    expect(list.statusCode, list.body).toBe(200);
    const listed = formSubmissionListSchema
      .parse(list.json())
      .items.filter((one) => one.id === made.id);
    expect(listed.map((one) => one.revisionNo)).toEqual([2]);
  });
});

describe('a file taken out of an answer', () => {
  const withPhotos = (...photos: string[]) => answers({ walkways_clear: { value: 'yes', photos } });
  const save = async (id: string, values: object, version: number) => {
    const response = await send(
      filler,
      'PUT',
      `/form-submissions/${id}/values`,
      { values },
      version,
    );
    expect(response.statusCode, response.body).toBe(200);
    return formSubmissionDetailSchema.parse(response.json());
  };
  /** The list, and the file asked for by its id. */
  const opens = async (person: Person, formId: string, fileId: string) => {
    const list = await get(
      person,
      `/attachments?recordType=form_submission&recordId=${formId}&limit=50`,
    );
    expect(list.statusCode, list.body).toBe(200);
    const listed = attachmentListSchema.parse(list.json()).items.some((one) => one.id === fileId);
    const one = await get(person, `/attachments/${fileId}`);
    const byId = one.statusCode;
    expect(byId).toBe(listed ? 200 : 404);
    return listed;
  };

  it('stays_readable_to_others_only_if_a_submitted_revision_names_it', async () => {
    const made = await draft(answers());
    const [submittedOnce, beforeSubmit, duringCorrection] = [
      await attach(filler, made.id),
      await attach(filler, made.id),
      await attach(filler, made.id),
    ];
    const withBoth = await save(made.id, withPhotos(submittedOnce, beforeSubmit), made.rowVersion);
    await save(made.id, withPhotos(submittedOnce), withBoth.rowVersion);
    const first = await submit(made.id);

    const opened = await send(
      filler,
      'POST',
      `/form-submissions/${made.id}/correct`,
      { reason: 'Photos.' },
      first.rowVersion,
    );
    const added = await save(
      made.id,
      withPhotos(duringCorrection),
      formSubmissionDetailSchema.parse(opened.json()).rowVersion,
    );
    expect(await opens(consultant, made.id, duringCorrection)).toBe(false);
    await save(made.id, withPhotos(), added.rowVersion);
    await submit(made.id);

    expect(await opens(consultant, made.id, submittedOnce)).toBe(true);
    expect(await opens(consultant, made.id, beforeSubmit)).toBe(false);
    expect(await opens(consultant, made.id, duringCorrection)).toBe(false);
    expect(await opens(filler, made.id, beforeSubmit)).toBe(true);
    for (const fileId of [submittedOnce, beforeSubmit]) {
      expect((await get(rival, `/attachments/${fileId}`)).statusCode).toBe(404);
    }
  });
});
