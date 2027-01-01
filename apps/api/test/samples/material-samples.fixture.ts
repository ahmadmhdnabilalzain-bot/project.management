/** What the sample tests share: one location on the project and the requests they make. */
import { randomUUID } from 'node:crypto';
import type { MaterialSample, MaterialSampleFieldsInput } from '@pm/contracts';
import { expect } from 'vitest';
import {
  addFile,
  call,
  read,
  run,
  type Person,
} from '../document-control/submittal-story.fixture.js';
import { IDS } from '../grants/grants-fixture.js';

export const location = randomUUID();

export const fields = (
  changed: Partial<MaterialSampleFieldsInput> = {},
): MaterialSampleFieldsInput => ({
  categoryCode: 'tiles',
  systemCode: 'architectural_finishes',
  sampleKind: 'physical_sample',
  responsibleOrganisationId: IDS.contractor,
  materialNameEn: 'Porcelain floor tile',
  manufacturer: 'Gulf Ceramics',
  model: 'GC-600 Matt',
  photosPriceFreeConfirmed: true,
  usageLocationNodeIds: [location],
  ...changed,
});

export const creation = (sample: MaterialSampleFieldsInput) => ({
  submittal: {
    kind: 'material_sample',
    titleEn: 'Lobby tile sample',
    sampleDescription: 'Porcelain, matt, 600 by 600.',
    disciplineCode: 'ARC',
    specSection: '09 30 00',
  },
  sample,
});

export async function started(
  changed: Partial<MaterialSampleFieldsInput> = {},
): Promise<MaterialSample> {
  const response = await call('engineer', 'POST', '/material-samples', {
    body: creation(fields(changed)),
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<MaterialSample>();
}

export const get = (who: Person, id: string) => call(who, 'GET', `/material-samples/${id}`);

export async function sampleOf(who: Person, id: string): Promise<MaterialSample> {
  const response = await get(who, id);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<MaterialSample>();
}

export async function save(
  who: Person,
  id: string,
  sample: MaterialSampleFieldsInput,
  version?: number,
) {
  return call(who, 'PUT', `/material-samples/${id}`, {
    body: sample,
    version: version ?? (await read('engineer', id)).rowVersion,
  });
}

export const log = (who: Person, id: string, key?: string) =>
  call(who, 'POST', `/submittals/${id}/sample-log`, {
    body: { description: 'Two tiles', receivedOn: '2027-01-01', location: 'Site office' },
    ...(key === undefined ? {} : { key }),
  });

export const codeOf = (response: { json: () => unknown }) =>
  (response.json() as { code: string }).code;

export async function waitingForALock(): Promise<boolean> {
  const { rows } = await run(
    `select 1 from pg_stat_activity where datname = current_database() and wait_event_type = $1`,
    ['Lock'],
  );
  return rows.length > 0;
}

export async function complete(id: string): Promise<void> {
  await addFile(id, 'sample_submitted');
  await addFile(id, 'datasheet');
}
