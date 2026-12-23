import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { RequestValidationError } from '../../errors/request-validation.error.js';
import { deriveCursorKey } from './cursor-key.js';
import {
  CURSOR_LIFETIME_SECONDS,
  type CursorList,
  type CursorRejection,
  CursorSigner,
} from './signed-cursor.js';

const LIST: CursorList<[number, string]> = {
  name: 'test.things',
  sort: 'sortOrder,code',
  position: z.tuple([z.number().int(), z.string()]),
};
const SCOPE = { tenantId: 't1', filters: { projectId: 'p1', parentId: undefined } };
const START = Date.parse('2026-03-02T08:00:00Z');

function signer(key = 'an-installation-key-value', at = START) {
  const reasons: CursorRejection[] = [];
  const clock = { now: () => new Date(at) };
  const instance = new CursorSigner(deriveCursorKey(key), clock, (_list, reason) => {
    reasons.push(reason);
  });
  return { instance, reasons };
}

const issued = () => signer().instance.encode(LIST, SCOPE, [3, 'WP-B']);

/** The one refusal a client sees, and the reason the log gets. */
function refusal(cursor: string, options: { list?: typeof LIST; scope?: typeof SCOPE } = {}) {
  const { instance, reasons } = signer();
  expect(() => instance.decode(options.list ?? LIST, options.scope ?? SCOPE, cursor)).toThrow(
    RequestValidationError,
  );
  return reasons;
}

describe('a signed cursor', () => {
  it('gives back the position it was issued with, from any process with the same key', () => {
    expect(signer().instance.decode(LIST, SCOPE, issued())).toEqual([3, 'WP-B']);
  });

  it('does not mind the order of the filters', () => {
    const reordered = { tenantId: 't1', filters: { parentId: undefined, projectId: 'p1' } };

    expect(signer().instance.decode(LIST, reordered, issued())).toEqual([3, 'WP-B']);
  });

  it('refuses a changed position', () => {
    const [body = '', signature = ''] = issued().split('.');
    const forged = Buffer.from(
      Buffer.from(body, 'base64url').toString('utf8').replace('WP-B', 'WP-A'),
    ).toString('base64url');

    expect(refusal(`${forged}.${signature}`)).toEqual(['signature']);
  });

  it.each(['', 'nonsense', 'a.b.c'])('refuses what it never issued: "%s"', (cursor) => {
    expect(refusal(cursor)).toHaveLength(1);
  });

  it('refuses a cursor signed with another installation’s key', () => {
    const foreign = signer('the-key-of-someone-else-entirely').instance.encode(LIST, SCOPE, [
      1,
      'x',
    ]);

    expect(refusal(foreign)).toEqual(['signature']);
  });

  it.each([
    ['list', { list: { ...LIST, name: 'test.others' } }],
    ['list', { list: { ...LIST, sort: 'code' } }],
    ['tenant', { scope: { ...SCOPE, tenantId: 't2' } }],
    ['filters', { scope: { ...SCOPE, filters: { projectId: 'p2', parentId: undefined } } }],
    ['filters', { scope: { ...SCOPE, filters: { projectId: 'p1', parentId: '' } } }],
    ['position', { list: { ...LIST, position: z.tuple([z.string(), z.string()]) } }],
  ] as const)('refuses a cursor of another %s', (reason, options) => {
    expect(refusal(issued(), options as Parameters<typeof refusal>[1])).toEqual([reason]);
  });

  it('expires after its lifetime, and not a second before', () => {
    const cursor = issued();
    const end = START + CURSOR_LIFETIME_SECONDS * 1000;

    expect(signer(undefined, end - 1000).instance.decode(LIST, SCOPE, cursor)).toEqual([3, 'WP-B']);
    const late = signer(undefined, end);
    expect(() => late.instance.decode(LIST, SCOPE, cursor)).toThrow(RequestValidationError);
    expect(late.reasons).toEqual(['expired']);
  });
});

describe('the derived key', () => {
  it('is stable for one installation and is not the key it comes from', () => {
    const source = 'an-installation-key-value';

    expect(deriveCursorKey(source)).toEqual(deriveCursorKey(source));
    expect(deriveCursorKey(source)).toHaveLength(32);
    expect(deriveCursorKey(source).toString('utf8')).not.toContain(source);
  });

  it('differs for every process that has no installation key', () => {
    expect(deriveCursorKey(null)).not.toEqual(deriveCursorKey(null));
  });
});
