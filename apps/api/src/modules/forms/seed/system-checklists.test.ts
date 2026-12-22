import { describe, expect, it } from 'vitest';
import { MoneyGuard } from '../../../platform/money-guard/money-guard.service.js';
import { checkDefinition } from '../check-definition.js';
import { parseDraftDocument } from '../draft-document.js';
import { templateTexts } from '../template-text.js';
import { SYSTEM_CHECKLISTS } from './system-checklists.js';

// The seeder writes what ships with the product, so each document passes every check a person's
// draft passes, before it reaches a client's installation.

const guard = new MoneyGuard({ warn: () => undefined });

/** Every `title` and `label` anywhere in a document: what a person reads on the form. */
function titlesAndLabels(value: unknown): unknown[] {
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([name, child]: [string, unknown]) =>
    name === 'title' || name === 'label' ? [child] : titlesAndLabels(child),
  );
}

describe.each(SYSTEM_CHECKLISTS.map((document) => [document.key, document] as const))(
  'the shipped checklist %s',
  (_key, document) => {
    it('would be accepted as a draft and published', () => {
      expect(() => checkDefinition(parseDraftDocument(document), [])).not.toThrow();
    });

    it('gives every title and label in English and in Arabic', () => {
      const shown = titlesAndLabels(document);

      // The document itself, its three sections, and at least the six checks of a list.
      expect(shown.length).toBeGreaterThan(9);
      for (const value of shown) {
        expect(value).toEqual({
          en: expect.stringMatching(/^[^\u0600-\u06FF]+$/) as string,
          ar: expect.stringMatching(/[\u0600-\u06FF]/) as string,
        });
      }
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
