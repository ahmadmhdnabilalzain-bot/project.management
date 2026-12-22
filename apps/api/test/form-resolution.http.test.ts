import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  body,
  create,
  insertProject,
  insertRows,
  ORG,
  otherCompany,
  participate,
  PROJECT,
  publish,
  send,
  startFormsApi,
  stopFormsApi,
  TENANT_A,
  VERSIONS,
  withoutPermission,
} from './support/forms-http.js';

// Which version of each form a project uses (design forms-builder §2.3).

const FORMS = `/api/v1/projects/${PROJECT}/forms`;
const OTHER_PROJECT = 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2';

interface ProjectForm {
  key: string;
  versionId: string;
  number: number;
  scope: 'tenant' | 'project';
}

beforeAll(async () => {
  await startFormsApi();
  await insertProject(PROJECT, 'P1');
  await insertProject(OTHER_PROJECT, 'P2');
  // The author's templates are its own organisation's: usable where it takes part.
  await participate(PROJECT, ORG, 'main_contractor');
  await participate(OTHER_PROJECT, ORG, 'main_contractor');
});
afterAll(stopFormsApi);

const formsOf = async (url = FORMS) => body<{ items: ProjectForm[] }>(await send('GET', url)).items;
const formWith = async (key: string, url?: string) =>
  (await formsOf(url)).find((form) => form.key === key);

/** A published override. No route creates one yet, so it is written as the database holds it. */
async function override(definitionId: string, projectId: string, number: number): Promise<void> {
  await insertRows(
    `insert into form_version
       (tenant_id, definition_id, project_id, number, document, document_sha256, dsl_schema)
     select tenant_id, definition_id, $3, $4, document, document_sha256, dsl_schema
       from form_version where tenant_id = $1 and definition_id = $2 and project_id is null
      order by number desc limit 1`,
    [TENANT_A, definitionId, projectId, number],
  );
}

async function published(key: string): Promise<{ definitionId: string; versionId: string }> {
  const definitionId = await create(key);
  const version = body<{ id: string }>(await publish(definitionId, '"1"'));
  return { definitionId, versionId: version.id };
}

describe('the forms a project uses', () => {
  it('takes the highest published tenant version, and omits a definition with none', async () => {
    const { definitionId } = await published('resolve.tenant');
    const second = body<{ id: string }>(await publish(definitionId, '"2"'));
    await create('resolve.draft_only');

    expect(await formWith('resolve.tenant')).toMatchObject({
      versionId: second.id,
      number: 2,
      scope: 'tenant',
    });
    expect(await formWith('resolve.draft_only')).toBeUndefined();
  });

  it('falls back to the previous version when the newest is retired or revoked', async () => {
    const { definitionId, versionId } = await published('resolve.withdrawn');
    const second = body<{ id: string }>(await publish(definitionId, '"2"')).id;
    await send('POST', `${VERSIONS}/${second}/retire`, { payload: { reason: 'Wrong' } });
    const afterRetire = await formWith('resolve.withdrawn');
    await send('POST', `${VERSIONS}/${versionId}/revoke`, { payload: { reason: 'Wrong' } });

    expect(afterRetire?.versionId).toBe(versionId);
    expect(await formWith('resolve.withdrawn')).toBeUndefined();
  });

  it("prefers the project's own override, in that project only", async () => {
    const { definitionId, versionId } = await published('resolve.overridden');
    await override(definitionId, PROJECT, 1);

    expect(await formWith('resolve.overridden')).toMatchObject({ number: 1, scope: 'project' });
    expect((await formWith('resolve.overridden'))?.versionId).not.toBe(versionId);
    expect(
      await formWith('resolve.overridden', `/api/v1/projects/${OTHER_PROJECT}/forms`),
    ).toMatchObject({ versionId, scope: 'tenant' });
  });

  it('pages by key', async () => {
    await published('resolve.page_a');
    await published('resolve.page_b');
    const first = body<{ items: ProjectForm[]; nextCursor: string }>(
      await send('GET', `${FORMS}?limit=1`),
    );
    const next = body<{ items: ProjectForm[] }>(
      await send('GET', `${FORMS}?limit=1&cursor=${first.nextCursor}`),
    );

    expect(next.items[0]?.key.localeCompare(first.items[0]?.key ?? '')).toBe(1);
  });

  it("answers 404 for another company's project, and hides the list from a role without the permission", async () => {
    const foreign = await send('GET', FORMS, { as: otherCompany });
    const refused = await send('GET', FORMS, { as: withoutPermission });
    const unknown = await send('GET', `/api/v1/projects/${TENANT_A}/forms`);

    expect(foreign.statusCode).toBe(404);
    // D-04: a caller who may not view is answered as if the project did not exist.
    expect(refused.statusCode).toBe(404);
    expect(unknown.statusCode).toBe(404);
  });
});
