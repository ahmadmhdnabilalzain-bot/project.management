import { describe, expect, it } from 'vitest';
import { codeFrom } from './authorization-response';
import { WrongAddressError } from './session';
import { INSTALLATION } from './testing';

const { issuer } = INSTALLATION;

describe('the answer of the sign-in page', () => {
  it('gives its code when it comes from the issuer that was asked', () => {
    expect(codeFrom({ code: 'c', iss: issuer }, issuer)).toBe('c');
  });

  it.each([
    { code: 'c' },
    { code: 'c', iss: 'https://other.example.test/realms/pm' },
    { code: 'c', iss: `${issuer}/` },
    { iss: issuer },
  ])('refuses %o', (params) => {
    expect(() => codeFrom(params, issuer)).toThrow(WrongAddressError);
  });
});
