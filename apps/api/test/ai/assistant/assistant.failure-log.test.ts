import { describe, expect, it } from 'vitest';
import { failureOf } from '../../../src/modules/assistant/turn/failure.js';

describe('what is logged of a failure', () => {
  it('keeps the kind, the code and where it happened, and none of the values', () => {
    const cause = Object.assign(new Error('value "Marble" is wrong'), { code: '22P02' });
    const error = new Error('Failed query: select $1\nparams: Marble,Tower', { cause });

    const logged = failureOf(error);

    expect(logged).toMatchObject({ name: 'Error', code: '22P02' });
    expect(logged.at.length).toBeGreaterThan(0);
    expect(JSON.stringify(logged)).not.toMatch(/Marble|Tower|select/);
  });

  it('says of something that is no error only that', () => {
    expect(failureOf('Marble')).toEqual({ name: 'NotAnError', at: [] });
  });
});
