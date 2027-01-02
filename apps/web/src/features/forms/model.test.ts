import { describe, expect, it } from 'vitest';
import { definitionOf, resolve, sendable } from './model';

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
