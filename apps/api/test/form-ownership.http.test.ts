import type { Principal } from '@pm/policy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  contractor,
  body,
  codeOf,
  consultant,
  CONSULTANT_ORG,
  count,
  definition,
  DEFINITIONS,
  guestAsAdmin,
  HOST_ORG,
  author as hostAdmin,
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

/** `key` is the one the server recorded: the organisation chooses its own only if it is the host. */
async function publishedAs(as: Principal, key: string) {
  const { id, key: recorded } = await createAs(as, key);
  const response = await publishAs(as, id);
  expect(response.statusCode, response.body).toBe(201);
  return { id, key: recorded, versionId: body<{ id: string }>(response).id };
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
    expect(await createAs(contractor, 'own.contractor')).toMatchObject({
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

    for (const guest of [contractor, rival]) {
      expect(await manage(guest, id, versionId, 'guarded.host')).toEqual(Array(6).fill(403));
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
    const { id, key, versionId } = await publishedAs(contractor, 'guarded.contractor');

    expect((await send('GET', `${VERSIONS}/${versionId}`, { as: hostAdmin })).statusCode).toBe(200);
    expect(await manage(hostAdmin, id, versionId, key)).toEqual(Array(6).fill(403));
  });

  it("hides one guest's template from another, on every route", async () => {
    const { id, key, versionId } = await publishedAs(contractor, 'hidden.contractor');

    expect(await manage(rival, id, versionId, key)).toEqual(Array(6).fill(404));
    for (const url of [`${DEFINITIONS}/${id}`, `${VERSIONS}/${versionId}`]) {
      const response = await send('GET', url, { as: rival });
      expect([response.statusCode, codeOf(response)]).toEqual([404, 'NOT_FOUND']);
    }
    expect(await listed(rival)).not.toContain(key);
    expect(await listed(hostAdmin)).toContain(key);
    expect(await listed(contractor)).toContain(key);
  });
});

describe('where a template is usable', () => {
  it("gives everyone the host's, and a guest only its own where it takes part", async () => {
    const host = await publishedAs(hostAdmin, 'usable.host');
    const own = await publishedAs(contractor, 'usable.contractor');
    const foreign = await publishedAs(rival, 'usable.rival');

    const ours = [host.key, own.key, foreign.key];
    const seen = async (as: Principal) =>
      (await listed(as, FORMS)).filter((key) => ours.includes(key)).sort();
    const both = [host.key, own.key].sort();
    expect(await seen(contractor)).toEqual(both);
    // The rival organisation takes no part in the project.
    expect(await seen(rival)).toEqual([host.key]);
    expect(await seen(consultant)).toEqual([host.key]);
    expect(await seen(hostAdmin)).toEqual(both);
  });
});

describe("the key of a template that is not the host's", () => {
  it('is made by the server, so no answer depends on what others use', async () => {
    await createAs(hostAdmin, 'keys.taken_by_host');

    const taken = await createAs(contractor, 'keys.taken_by_host');
    const free = await createAs(contractor, 'keys.never_used');
    const again = await createAs(rival, 'keys.taken_by_host');

    for (const made of [taken, free, again]) expect(made.key).toMatch(/^org\.[0-9a-f]{32}$/);
    expect(new Set([taken.key, free.key, again.key]).size).toBe(3);
  });

  it('is not even needed in the request, and any text there is replaced', async () => {
    const { key: _left, ...keyless } = definition('keys.unused');
    for (const document of [keyless, { ...keyless, key: 'Not A Key' }]) {
      const response = await send('POST', DEFINITIONS, { as: contractor, payload: { document } });

      expect(response.statusCode, response.body).toBe(201);
    }
  });

  it('cannot be chosen by the host inside the generated range', async () => {
    const response = await send('POST', DEFINITIONS, {
      as: hostAdmin,
      payload: { document: definition(`org.${'0'.repeat(32)}`) },
    });

    expect([response.statusCode, codeOf(response)]).toEqual([400, 'VALIDATION_FAILED']);
  });
});

describe("a guest's create", () => {
  it('cannot produce a host template, whatever the request claims', async () => {
    const claim = { ownerIsHost: true, ownerOrgId: HOST_ORG };
    const beside = await send('POST', DEFINITIONS, {
      as: contractor,
      payload: { document: definition('claim.beside'), ...claim },
    });
    const inside = await send('POST', DEFINITIONS, {
      as: contractor,
      payload: { document: definition('claim.inside', claim) },
    });

    // The request has no such property; inside the document it is only text the draft keeps.
    expect([beside.statusCode, codeOf(beside)]).toEqual([400, 'VALIDATION_FAILED']);
    expect(body<Definition>(inside)).toMatchObject({ ownerIsHost: false, ownerOrgId: ORG });
  });
});

describe('the host flag of a template', () => {
  it('cannot be silently false: without it the host administrator is refused', async () => {
    const response = await send('POST', DEFINITIONS, {
      as: { ...hostAdmin, hostTenant: false },
      payload: { document: definition('flag.missing') },
    });

    expect(response.statusCode).toBe(404);
    expect(await count(`form_definition where key = 'flag.missing'`)).toBe(0);
  });
});

// A company route counts company roles only, so a company manages its library as its own
// administrator: a project role such as project manager is no company role.
describe("a guest company's administrator", () => {
  const admin = {
    ...rival,
    assignments: [{ roleId: 'organisation_admin', scope: { level: 'tenant' } }],
  } as const;

  it("creates and publishes its own company's template", async () => {
    const created = await send('POST', DEFINITIONS, {
      as: admin,
      payload: { document: definition('company.own') },
    });
    const { id, ownerIsHost } = body<Definition>(created);
    const published = await send('POST', `${DEFINITIONS}/${id}/versions`, {
      as: admin,
      ifMatch: '"1"',
    });

    expect([created.statusCode, ownerIsHost, published.statusCode]).toEqual([201, false, 201]);
  });

  it("changes nothing of the host's", async () => {
    const hosted = await send('POST', DEFINITIONS, {
      as: hostAdmin,
      payload: { document: definition('company.hosted') },
    });
    const response = await send('PUT', `${DEFINITIONS}/${body<Definition>(hosted).id}/draft`, {
      as: admin,
      ifMatch: '"1"',
      payload: { document: definition('company.hosted') },
    });

    // The role reads its own organisation only, so the host's is not there for it.
    expect(response.statusCode).toBe(404);
  });
});
