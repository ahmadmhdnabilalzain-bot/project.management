import type { Principal } from '@pm/policy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  author,
  body,
  CONSULTANT_ORG,
  consultant,
  contractor,
  create,
  definition,
  DEFINITIONS,
  inject,
  insertProject,
  insertRows,
  ORG,
  participate,
  PROJECT,
  publish,
  publisher,
  RIVAL_ORG,
  rival,
  send,
  startFormsApi,
  stopFormsApi,
  TENANT_A,
  text,
  VERSIONS,
  actAs,
  nextKey,
} from './support/forms-http.js';

// Behaviour of large, hostile and concurrent requests, and who still reads a version after the
// company that owns it is no longer active.

const FORMS = `/api/v1/projects/${PROJECT}/forms`;
const GONE_PROJECT = 'a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3';

beforeAll(async () => {
  await startFormsApi();
  await insertProject(PROJECT, 'P1');
  await insertProject(GONE_PROJECT, 'P3');
  await participate(PROJECT, ORG, 'main_contractor');
  await participate(PROJECT, RIVAL_ORG, 'main_contractor');
});
afterAll(stopFormsApi);

/** A definition of `count` yes/no items with long labels in both languages. */
function checklistOf(key: string, count: number) {
  const fields = Array.from({ length: count }, (_, index) => ({
    key: `item_${String(index)}`,
    type: 'check',
    label: { en: 'a'.repeat(180), ar: 'ن'.repeat(150) },
  }));
  const sections = Array.from({ length: Math.ceil(count / 40) }, (_, index) => ({
    key: `part_${String(index)}`,
    title: text('Part'),
    fields: fields.slice(index * 40, (index + 1) * 40),
  }));
  return definition(key, { sections });
}

async function createDocument(document: object, as: Principal = author): Promise<string> {
  const response = await send('POST', DEFINITIONS, { payload: { document }, as });
  expect(response.statusCode, response.body.slice(0, 300)).toBe(201);
  return body<{ id: string }>(response).id;
}

describe('publishing a large document', () => {
  it('answers, and answers the same again for the same key', async () => {
    const document = checklistOf('large.one', 400);
    expect(Buffer.byteLength(JSON.stringify(document))).toBeGreaterThan(200_000);
    const id = await createDocument(document);
    const key = nextKey();
    const first = await publish(id, '"1"', publisher, key);
    const again = await publish(id, '"1"', publisher, key);

    expect([first.statusCode, again.statusCode]).toEqual([201, 201]);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.headers.location).toBe(first.headers.location);
    expect(body(again)).toEqual(body(first));
    expect(body<{ document: { key: string } }>(first).document.key).toBe('large.one');
  });
});

describe('a number JSON cannot hold', () => {
  it('is a refused request, not a failure', async () => {
    actAs(author);
    const response = await inject({
      method: 'POST',
      url: DEFINITIONS,
      headers: { 'content-type': 'application/json', 'idempotency-key': `"${nextKey()}"` },
      payload: '{"document":{"key":"infinite.one","kind":"checklist","x":1e400}}',
    });

    expect(response.statusCode, response.body).toBe(400);
  });
});

describe('a role limited to a trade or an area', () => {
  const limited: Principal = {
    ...contractor,
    assignments: [
      {
        roleId: 'qa_qc_engineer',
        scope: { level: 'tenant' },
        disciplines: ['civil'],
        locationPrefixes: ['/site/b1'],
      },
    ],
  };

  it('reads forms, which belong to no trade and no area', async () => {
    const id = await createDocument(definition('any.trade'), contractor);
    const version = body<{ id: string }>(await publish(id, '"1"', contractor)).id;
    const statuses = [
      DEFINITIONS,
      `${DEFINITIONS}/${id}`,
      `${VERSIONS}/${version}`,
      FORMS,
      `${FORMS}/${version}`,
    ].map(async (url) => (await send('GET', url, { as: limited })).statusCode);

    expect(await Promise.all(statuses)).toEqual(Array(5).fill(200));
  });
});

/** Publishes a template of the organisation `as` acts for. */
async function publishedBy(as: Principal): Promise<{ key: string; versionId: string }> {
  const created = await send('POST', DEFINITIONS, {
    payload: { document: definition('owned.template') },
    as,
  });
  const { id, key } = body<{ id: string; key: string }>(created);
  const version = body<{ id: string }>(await publish(id, '"1"', as));
  return { key, versionId: version.id };
}

