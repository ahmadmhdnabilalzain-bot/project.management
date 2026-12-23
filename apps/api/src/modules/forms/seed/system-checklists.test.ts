import { describe, expect, it } from 'vitest';
import { MoneyGuard } from '../../../platform/money-guard/money-guard.service.js';
import { checkDefinition } from '../check-definition.js';
import { parseDraftDocument } from '../draft-document.js';
import { templateTexts } from '../template-text.js';
import { SYSTEM_CHECKLISTS } from './system-checklists.js';

// The seeder writes what ships with the product, so each document passes every check a person's
// draft passes, before it reaches a client's installation.

const guard = new MoneyGuard({ warn: () => undefined });

describe.each(SYSTEM_CHECKLISTS.map((document) => [document.key, document] as const))(
  'the shipped checklist %s',
  (_key, document) => {
    it('would be accepted as a draft and published', () => {
      expect(() => checkDefinition(parseDraftDocument(document), [])).not.toThrow();
    });

    it('reads as free of amounts', () => {
      for (const { text } of templateTexts(document))
        expect(guard.scan(text).clean, text).toBe(true);
    });
  },
);

describe('the shipped checklists', () => {
  it('have one key each', () => {
    const keys = SYSTEM_CHECKLISTS.map((document) => document.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
