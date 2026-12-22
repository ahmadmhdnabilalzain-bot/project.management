import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  actAs,
  author,
  body,
  codeOf,
  count,
  create,
  definition,
  DEFINITIONS,
  inject,
  nextKey,
  publish,
  publisher,
  send,
  startFormsApi,
  stopFormsApi,
  text,
  VERSIONS,
} from './support/forms-http.js';

// Form definitions, drafts and publishing over HTTP.
const scope = { level: 'tenant' } as const;
beforeAll(startFormsApi);
afterAll(stopFormsApi);

describe('form definitions', () => {
  it('creates a definition with its draft, reads it and saves it with If-Match', async () => {
    const id = await create('quality.rebar');
    const draft = await send('GET', `${DEFINITIONS}/${id}/draft`);
    const saved = await send('PUT', `${DEFINITIONS}/${id}/draft`, {
      ifMatch: '"1"',
      payload: { document: definition('quality.rebar', { title: text('Rebar v2') }) },
    });
    const stale = await send('PUT', `${DEFINITIONS}/${id}/draft`, {
      ifMatch: '"1"',
      payload: { document: definition('quality.rebar') },
    });
    const missing = await send('PUT', `${DEFINITIONS}/${id}/draft`, {
      payload: { document: definition('quality.rebar') },
    });
    const list = await send('GET', DEFINITIONS);

    expect(draft.headers.etag).toBe('"1"');
    expect(saved.statusCode).toBe(200);
    expect(saved.headers.etag).toBe('"2"');
    expect([stale.statusCode, codeOf(stale)]).toEqual([409, 'STALE_VERSION']);
    expect(missing.statusCode).toBe(428);
    expect(body<{ items: { key: string }[] }>(list).items.map((item) => item.key)).toContain(
      'quality.rebar',
    );
  });

  it('refuses a second definition with the same key', async () => {
    await create('quality.duplicate');
    const again = await send('POST', DEFINITIONS, {
      payload: { document: definition('quality.duplicate') },
    });

    expect([again.statusCode, codeOf(again)]).toEqual([422, 'FORM_KEY_TAKEN']);
  });

  it('keeps the key and kind of a definition', async () => {
    const id = await create('quality.fixed_key');
    const renamed = await send('PUT', `${DEFINITIONS}/${id}/draft`, {
      ifMatch: '"1"',
      payload: { document: definition('quality.other_key') },
    });

    expect([renamed.statusCode, codeOf(renamed)]).toEqual([400, 'VALIDATION_FAILED']);
  });
});

