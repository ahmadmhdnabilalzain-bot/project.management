/**
 * The consultant records its own site inspection (L61-SITE, L-061), with real sessions: who fills
 * it in, and who reads it and its photos once submitted.
 */
import {
  attachmentListSchema,
  formChoiceListSchema,
  formSubmissionListSchema,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PROJECT,
  TENANT,
  answers,
  attach,
  client,
  consultant,
  draft,
  filler,
  get,
  place,
  read,
  rival,
  run,
  send,
  submit,
  startFormWorld,
  stopFormWorld,
  versionId,
} from './support/form-filling-world.js';
import { type Person, seatsOn } from './support/seats.js';

const FORM = 'consultant.site_inspection';

beforeAll(startFormWorld);
afterAll(stopFormWorld);

const inspection = (photos: readonly string[] = []) => ({
  area: { lbsNodeId: place },
  inspected_on: '2026-01-05',
  element: 'slab',
  findings: [
    {
      rowId: randomUUID(),
      finding: 'Cover to the bottom bars is short along grid C.',
      severity: 'action_required',
      action_required: 'Fix cover blocks before the pour.',
      ...(photos.length === 0 ? {} : { photos }),
    },
  ],
  result: 'unsatisfactory',
});

const offered = async (person: Person): Promise<string[]> => {
  const response = await get(person, '/form-choices');
  expect(response.statusCode, response.body).toBe(200);
  return formChoiceListSchema.parse(response.json()).items.map((item) => item.key);
};
const listed = async (person: Person): Promise<string[]> =>
  formSubmissionListSchema
    .parse((await get(person, '/form-submissions?limit=100')).json())
    .items.map((item) => item.id);
const statusFor = async (person: Person, id: string): Promise<number> =>
  (await get(person, `/form-submissions/${id}`)).statusCode;

/** A draft of the consultant's with one photographed finding. */
async function photographed() {
  const made = await draft({}, consultant, FORM);
  const photo = await attach(consultant, made.id);
  const saved = await send(
    consultant,
    'PUT',
    `/form-submissions/${made.id}/values`,
    { values: inspection([photo]) },
    made.rowVersion,
  );
  expect(saved.statusCode, saved.body).toBe(200);
  return { id: made.id, photo };
}

describe('the inspection a consultant records', () => {
  it('is_offered_to_the_consultant_alone', async () => {
    expect(await offered(consultant)).toContain(FORM);
    for (const other of [filler, rival]) expect(await offered(other)).not.toContain(FORM);
    // The client fills in no forms at all.
    expect((await get(client, '/form-choices')).statusCode).toBe(403);
    const attempt = await send(filler, 'POST', '/form-submissions', {
      versionId: await versionId(consultant, FORM),
      values: {},
    });
    expect([403, 404, 422], attempt.body).toContain(attempt.statusCode);
  });

  it('is_the_consultants_alone_while_a_draft', async () => {
    const { id } = await photographed();
    for (const other of [filler, rival, client]) expect(await statusFor(other, id)).toBe(404);
  });

  it('is_read_once_submitted_by_the_main_contractor_and_the_client_with_its_photos', async () => {
    const { id, photo } = await photographed();
    await submit(id, consultant);
    for (const reader of [filler, client]) {
      expect((await read(reader, id)).status).toBe('submitted');
      expect(await listed(reader)).toContain(id);
      const files = await get(
        reader,
        `/attachments?recordType=form_submission&recordId=${id}&limit=50`,
      );
      expect(files.statusCode, files.body).toBe(200);
      expect(attachmentListSchema.parse(files.json()).items.map((item) => item.id)).toEqual([
        photo,
      ]);
    }
    // Another contractor of the project is not the one inspected.
    expect(await statusFor(rival, id)).toBe(404);
    expect(await listed(rival)).not.toContain(id);
  });

  it('is_not_the_contractors_to_change', async () => {
    const { id } = await photographed();
    const { rowVersion } = await submit(id, consultant);
    const attempt = await send(
      filler,
      'POST',
      `/form-submissions/${id}/correct`,
      { reason: 'No.' },
      rowVersion,
    );
    expect([403, 404], attempt.body).toContain(attempt.statusCode);
  });

  it('does_not_send_another_contractors_own_form_to_the_main_contractor', async () => {
    const own = await draft(answers(), rival);
    await submit(own.id, rival);
    expect(await statusFor(filler, own.id)).toBe(404);
  });

  // The form names no contractor, so with two nothing says whose work was inspected.
  it('goes_to_no_contractor_when_the_project_has_two_main_contractors', async () => {
    const second = await seatsOn(run, TENANT).seat(PROJECT);
    await run(`update participants set party_type = 'main_contractor' where id = $1`, [
      second.participantId,
    ]);
    const { id } = await photographed();
    await submit(id, consultant);
    expect(await statusFor(filler, id)).toBe(404);
    expect(await statusFor(second, id)).toBe(404);
    expect(await statusFor(client, id)).toBe(200);

    // The second one leaves; the first revision may describe its work, so the survivor is not sent it.
    await run(`update participants set status = 'suspended' where id = $1`, [second.participantId]);
    const current = await read(consultant, id);
    const opened = await send(
      consultant,
      'POST',
      `/form-submissions/${id}/correct`,
      { reason: 'A typo.' },
      current.rowVersion,
    );
    expect(opened.statusCode, opened.body).toBeLessThan(300);
    await submit(id, consultant);
    expect(await statusFor(filler, id)).toBe(404);
    expect(await statusFor(client, id)).toBe(200);
  });
});
