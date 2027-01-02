import type { FormDefinition } from '@pm/forms';
import { describe, expect, it } from 'vitest';
import { eachAnswer } from './submission.answers.js';

const definition = {
  sections: [{ key: 'findings', repeat: {}, fields: [{ key: 'what', type: 'text' }] }],
} as unknown as FormDefinition;

describe('the answers of a repeating section', () => {
  it('passes over a row that is no object and reads the others', () => {
    const rows = [null, 7, { rowId: 'r1', what: 'A gap' }];

    expect(eachAnswer(definition, { findings: rows }).map(({ path }) => path)).toEqual([
      ['values', 'findings', 'r1', 'what'],
    ]);
  });
});
