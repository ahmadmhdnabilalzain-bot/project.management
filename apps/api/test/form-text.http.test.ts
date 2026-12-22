import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  author,
  body,
  codeOf,
  count,
  create,
  definition,
  DEFINITIONS,
  nextKey,
  publish,
  RIVAL_ORG,
  send,
  startFormsApi,
  stopFormsApi,
  text,
  VERSIONS,
} from './support/forms-http.js';

// Template text passes the money guard, and an idempotency key belongs to one company.
beforeAll(startFormsApi);
afterAll(stopFormsApi);

const PRICED = 'Allow AED 500 for rebar';
const fieldOf = (response: { body: string }) =>
  body<{ params: { field: string } }>(response).params.field;

describe('money in template text', () => {
  it('refuses a priced title on create and stores nothing', async () => {
    const response = await send('POST', DEFINITIONS, {
      payload: { document: definition('quality.priced', { title: text(PRICED) }) },
    });

    expect([response.statusCode, codeOf(response)]).toEqual([422, 'MONEY_IN_TEXT']);
    expect(fieldOf(response)).toBe('document.title.en');
    expect(await count(`form_definition where key = 'quality.priced'`)).toBe(0);
  });

  it('refuses text nested anywhere in a saved draft and keeps the old one', async () => {
    const id = await create('quality.nested');
    const response = await send('PUT', `${DEFINITIONS}/${id}/draft`, {
      ifMatch: '"1"',
      payload: {
        document: definition('quality.nested', { sections: [{ help: { ar: PRICED } }] }),
      },
    });
    const draft = await send('GET', `${DEFINITIONS}/${id}/draft`);

    expect([response.statusCode, codeOf(response)]).toEqual([422, 'MONEY_IN_TEXT']);
    expect(fieldOf(response)).toBe('document.sections.0.help.ar');
    expect(draft.headers.etag).toBe('"1"');
  });

  it.each(['retire', 'revoke'] as const)('refuses a priced reason on %s', async (action) => {
    const id = await create(`quality.reason_${action}`);
    const version = body<{ id: string }>(await publish(id, '"1"')).id;
    const response = await send('POST', `${VERSIONS}/${version}/${action}`, {
      payload: { reason: PRICED },
    });

    expect([response.statusCode, codeOf(response)]).toEqual([422, 'MONEY_IN_TEXT']);
    expect(await count(`form_version where id = $1 and status = 'published'`, [version])).toBe(1);
  });
});

describe('an idempotency key and the acting company', () => {
  it('never answers one company with what another created', async () => {
    const key = nextKey();
    const payload = { document: definition('quality.one_company') };
    const first = await send('POST', DEFINITIONS, { key, payload });
    const other = await send('POST', DEFINITIONS, {
      key,
      payload,
      as: { ...author, orgId: RIVAL_ORG },
    });

    expect(first.statusCode).toBe(201);
    expect([other.statusCode, codeOf(other)]).toEqual([422, 'IDEMPOTENCY_KEY_REUSED']);
  });
});

describe('money hidden in the shape of a document', () => {
  const save = async (key: string, extra: Record<string, unknown>) => {
    const id = await create(key);
    return send('PUT', `${DEFINITIONS}/${id}/draft`, {
      ifMatch: '"1"',
      payload: { document: definition(key, extra) },
    });
  };

  it('is found when another value has the same dotted path', async () => {
    const response = await save('quality.collision', { 'a.b': PRICED, a: { b: 'ok' } });

    expect([response.statusCode, codeOf(response)]).toEqual([422, 'MONEY_IN_TEXT']);
  });

  it('is found in a property name, and the refusal does not repeat it', async () => {
    const response = await save('quality.name', { extra: { [PRICED]: true } });

    expect([response.statusCode, codeOf(response)]).toEqual([422, 'MONEY_IN_TEXT']);
    expect(fieldOf(response)).toBe('document.extra');
  });

  it('refuses a very long property name', async () => {
    const response = await save('quality.longname', { ['n'.repeat(129)]: true });

    expect([response.statusCode, codeOf(response)]).toEqual([400, 'VALIDATION_FAILED']);
  });
});
