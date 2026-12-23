import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  body,
  codeOf,
  count,
  create,
  definition,
  DEFINITIONS,
  otherCompany,
  projectOnly,
  publish,
  send,
  startFormsApi,
  stopFormsApi,
  VERSIONS,
  withoutPermission,
} from './support/forms-http.js';

// Published versions: status changes, and who may reach a definition.
beforeAll(startFormsApi);
afterAll(stopFormsApi);

describe('retiring and revoking', () => {
  const act = (versionId: string, action: 'retire' | 'revoke') =>
    send('POST', `${VERSIONS}/${versionId}/${action}`, { payload: { reason: 'Superseded' } });

  it('moves a version forward only, and audits each step', async () => {
    const id = await create('quality.retired');
    const version = body<{ id: string }>(await publish(id, '"1"')).id;
    const retired = await act(version, 'retire');
    const again = await act(version, 'retire');
    const revoked = await act(version, 'revoke');
    const after = await act(version, 'retire');

    expect(body<{ status: string }>(retired).status).toBe('retired');
    expect([again.statusCode, codeOf(again)]).toEqual([422, 'FORM_VERSION_NOT_PUBLISHED']);
    expect(body<{ status: string }>(revoked).status).toBe('revoked');
    expect([after.statusCode, codeOf(after)]).toEqual([422, 'FORM_VERSION_REVOKED']);
    expect(await count(`audit_event where record_id = $1`, [version])).toBe(3);
  });

  it('wants a reason', async () => {
    const id = await create('quality.reason');
    const version = body<{ id: string }>(await publish(id, '"1"')).id;
    const response = await send('POST', `${VERSIONS}/${version}/revoke`, { payload: {} });

    expect(response.statusCode).toBe(400);
  });
});

describe('who may reach a definition', () => {
  it('hides it from another company', async () => {
    const id = await create('quality.private');
    const version = body<{ id: string }>(await publish(id, '"1"')).id;
    const answers = await Promise.all([
      send('GET', `${DEFINITIONS}/${id}`, { as: otherCompany }),
      send('GET', `${VERSIONS}/${version}`, { as: otherCompany }),
      send('POST', `${VERSIONS}/${version}/revoke`, {
        as: otherCompany,
        payload: { reason: 'x' },
      }),
    ]);
    const list = await send('GET', DEFINITIONS, { as: otherCompany });

    expect(answers.map((response) => response.statusCode)).toEqual([404, 404, 404]);
    expect(body<{ data: unknown[] }>(list).data).toEqual([]);
  });

  it.each([
    ['a role without the permission', withoutPermission],
    ['a role held on one project only', projectOnly],
  ])('refuses %s', async (_name, as) => {
    const response = await send('POST', DEFINITIONS, {
      as,
      payload: { document: definition('quality.refused') },
    });

    // Neither may view templates here, and a refusal to such a caller is a 404.
    expect(response.statusCode).toBe(404);
    expect(await count(`form_definition where key = 'quality.refused'`)).toBe(0);
  });
});
