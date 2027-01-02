/**
 * What a repeated request and a read that meets a correction may answer (M18-3a): the replay keeps
 * no copy of the answers, and the place check and the response rest on the same revisions.
 */
import { randomUUID } from 'node:crypto';
import type { Principal } from '@pm/policy';
import { formSubmissionDetailSchema, type FormSubmissionDetail } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { checklist, item } from '../src/modules/forms/seed/checklist-parts.js';
import { SubmissionRepository } from '../src/modules/forms/submissions/submission.repository.js';
import { formSubmissionFiles } from '../src/modules/forms/submissions/submission.attachments.js';
import {
  TENANT,
  PROJECT,
  answers,
  app,
  attach,
  consultant,
  database,
  filler,
  get,
  place,
  run,
  send,
  startFormWorld,
  stopFormWorld,
  submit,
  versionId,
} from './support/form-filling-world.js';
import { principalFor } from './support/attachments-fixtures.js';
import { limit, secondPlace, seedForm } from './support/form-sharing-world.js';

beforeAll(startFormWorld);
afterAll(stopFormWorld);

const LONG = 'test.long_notes';
const NAMES = ['first', 'second', 'third', 'fourth'] as const;
const NOTE = 'Seen and recorded. '.repeat(500);

beforeAll(async () => {
  await seedForm(
    checklist({
      key: LONG,
      kind: 'inspection',
      title: ['A long check', 'فحص طويل'],
      items: NAMES.map((name) => item(name, ['All is well', 'كل شيء سليم'])),
    }),
  );
});

const longAnswers = (at = place) => {
  const { inspected_on } = answers();
  return {
    area: { lbsNodeId: at },
    inspected_on,
    ...Object.fromEntries(NAMES.map((name) => [name, { value: 'no', note: NOTE }])),
  };
};

const startWith = async (key: string, values: object, idempotencyKey: string) =>
  send(
    filler,
    'POST',
    '/form-submissions',
    { versionId: await versionId(filler, key), values },
    undefined,
    idempotencyKey,
  );

const detail = (response: { json: () => unknown }): FormSubmissionDetail =>
  formSubmissionDetailSchema.parse(response.json());

const start = async (values: object): Promise<FormSubmissionDetail> => {
  const response = await startWith(LONG, values, randomUUID());
  expect(response.statusCode, response.body).toBe(201);
  return detail(response);
};

/** A correction that moves a submitted form to another place, submitted. */
async function moved(id: string, version: number, to: string): Promise<void> {
  const opened = await send(
    filler,
    'POST',
    `/form-submissions/${id}/correct`,
    { reason: 'Wrong block.' },
    version,
  );
  const saved = await send(
    filler,
    'PUT',
    `/form-submissions/${id}/values`,
    { values: longAnswers(to) },
    detail(opened).rowVersion,
  );
  expect(saved.statusCode, saved.body).toBe(200);
  await submit(id);
}

describe('a form with long notes', () => {
  it('is_started_submitted_and_corrected_though_its_answer_passes_the_replay_limit', async () => {
    const made = await start(longAnswers());
    const sent = await submit(made.id);
    expect(Buffer.byteLength(JSON.stringify(sent))).toBeGreaterThan(65_536);
    const key = randomUUID();
    const correct = () =>
      send(
        filler,
        'POST',
        `/form-submissions/${made.id}/correct`,
        { reason: 'A second look.' },
        sent.rowVersion,
        key,
      );
    const first = await correct();
    expect(first.statusCode, first.body).toBe(200);
    const again = await correct();
    expect(again.statusCode, again.body).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.headers.etag).toBe(first.headers.etag);
    expect(detail(again)).toEqual(detail(first));
    const { rows } = await run(
      `select max(octet_length(response_body::text)) as size from idempotency_key`,
    );
    expect(Number((rows[0] as { size: string }).size)).toBeLessThan(200);
  });
});

describe('a repeated create', () => {
  it('is_not_answered_once_the_person_no_longer_has_the_place_of_the_form', async () => {
    const key = randomUUID();
    const first = await startWith(LONG, longAnswers(), key);
    expect(first.statusCode, first.body).toBe(201);
    await limit(filler, 'all', [await secondPlace()]);
    const again = await startWith(LONG, longAnswers(), key);
    await limit(filler, 'all', 'all');
    expect(again.statusCode, again.body).toBe(404);
  });
});

describe('another company that reads while a correction is submitted', () => {
  it('is_answered_from_the_revisions_the_place_check_covered', async () => {
    const made = await submit((await start(longAnswers())).id);
    const elsewhere = await secondPlace();
    await limit(consultant, 'all', [place]);
    const repository = app.app.get(SubmissionRepository, { strict: false });
    const original = repository.revisionsOf.bind(repository);
    const spy = vi.spyOn(repository, 'revisionsOf').mockImplementationOnce(async (tx, ids) => {
      const read = await original(tx, ids);
      await moved(made.id, made.rowVersion, elsewhere);
      return read;
    });
    const response = await get(consultant, `/form-submissions/${made.id}`);
    spy.mockRestore();
    await limit(consultant, 'all', 'all');
    expect(response.statusCode, response.body).toBe(200);
    expect(detail(response).revisions.map((one) => one.revisionNo)).toEqual([1]);
  });

  it('lists_no_file_of_a_form_that_now_names_a_place_it_does_not_have', async () => {
    const made = await start(longAnswers());
    const photo = await attach(filler, made.id);
    const values = {
      ...longAnswers(await secondPlace()),
      first: { value: 'no', note: NOTE, photos: [photo] },
    };
    const saved = await send(
      filler,
      'PUT',
      `/form-submissions/${made.id}/values`,
      { values },
      made.rowVersion,
    );
    expect(saved.statusCode, saved.body).toBe(200);
    await submit(made.id);
    const files = formSubmissionFiles(database);
    const built = principalFor('resident_engineer', {
      tenantId: TENANT,
      projectId: PROJECT,
      userId: consultant.userId,
      orgId: consultant.organisationId,
    });
    // The list names only what may be opened; this asks it with the places the person has now.
    const listed = async (locationPrefixes: string[]) => {
      const principal: Principal = {
        ...built,
        partyType: 'consultant',
        partyTypeId: 'lead_consultant',
        assignments: built.assignments.map(({ roleId, scope }) => ({
          roleId,
          scope,
          disciplines: 'all' as const,
          locationPrefixes,
        })),
      };
      const scope = { tenantId: TENANT, projectId: PROJECT, partyOrgId: consultant.organisationId };
      return [...((await files.readableFiles?.({ ...scope, principal }, [photo])) ?? [])];
    };
    expect(await listed(['/B1'])).toEqual([]);
    expect(await listed(['/B1', '/B2X'])).toEqual([photo]);
  });
});
