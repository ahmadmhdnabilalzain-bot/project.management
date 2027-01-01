/** What the register's session tests share: a sample answered by the consultant, and the routes. */
import {
  APPROVED_SAMPLE_STATUSES,
  type ApprovedSample,
  type ApprovedSampleDetail,
  type ApprovedSamplePage,
} from '@pm/contracts';
import { expect } from 'vitest';
import {
  call,
  commanded,
  COMMENT,
  decided,
  run,
  startStory,
  userOf,
  type Person,
} from '../document-control/submittal-story.fixture.js';
import { IDS } from '../grants/grants-fixture.js';
import { complete, location, started } from './material-samples.fixture.js';

/** The story with one place on the project, Tower A. */
export async function startRegisterStory(): Promise<void> {
  await startStory();
  await addPlace(location, 'TA', 'Tower A');
}

export async function addPlace(id: string, code: string, name: string): Promise<void> {
  await run(
    `insert into location_nodes
       (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
     values ($1, $2, $3, 'plot', $5, $6, '/' || $5, 0, $4, $4)`,
    [id, IDS.tenantA, IDS.projectA1, userOf('engineer'), code, name],
  );
}

export const REASON = 'The maker no longer produces this range.';

/** A sample sent by the contractor and answered by the consultant. */
export async function answered(
  outcome: 'approved' | 'approved_with_comments' | 'revise_and_resubmit' = 'approved',
  changed: Parameters<typeof started>[0] = {},
): Promise<string> {
  const { submittalId } = await started(changed);
  await complete(submittalId);
  await commanded('engineer', submittalId, 'submit');
  await decided('checker', submittalId, { outcome: 'approved' });
  await decided('resident', submittalId, {
    outcome,
    ...(outcome === 'approved' ? {} : { comment: COMMENT }),
  });
  return submittalId;
}

export async function page(who: Person, query = ''): Promise<ApprovedSamplePage> {
  const response = await call(who, 'GET', `/approved-samples${query}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<ApprovedSamplePage>();
}

/** The entry of a sample, whatever its standing. */
export async function entryOf(submittalId: string): Promise<ApprovedSample | undefined> {
  for (const status of APPROVED_SAMPLE_STATUSES) {
    const { data } = await page('engineer', `?status=${status}`);
    const found = data.find((entry) => entry.submittalId === submittalId);
    if (found) return found;
  }
  return undefined;
}

export async function entry(submittalId: string): Promise<ApprovedSample> {
  const found = await entryOf(submittalId);
  if (!found) throw new Error(`No register entry for ${submittalId}`);
  return found;
}

export const read = async (who: Person, id: string): Promise<ApprovedSampleDetail> => {
  const response = await call(who, 'GET', `/approved-samples/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  expect(response.headers.etag).toBe(
    `"${String(response.json<ApprovedSampleDetail>().rowVersion)}"`,
  );
  return response.json<ApprovedSampleDetail>();
};

export const withdraw = (who: Person, id: string, version?: number, reason = REASON) =>
  call(who, 'POST', `/approved-samples/${id}/withdrawal`, {
    body: { reason },
    ...(version === undefined ? {} : { version }),
  });

export const areas = (who: Person, id: string, version: number, locationNodeIds: string[]) =>
  call(who, 'PUT', `/approved-samples/${id}/areas`, {
    body: { appliesProjectWide: locationNodeIds.length === 0, locationNodeIds },
    version,
  });
