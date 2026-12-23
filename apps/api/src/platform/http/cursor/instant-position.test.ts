import { describe, expect, it } from 'vitest';
import { RequestValidationError } from '../../errors/request-validation.error.js';
import { systemClock } from '../../events/clock.js';
import { deriveCursorKey } from './cursor-key.js';
import { instantList, listScope } from './instant-position.js';
import { CursorSigner } from './signed-cursor.js';

const LIST = instantList('test.things', 'createdAt desc,id desc');
const ID = '11111111-1111-4111-8111-111111111111';
const signer = new CursorSigner(deriveCursorKey('an-installation-key-value'), systemClock);
const scope = listScope('t1', { projectId: 'p1', status: undefined });

describe('a cursor ordered by an instant', () => {
  it('gives back the instant to the microsecond', () => {
    const position = { at: '2026-01-05T10:00:00.123456Z', id: ID };

    expect(signer.decode(LIST, scope, signer.encode(LIST, scope, position))).toEqual(position);
  });

  it('refuses a cursor of the unsigned form used before with a 400, never anything worse', () => {
    const before = Buffer.from(`2026-01-05T10:00:00.123Z|${ID}`).toString('base64url');

    expect(() => signer.decode(LIST, scope, before)).toThrow(RequestValidationError);
  });

  it('is bound to every filter, but not to the page size', () => {
    const query = { projectId: 'p1', kinds: ['mas'], limit: 1, cursor: 'x' };

    expect(listScope('t1', query)).toEqual(listScope('t1', { ...query, limit: 50 }));
    expect(listScope('t1', query)).not.toEqual(listScope('t1', { ...query, kinds: ['sd'] }));
  });
});
