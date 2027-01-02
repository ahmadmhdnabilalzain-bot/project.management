import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/errors';
import { answerErrors, definitionOf, fieldKey, resolve, sendable } from './model';

const text = (en: string) => ({ en, ar: en });

const DOCUMENT = {
  schema: 1,
  key: 'test.conditional',
  title: text('Conditional'),
  kind: 'checklist',
  bind: { mode: 'standalone' },
  audience: { parties: ['contractor'] },
  sections: [
    {
      key: 'main',
      title: text('Main'),
      fields: [
        { key: 'kind', type: 'text', label: text('Kind'), maxLength: 20 },
        {
          key: 'other',
          type: 'text',
          label: text('Which'),
          maxLength: 20,
          visibleWhen: "kind == 'other'",
        },
      ],
    },
    {
      key: 'items',
      title: text('Items'),
      repeat: { min: 0, max: 5 },
      fields: [
        { key: 'item_kind', type: 'text', label: text('Kind'), maxLength: 20 },
        {
          key: 'item_other',
          type: 'text',
          label: text('Which'),
          maxLength: 20,
          visibleWhen: "item_kind == 'other'",
        },
      ],
    },
  ],
};

describe('what is sent of a draft', () => {
  it('leaves_out_answers_to_fields_the_form_now_hides', () => {
    // Typed while "other" was chosen, then the choice was changed.
    const values = {
      kind: 'crane',
      other: 'typed before',
      items: [
        {
          rowId: '0190c7a1-0000-7000-8000-00000000000a',
          item_kind: 'hoist',
          item_other: 'typed before',
        },
      ],
    };
    const resolution = resolve('v1', DOCUMENT, values);
    expect(sendable(definitionOf(DOCUMENT), values, resolution)).toEqual({
      kind: 'crane',
      items: [{ rowId: '0190c7a1-0000-7000-8000-00000000000a', item_kind: 'hoist' }],
    });
  });
});

describe('a refusal of one answer in one row', () => {
  it('is_kept_under_the_name_of_that_row_and_field', () => {
    const rowId = '0190c7a1-0000-7000-8000-00000000000a';
    const section = definitionOf(DOCUMENT).sections[1];
    const field = section?.fields[0];
    if (!section || !field) throw new Error('the test form has a repeating section');
    const refusal = new ApiError({
      code: 'VALIDATION_FAILED',
      message: 'x',
      operation: 'saveFormValues',
      status: 422,
      problem: {
        errors: [
          { path: `values.items.${rowId}.item_kind`, message: 'FIELD_REQUIRED' },
          { path: 'reason', message: 'FIELD_REQUIRED' },
        ],
      } as never,
    });

    expect([...answerErrors(refusal)]).toEqual([
      [fieldKey(section, field, { rowId }), 'FIELD_REQUIRED'],
    ]);
  });
});