async function keysListed(as: Principal, url = FORMS): Promise<string[]> {
  const response = await send('GET', `${url}?limit=100`, { as });
  return body<{ items: { key: string }[] }>(response).items.map((item) => item.key);
}

const setParticipant = (orgId: string, status: string) =>
  insertRows(
    `update participants set status = $4
      where tenant_id = $1 and project_id = $2 and organisation_id = $3`,
    [TENANT_A, PROJECT, orgId, status],
  );

describe("another guest's version", () => {
  it('is not read through a project both take part in', async () => {
    const { versionId } = await publishedBy(rival);
    const own = await send('GET', `${FORMS}/${versionId}`, { as: rival });
    const other = await send('GET', `${FORMS}/${versionId}`, { as: contractor });

    expect([own.statusCode, other.statusCode]).toEqual([200, 404]);
  });
});

describe('a company that is no longer active on the project', () => {
  it.each(['suspended', 'removed'])(
    '%s: drops from the list, and what it issued stays readable',
    async (status) => {
      const { key, versionId } = await publishedBy(rival);
      await setParticipant(RIVAL_ORG, status);
      const listed = await keysListed(author);
      const byHost = await send('GET', `${FORMS}/${versionId}`, { as: author });
      const byItself = await send('GET', `${FORMS}/${versionId}`, { as: rival });
      await setParticipant(RIVAL_ORG, 'active');

      expect(listed).not.toContain(key);
      expect([byHost.statusCode, byItself.statusCode]).toEqual([200, 200]);
    },
  );

  it('only invited: neither listed nor read, because it never took part', async () => {
    const { key, versionId } = await publishedBy(consultant);
    await insertRows(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, status)
         values ($1, $2, $3, 'lead_consultant', 'invited')`,
      [TENANT_A, PROJECT, CONSULTANT_ORG],
    );
    const response = await send('GET', `${FORMS}/${versionId}`, { as: author });

    expect(await keysListed(author)).not.toContain(key);
    expect(response.statusCode).toBe(404);
  });

  it('does not carry to a project it was never on', async () => {
    const { versionId } = await publishedBy(rival);
    const response = await send('GET', `/api/v1/projects/${GONE_PROJECT}/forms/${versionId}`);

    expect(response.statusCode).toBe(404);
  });
});

describe('two publishers with the same row version', () => {
  it('make one version and one refusal', async () => {
    const id = await create('race.publish');
    const answers = await Promise.all([publish(id, '"1"', author), publish(id, '"1"', publisher)]);
    const versions = body<{ versions: unknown[] }>(await send('GET', `${DEFINITIONS}/${id}`));

    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([201, 409]);
    expect(versions.versions).toHaveLength(1);
  });
});

describe('a definition with a great many faults', () => {
  const faulty = () =>
    definition('faulty.many', {
      sections: [
        {
          key: 'main',
          title: text('Main'),
          fields: Array.from({ length: 450 }, () => ({
            key: 'same',
            type: 'check',
            label: text('Same key'),
          })),
        },
      ],
    });

  it('reports at most 200 of them and counts the rest', async () => {
    const id = await createDocument(faulty());
    const lint = body<{ issues: unknown[]; omitted: number }>(
      await send('POST', `${DEFINITIONS}/${id}/lint`, { key: null }),
    );
    const refused = body<{ errors: unknown[]; detail: string }>(await publish(id, '"1"'));

    expect(lint.issues).toHaveLength(200);
    expect(lint.omitted).toBeGreaterThan(0);
    expect(refused.errors).toHaveLength(200);
    expect(refused.detail).toContain(`${String(lint.omitted)} more`);
  });
});

describe('a save that changes nothing', () => {
  it('keeps the editor and the row version, so nobody becomes the second person by it', async () => {
    const document = definition('critical.resave', { critical: true });
    const id = await createDocument(document);
    // The same content with its keys in another order.
    const reordered = Object.fromEntries(Object.entries(document).reverse());
    const saved = await send('PUT', `${DEFINITIONS}/${id}/draft`, {
      as: publisher,
      ifMatch: '"1"',
      payload: { document: reordered },
    });

    expect([saved.statusCode, saved.headers.etag]).toEqual([200, '"1"']);
    expect((await publish(id, '"1"', author)).statusCode).toBe(422);
  });

  it('is still refused on a stale row version', async () => {
    const id = await create('plain.resave');
    const response = await send('PUT', `${DEFINITIONS}/${id}/draft`, {
      ifMatch: '"7"',
      payload: { document: definition('plain.resave') },
    });

    expect(response.statusCode).toBe(409);
  });
});
