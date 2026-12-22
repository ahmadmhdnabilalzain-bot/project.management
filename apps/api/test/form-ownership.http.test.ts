import type { Principal } from '@pm/policy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  author,
  body,
  codeOf,
  consultant,
  CONSULTANT_ORG,
  definition,
  DEFINITIONS,
  guestAsAdmin,
  HOST_ORG,
  hostAdmin,
  insertProject,
  ORG,
  participate,
  PROJECT,
  rival,
  send,
  startFormsApi,
  stopFormsApi,
  VERSIONS,
} from './support/forms-http.js';

// A template belongs to an organisation: only its people manage it (design forms-builder §2.3).

const FORMS = `/api/v1/projects/${PROJECT}/forms`;

interface Definition {
  id: string;
  key: string;
  ownerOrgId: string;
  ownerIsHost: boolean;
}

beforeAll(async () => {
  await startFormsApi();
  await insertProject(PROJECT, 'P1');
  await participate(PROJECT, ORG, 'main_contractor');
  await participate(PROJECT, CONSULTANT_ORG, 'lead_consultant');
});
afterAll(stopFormsApi);

async function createAs(as: Principal, key: string): Promise<Definition> {
  const response = await send('POST', DEFINITIONS, {
    payload: { document: definition(key) },
    as,
  });
  expect(response.statusCode, response.body).toBe(201);
  return body<Definition>(response);
}

const publishAs = (as: Principal, id: string, ifMatch = '"1"') =>
  send('POST', `${DEFINITIONS}/${id}/versions`, { as, ifMatch });

async function publishedAs(as: Principal, key: string) {
  const { id } = await createAs(as, key);
  const response = await publishAs(as, id);
  expect(response.statusCode, response.body).toBe(201);
  return { id, versionId: body<{ id: string }>(response).id };
}

/** Every way to change a template or one of its versions. */
async function manage(as: Principal, id: string, versionId: string, key: string) {
  const reason = { reason: 'Not yours' };
  return [
    await send('GET', `${DEFINITIONS}/${id}/draft`, { as }),
    await send('PUT', `${DEFINITIONS}/${id}/draft`, {
      as,
      ifMatch: '"2"',
      payload: { document: definition(key) },
    }),
    await send('POST', `${DEFINITIONS}/${id}/lint`, { as, key: null }),
    await publishAs(as, id, '"2"'),
    await send('POST', `${VERSIONS}/${versionId}/retire`, { as, payload: reason, key: null }),
    await send('POST', `${VERSIONS}/${versionId}/revoke`, { as, payload: reason, key: null }),
  ].map((response) => response.statusCode);
}

const listed = async (as: Principal, url = DEFINITIONS) =>
  body<{ items: { key: string }[] }>(await send('GET', url, { as })).items.map((item) => item.key);

describe('who owns a template', () => {
  it("is the creator's organisation, and records whether that is the host", async () => {
    expect(await createAs(hostAdmin, 'own.host')).toMatchObject({
      ownerOrgId: HOST_ORG,
      ownerIsHost: true,
    });
    expect(await createAs(author, 'own.contractor')).toMatchObject({
      ownerOrgId: ORG,
      ownerIsHost: false,
    });
    expect(await createAs(consultant, 'own.consultant')).toMatchObject({
      ownerOrgId: CONSULTANT_ORG,
      ownerIsHost: false,
    });
  });

  it("refuses every change to the host's template by a guest with a tenant-wide role", async () => {
    const { id, versionId } = await publishedAs(hostAdmin, 'guarded.host');

    for (const contractor of [author, rival]) {
      expect(await manage(contractor, id, versionId, 'guarded.host')).toEqual(Array(6).fill(403));
    }
    expect((await send('GET', `${DEFINITIONS}/${id}`, { as: rival })).statusCode).toBe(200);
    // The consultant's role is limited to its own organisation even to read (spec 01 A2), so the
    // host's template is not there for it on these routes. Its projects still list it.
    expect(await manage(consultant, id, versionId, 'guarded.host')).toEqual(Array(6).fill(404));
  });

  it("gives the host's administrator role to nobody outside the host", async () => {
    const response = await send('POST', DEFINITIONS, {
      as: guestAsAdmin,
      payload: { document: definition('guarded.impostor') },
    });

    // A role whose party does not fit grants nothing, `view` included: 404 (D-04).
    expect(response.statusCode).toBe(404);
  });

  it("lets the host read a guest's template and change none of it", async () => {
    const { id, versionId } = await publishedAs(author, 'guarded.contractor');

    expect((await send('GET', `${VERSIONS}/${versionId}`, { as: hostAdmin })).statusCode).toBe(200);
    expect(await manage(hostAdmin, id, versionId, 'guarded.contractor')).toEqual(
      Array(6).fill(403),
    );
  });

  it("hides one guest's template from another, on every route", async () => {
    const { id, versionId } = await publishedAs(author, 'hidden.contractor');

    expect(await manage(rival, id, versionId, 'hidden.contractor')).toEqual(Array(6).fill(404));
    for (const url of [`${DEFINITIONS}/${id}`, `${VERSIONS}/${versionId}`]) {
      const response = await send('GET', url, { as: rival });
      expect([response.statusCode, codeOf(response)]).toEqual([404, 'NOT_FOUND']);
    }
    expect(await listed(rival)).not.toContain('hidden.contractor');
    expect(await listed(hostAdmin)).toContain('hidden.contractor');
    expect(await listed(author)).toContain('hidden.contractor');
  });
});

describe('where a template is usable', () => {
  it("gives everyone the host's, and a guest only its own where it takes part", async () => {
    await publishedAs(hostAdmin, 'usable.host');
    await publishedAs(author, 'usable.contractor');
    await publishedAs(rival, 'usable.rival');

    const seen = async (as: Principal) =>
      (await listed(as, FORMS)).filter((key) => key.startsWith('usable.'));
    expect(await seen(author)).toEqual(['usable.contractor', 'usable.host']);
    // The rival organisation takes no part in the project.
    expect(await seen(rival)).toEqual(['usable.host']);
    expect(await seen(consultant)).toEqual(['usable.host']);
    expect(await seen(hostAdmin)).toEqual(['usable.contractor', 'usable.host']);
  });
});