describe('publishing', () => {
  it('publishes an immutable version with its hash, audit entry and event', async () => {
    const id = await create('quality.published');
    const published = await publish(id, '"1"');
    const version = body<{ id: string; number: number; documentSha256: string }>(published);
    const read = await send('GET', `${VERSIONS}/${version.id}`);

    expect(published.statusCode).toBe(201);
    expect(version.number).toBe(1);
    expect(version.documentSha256).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(read.headers.etag).toBe(`"${version.documentSha256}"`);
    expect(
      await count(`audit_event where action = 'form.version_published' and record_id = $1`, [
        version.id,
      ]),
    ).toBe(1);
    expect(
      await count(
        `outbox_event where event_type = 'form_version.published.v1' and aggregate_id = $1`,
        [version.id],
      ),
    ).toBe(1);
  });

  it('replays the same publish for the same key and creates one version', async () => {
    const id = await create('quality.replayed');
    const key = nextKey();
    const first = await publish(id, '"1"', publisher, key);
    const second = await publish(id, '"1"', publisher, key);

    expect(second.statusCode).toBe(201);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(body(second)).toEqual(body(first));
    expect(await count('form_version where definition_id = $1', [id])).toBe(1);
  });

  it('needs an idempotency key and the version of the draft', async () => {
    const id = await create('quality.headers');
    const noKey = await send('POST', `${DEFINITIONS}/${id}/versions`, {
      as: publisher,
      ifMatch: '"1"',
      key: null,
    });
    const noIfMatch = await send('POST', `${DEFINITIONS}/${id}/versions`, { as: publisher });

    expect(codeOf(noKey)).toBe('IDEMPOTENCY_KEY_REQUIRED');
    expect(noIfMatch.statusCode).toBe(428);
  });

  it('lets only one of two people publish the same draft at the same moment', async () => {
    const id = await create('quality.race');
    actAs(author);
    const request = (asPublisher: boolean) =>
      inject({
        method: 'POST',
        url: `${DEFINITIONS}/${id}/versions`,
        headers: {
          'if-match': '"1"',
          'idempotency-key': `"${nextKey()}"`,
          ...(asPublisher ? { 'x-test-user': 'publisher' } : {}),
        },
      });
    const both = await Promise.all([request(true), request(false)]);

    expect(both.map((response) => response.statusCode).sort()).toEqual([201, 409]);
    expect(await count('form_version where definition_id = $1', [id])).toBe(1);
  });

  it('numbers the next version and refuses a key that changed its type', async () => {
    const id = await create('quality.lineage');
    await publish(id, '"1"');
    const changed = definition('quality.lineage');
    changed.sections = [
      {
        key: 'main',
        title: text('Main'),
        fields: [{ key: 'cover_ok', type: 'text', label: text('Cover') }],
      },
    ];
    await send('PUT', `${DEFINITIONS}/${id}/draft`, {
      ifMatch: '"2"',
      payload: { document: changed },
    });
    const refused = await publish(id, '"3"');
    await send('PUT', `${DEFINITIONS}/${id}/draft`, {
      ifMatch: '"3"',
      payload: { document: definition('quality.lineage') },
    });
    const second = await publish(id, '"4"');

    expect([refused.statusCode, codeOf(refused)]).toEqual([422, 'FORM_DEFINITION_INVALID']);
    expect(body<{ number: number }>(second).number).toBe(2);
  });

  it('wants a second person for a critical form, even after the flag is removed', async () => {
    const id = await create('safety.critical', { critical: true });
    const own = await publish(id, '"1"', author);
    const other = await publish(id, '"1"', publisher);
    await send('PUT', `${DEFINITIONS}/${id}/draft`, {
      ifMatch: '"2"',
      payload: { document: definition('safety.critical') },
    });
    const unflagged = await publish(id, '"3"', author);

    expect([own.statusCode, codeOf(own)]).toEqual([422, 'SEGREGATION_OF_DUTIES']);
    expect(other.statusCode).toBe(201);
    expect(codeOf(unflagged)).toBe('SEGREGATION_OF_DUTIES');
  });

  it('refuses the last editor under another role too', async () => {
    const id = await create('safety.other_role', { critical: true });
    const sameUser = {
      ...author,
      partyType: 'consultant',
      partyTypeId: 'lead_consultant',
      assignments: [{ roleId: 'consultant_document_controller', scope }],
    } as const;
    const response = await publish(id, '"1"', sameUser);

    expect([response.statusCode, codeOf(response)]).toEqual([422, 'SEGREGATION_OF_DUTIES']);
  });
});

