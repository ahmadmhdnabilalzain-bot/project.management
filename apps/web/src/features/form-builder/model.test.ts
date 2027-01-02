import { formDefinitionSchema } from '@pm/forms';
import { describe, expect, it } from 'vitest';
import {
  addField,
  addOption,
  addSection,
  BUILDER_FIELD_TYPES,
  copyOf,
  editableDocument,
  moveField,
  moveSection,
  newDocument,
  removeField,
  removeSection,
  updateField,
  type EditableDocument,
} from './model';

const started = () => newDocument('safety', { en: 'Scaffold check', ar: 'فحص السقالة' });

const filled = (): EditableDocument => {
  let document = started();
  const section = document.sections[0]?.key ?? '';
  for (const type of BUILDER_FIELD_TYPES) document = addField(document, section, type);
  for (const field of document.sections[0]?.fields ?? []) {
    document = updateField(document, field.key, { label: { en: 'Line', ar: 'بند' } });
    if (field.type === 'choice') {
      const option = field.options?.[0]?.key ?? '';
      document = updateField(document, field.key, {
        options: [{ key: option, label: { en: 'One', ar: 'واحد' } }],
      });
    }
  }
  return {
    ...document,
    sections: document.sections.map((one) => ({ ...one, title: { en: 'Part', ar: 'جزء' } })),
  };
};

describe('the document the builder writes', () => {
  it('is_accepted_by_the_form_language_with_every_type_of_line', () => {
    const parsed = formDefinitionSchema.safeParse(filled());
    expect(parsed.error?.issues).toBeUndefined();
  });

  it('gives_every_part_line_and_choice_its_own_key', () => {
    let document = addSection(filled());
    const second = document.sections[1]?.key ?? '';
    document = addField(document, second, 'choice');
    const choice = document.sections[1]?.fields[0]?.key ?? '';
    document = addOption(document, choice);
    const keys = document.sections.flatMap((section) => [
      section.key,
      ...section.fields.flatMap((field) => [
        field.key,
        ...(field.options ?? []).map((option) => option.key),
      ]),
    ]);
    expect(new Set(keys).size).toBe(keys.length);
    expect(newDocument('safety', { en: 'a', ar: 'b' }).key).not.toBe(started().key);
  });

  it('moves_and_removes_parts_and_lines_without_touching_the_rest', () => {
    const document = addSection(filled());
    const [first, second] = document.sections.map((section) => section.key);
    expect(moveSection(document, second ?? '', -1).sections.map((one) => one.key)).toEqual([
      second,
      first,
    ]);
    expect(moveSection(document, first ?? '', -1)).toEqual(document);
    const lines = document.sections[0]?.fields.map((field) => field.key) ?? [];
    const moved = moveField(document, lines[1] ?? '', -1);
    expect(moved.sections[0]?.fields[0]?.key).toBe(lines[1]);
    expect(removeField(document, lines[0] ?? '').sections[0]?.fields).toHaveLength(
      lines.length - 1,
    );
    expect(removeSection(document, second ?? '').sections).toHaveLength(1);
  });

  it('is_not_edited_when_it_holds_what_the_builder_cannot_show', () => {
    const document = filled();
    expect(editableDocument(document)).toEqual(document);
    const [section] = document.sections;
    const withSection = (extra: object) => ({
      ...document,
      sections: [{ ...section, ...extra }],
    });
    expect(editableDocument(withSection({ visibleWhen: 'a' }))).toBeNull();
    expect(editableDocument(withSection({ repeat: { min: 1, max: 2 } }))).toBeNull();
    expect(editableDocument(withSection({ fields: [{ key: 'x', type: 'computed' }] }))).toBeNull();
    const first = section?.fields[0];
    expect(editableDocument(withSection({ fields: [{ ...first, requiredWhen: 'a' }] }))).toBeNull();
    expect(editableDocument({ key: 'form.x', kind: 'safety' })).toBeNull();
    expect(editableDocument({ ...document, bind: { mode: 'embedded' } })).toBeNull();
  });

  it('copies_a_shipped_form_under_a_new_key_without_changing_its_lines', () => {
    const shipped = { ...filled(), key: 'hse.housekeeping_weekly' };
    const copy = copyOf(shipped);
    expect(copy.key).not.toBe(shipped.key);
    expect(copy.sections).toEqual(shipped.sections);
  });
});
