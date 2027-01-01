import { createHash } from 'node:crypto';
import { canonicalizeJson } from '@pm/contracts';
import { formDefinitionSchema } from '@pm/forms';
import { describe, expect, it } from 'vitest';
import { MoneyGuard } from '../../platform/money-guard/money-guard.service.js';
import { checkDefinition } from './check-definition.js';
import { parseDraftDocument } from './draft-document.js';
import { disciplineChecklistKey, inspectionItems } from './inspection-form-checklists.js';
import { INSPECTION_CHECKLISTS } from './seed/inspection-checklists.js';
import { templateTexts } from './template-text.js';

const [{ seedVersion, document }] = INSPECTION_CHECKLISTS;
const items = () => inspectionItems(formDefinitionSchema.parse(document, { jitless: true }));

describe('the shipped work inspection checklist', () => {
  it('would be accepted as a draft and published', () => {
    expect(() => checkDefinition(parseDraftDocument(document), [])).not.toThrow();
  });

  it('asks three things that must be answered and one that may be', () => {
    expect(items().map(({ itemKey, mandatory }) => [itemKey, mandatory])).toEqual([
      ['approved_drawings', true],
      ['approved_materials', true],
      ['area_ready', true],
      ['remarks', false],
    ]);
  });

  it('asks in English and in Arabic, with no amount', () => {
    const guard = new MoneyGuard({ warn: () => undefined });
    for (const { textEn, textAr } of items()) {
      expect(textEn).toMatch(/^[^\u0600-\u06FF]+$/);
      expect(textAr).toMatch(/[\u0600-\u06FF]/);
    }
    for (const { text } of templateTexts(document)) expect(guard.scan(text).clean, text).toBe(true);
  });

  // A change reaches an installation only under a higher seed version.
  it('changes its seed version with its content', () => {
    const hash = createHash('sha256').update(canonicalizeJson(document)).digest('hex');
    expect([seedVersion, hash.slice(0, 12)]).toEqual([1, '7df6e3a766f4']);
  });
});

describe('the key of a discipline’s own list', () => {
  it('is written as a form key is', () => {
    expect(disciplineChecklistKey('CIVIL')).toBe('quality.wir.civil');
    expect(disciplineChecklistKey('MEP-HVAC')).toBe('quality.wir.mep_hvac');
  });
});
