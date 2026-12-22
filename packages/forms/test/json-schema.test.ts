import { describe, expect, it } from 'vitest';
import { answersJsonSchema, compileForm } from '../src/index.js';
import { loadFixture } from './support.js';

describe('answersJsonSchema', () => {
  it('names_the_options_still_offered_and_the_most_items_of_a_list', () => {
    const compiled = compileForm(loadFixture('valid-all-types.json'));
    expect(answersJsonSchema(compiled)).toMatchObject({
      properties: {
        risk_level: { type: 'string', enum: expect.any(Array) as unknown },
        hazard_types: {
          maxItems: expect.any(Number) as unknown,
          items: { enum: expect.any(Array) as unknown },
        },
        evidence: { maxItems: expect.any(Number) as unknown },
      },
    });
  });

  it('describes_every_answered_field_of_every_field_type', () => {
    const compiled = compileForm(loadFixture('valid-all-types.json'));
    expect(answersJsonSchema(compiled)).toMatchSnapshot();
  });
});
