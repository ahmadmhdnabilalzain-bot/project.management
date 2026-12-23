import { describe, expect, it } from 'vitest';
import { outcomeOf } from './smtp-transport.js';

describe('what a refused send means', () => {
  it.each([
    [{}, 'unavailable'],
    [{ responseCode: 421, command: 'RCPT TO' }, 'unavailable'],
    [{ responseCode: 451, command: 'DATA' }, 'unavailable'],
    [{ responseCode: 535, command: 'AUTH PLAIN' }, 'unavailable'],
    [{ responseCode: 550, command: 'RCPT TO' }, 'address_refused'],
    [{ responseCode: 552, command: 'DATA' }, 'refused'],
  ])('reads %o as %s', (error, outcome) => {
    expect(outcomeOf(error)).toBe(outcome);
  });
});