describe('a definition that must not be published', () => {
  it.each([
    [
      'an expression that reaches for the runtime',
      {
        sections: [
          {
            key: 'main',
            title: text('Main'),
            rules: [{ expr: "constructor.constructor('return process')()", message: text('no') }],
            fields: [{ key: 'cover_ok', type: 'check', label: text('Cover') }],
          },
        ],
      },
    ],
    ['a contract form, which needs contract-class tables', { commercialScope: 'contract' }],
    ['an unknown property', { script: 'alert(1)' }],
    [
      'a computed field, which this release does not run',
      {
        sections: [
          {
            key: 'main',
            title: text('Main'),
            fields: [
              { key: 'length', type: 'number', label: text('Length') },
              {
                key: 'twice',
                type: 'computed',
                result: 'number',
                label: text('Twice'),
                expr: 'length * 2',
              },
            ],
          },
        ],
      },
    ],
  ])('refuses %s', async (_name, over) => {
    const id = await create(`hostile.k${nextKey().slice(-12)}`, over);
    const linted = await send('POST', `${DEFINITIONS}/${id}/lint`);
    const published = await publish(id, '"1"');

    expect(body<{ ok: boolean }>(linted).ok).toBe(false);
    expect([published.statusCode, codeOf(published)]).toEqual([422, 'FORM_DEFINITION_INVALID']);
    expect(body<{ errors: unknown[] }>(published).errors.length).toBeGreaterThan(0);
    expect(await count('form_version where definition_id = $1', [id])).toBe(0);
  });

  it('gives each lint problem in English and Arabic', async () => {
    const id = await create('hostile.bilingual', { script: true });
    const linted = body<{ issues: { message: { en: string; ar: string } }[] }>(
      await send('POST', `${DEFINITIONS}/${id}/lint`),
    );

    expect(linted.issues[0]?.message.en).toMatch(/\w/);
    expect(linted.issues[0]?.message.ar).toMatch(/[؀-ۿ]/);
  });

  it.each([
    ['too large', { padding: 'x'.repeat(300 * 1024) }],
    ['too deeply nested', { deep: JSON.parse(`${'['.repeat(40)}${']'.repeat(40)}`) as unknown }],
    ['holding a NUL character', { kind_note: 'a\u0000b' }],
    ['holding half a surrogate pair', { kind_note: '\ud800' }],
    ['naming a prototype key', { constructor: {} }],
  ])('does not even store a draft that is %s', async (_name, over) => {
    const response = await send('POST', DEFINITIONS, {
      payload: { document: definition('hostile.stored', over) },
    });

    expect([response.statusCode, codeOf(response)]).toEqual([400, 'VALIDATION_FAILED']);
    expect(await count(`form_definition where key = 'hostile.stored'`)).toBe(0);
  });
});

describe('input that must not reach the database as a server error', () => {
  // `jsonb` writes 1e300 out in full, so 14 KB of these is past the table's size limit.
  const expanding = Array<number>(2000).fill(1e300);

  it('refuses a document that is small to send and too large to store', async () => {
    const created = await send('POST', DEFINITIONS, {
      payload: { document: definition('hostile.expanding', { padding: expanding }) },
    });
    const id = await create('hostile.expanding_save');
    const saved = await send('PUT', `${DEFINITIONS}/${id}/draft`, {
      ifMatch: '"1"',
      payload: { document: definition('hostile.expanding_save', { padding: expanding }) },
    });

    expect([created.statusCode, codeOf(created)]).toEqual([400, 'VALIDATION_FAILED']);
    expect([saved.statusCode, codeOf(saved)]).toEqual([400, 'VALIDATION_FAILED']);
  });

  it.each(['%00', 'Not-A-Key'])('refuses the cursor %s', async (cursor) => {
    const response = await send('GET', `${DEFINITIONS}?cursor=${cursor}`);

    expect([response.statusCode, codeOf(response)]).toEqual([400, 'VALIDATION_FAILED']);
  });

  it('refuses a deeply nested body, on a route that ignores its body too', async () => {
    let deep: unknown = 1;
    for (let level = 0; level < 40; level += 1) deep = [deep];
    const id = await create('hostile.deep_publish');
    for (const [url, ifMatch] of [
      [DEFINITIONS, undefined],
      [`${DEFINITIONS}/${id}/versions`, '"1"'],
    ] as const) {
      const response = await send('POST', url, {
        payload: { document: deep },
        ...(ifMatch === undefined ? {} : { ifMatch }),
      });
      expect([response.statusCode, codeOf(response)]).toEqual([400, 'VALIDATION_FAILED']);
    }
  });
});
