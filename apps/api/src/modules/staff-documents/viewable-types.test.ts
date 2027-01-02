import { describe, expect, it } from 'vitest';
import { viewableTypeIds } from './viewable-types.js';

const types = [
  { id: 'passport', domain: 'identity', health: false },
  { id: 'medical', domain: 'medical', health: true },
  { id: 'rigger', domain: 'competency', health: false },
];
const holding = (...held: string[]) => viewableTypeIds((p) => held.includes(p), types);

describe('the document types a reader may be told of', () => {
  it('leaves health out without view_health, also from counts and lists', () => {
    expect(holding('person_document:view', 'person_certificate:view')).toEqual([
      'passport',
      'rigger',
    ]);
    expect(holding('person_document:view', 'person_document:view_health')).toEqual([
      'passport',
      'medical',
    ]);
  });

  it('keeps certificates to their own permission', () => {
    expect(holding('person_certificate:view')).toEqual(['rigger']);
    expect(holding()).toEqual([]);
  });
});
