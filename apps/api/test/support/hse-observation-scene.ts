import { randomUUID } from 'node:crypto';
import { beforeAll, expect } from 'vitest';
import {
  browserFor,
  CREATED,
  fixture,
  officer,
  people,
  post,
  type Seat,
  url,
  useTrainingScene,
} from './hse-training-scene.js';
import { createNode, ctxA, PROJECT_A1 } from './project-structure-fixture.js';

/** The parties of the observation tests, on top of the training ones, and what they call. */
export const PATH = '/observations';
export let place: string;
export let secondOfficer: Seat;
export let enabling: Seat;
export let otherEnabling: Seat;
/** A contractor with a login that does not oversee: an enabling contractor (L-061). */
export let makeEnabler: () => Promise<Seat>;

export function useObservationScene(): void {
  useTrainingScene();
  beforeAll(async () => {
    place = (await createNode(fixture.locations, ctxA, PROJECT_A1, null, 'plot', 'OBS')).id;
    secondOfficer = await browserFor(await people().colleague(PROJECT_A1, officer, 'hse_officer'));
    makeEnabler = async () => {
      const person = await people().seat(PROJECT_A1, { role: 'hse_officer' });
      await fixture.adminExec(
        `update organisations set party_types = '{enabling_contractor}' where id = $1`,
        [person.organisationId],
      );
      await fixture.adminExec(
        `update participants set party_type = 'enabling_contractor' where id = $1`,
        [person.participantId],
      );
      // Its role is limited by location and discipline: this seat is limited by neither.
      await fixture.adminExec(
        `update project_member_roles set abac_conditions = '{"locations": "all", "disciplines": "all"}'
       where role_key = 'hse_officer'`,
      );
      return browserFor(person);
    };
    enabling = await makeEnabler();
    otherEnabling = await makeEnabler();
    await fixture.adminExec(
      `update project_member_roles set abac_conditions = '{"locations": "all", "disciplines": "all"}'
     where role_key = 'hse_officer'`,
    );
  });
}

export interface Row {
  readonly id: string;
  readonly ref: string;
  readonly status: string;
  readonly rowVersion: number;
  readonly dueAt: string | null;
  readonly reportedForWorkerId?: string | null;
}

export const body = (more: object = {}) => ({
  obsType: 'unsafe_condition',
  category: 'work_at_height',
  riskRating: 'low',
  locationNodeId: place,
  description: 'No guard rail on the east edge.',
  descriptionLanguage: 'en',
  ...more,
});

export const raise = async (who: Seat, more: object = {}): Promise<Row> => {
  const response = await post(who, PATH, body(more));
  expect(response.statusCode, response.body).toBe(CREATED);
  return response.json<Row>();
};

export const assign = (who: Seat, id: string, to: Seat, more: object = {}) =>
  post(who, `${PATH}/${id}/assign`, {
    assigneeOrgId: to.organisationId,
    actionText: 'Fix the guard rail.',
    ...more,
  });

export const patch = (who: Seat, id: string, version: number, change: object) =>
  who.browser.request(
    'PATCH',
    url(`${PATH}/${id}`),
    { 'x-pm-csrf': '1', origin: 'https://app.example.test', 'if-match': `"${String(version)}"` },
    undefined,
    change,
  );

/** A photo as the scanner leaves it; the upload itself is the attachment module's own test. */
export const photo = (recordId: string, by: Seat, status = 'clean', type = 'image/jpeg') =>
  fixture.adminExec(
    `insert into attachments (id, tenant_id, project_id, record_type, record_id, original_filename,
       declared_content_type, size_bytes, storage_key, uploaded_by, status)
     select $1, tenant_id, id, 'hse_observation', $2, 'rail.jpg', $6, 12, $3, $4, $5
     from projects where id = '${PROJECT_A1}'`,
    [randomUUID(), recordId, randomUUID(), by.userId, status, type],
  );

export const refusal = (response: Awaited<ReturnType<typeof post>>) =>
  response.json<{ code: string }>().code;
