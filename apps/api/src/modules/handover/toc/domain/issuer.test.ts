import { describe, expect, it } from 'vitest';
import { resolveIssuer } from './issuer.js';

const PARTIES = { developer: 'dev', employer: 'emp', engineer: 'eng' };
const WITHOUT_ENGINEER = { developer: 'dev', employer: 'emp', engineer: null };
const NO_CONTRACT = { developer: 'dev', employer: null, engineer: null };

describe('who certifies the taking over (design 5.3)', () => {
  it.each([
    ['fidic_red', PARTIES, { kind: 'engineer', participantId: 'eng' }],
    ['fidic_yellow', PARTIES, { kind: 'engineer', participantId: 'eng' }],
    ['fidic_silver_epc', PARTIES, { kind: 'employer', participantId: 'emp' }],
    ['bespoke', PARTIES, { kind: 'engineer', participantId: 'eng' }],
    ['bespoke', WITHOUT_ENGINEER, { kind: 'employer', participantId: 'emp' }],
    [null, NO_CONTRACT, { kind: 'employer', participantId: 'dev' }],
    [null, PARTIES, { kind: 'employer', participantId: 'emp' }],
  ] as const)('%s', (form, parties, issuer) => {
    expect(resolveIssuer(form, parties)).toEqual(issuer);
  });

  it.each(['fidic_red', 'fidic_yellow'] as const)(
    'resolves nobody for %s without an engineer, and never falls back to the employer',
    (form) => {
      expect(resolveIssuer(form, WITHOUT_ENGINEER)).toBeNull();
    },
  );

  it('resolves nobody when there is no employer and no developer', () => {
    expect(resolveIssuer(null, { developer: null, employer: null, engineer: null })).toBeNull();
  });
});
