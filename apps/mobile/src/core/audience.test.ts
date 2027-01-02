import { describe, expect, it } from 'vitest';
import { isFor } from './audience';
import { accessTokenFor, INSTALLATION } from './testing';

const { origin } = INSTALLATION;

describe('the addresses a token is for', () => {
  it.each([[['pm-api', origin]], [origin]])('takes %j', (audience) => {
    expect(isFor(accessTokenFor('a', audience), origin)).toBe(true);
  });

  it.each([
    accessTokenFor('a', ['pm-api']),
    accessTokenFor('a', ['pm-api', `${origin}.attacker.test`]),
    'not-a-token',
    'x.%%%.y',
  ])('refuses %s', (token) => {
    expect(isFor(token, origin)).toBe(false);
  });
});
