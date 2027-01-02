import { createHash } from 'node:crypto';
import { canonicalizeJson } from '@pm/contracts';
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

describe.each(SYSTEM_CHECKLISTS.map(({ document }) => [document.key, document] as const))(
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
    const keys = SYSTEM_CHECKLISTS.map(({ document }) => document.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  // The seeder publishes a change only under a higher seed version, so a document that changes
  // without one would reach no installation that already holds the form. When this fails, raise
  // that form's `seedVersion` and pin the new pair.
  it('change their seed version with their content', () => {
    const pinned = SYSTEM_CHECKLISTS.map(({ seedVersion, document }) => [
      document.key,
      seedVersion,
      createHash('sha256').update(canonicalizeJson(document)).digest('hex').slice(0, 16),
    ]);

    expect(pinned).toMatchInlineSnapshot(`
      [
        [
          "hse.housekeeping_weekly",
          2,
          "c59ed3099668087e",
        ],
        [
          "hse.scaffold_weekly",
          2,
          "c48f558448f9a5bb",
        ],
        [
          "hse.plant_prestart",
          2,
          "1a4ba0ad6f4df20d",
        ],
        [
          "consultant.site_inspection",
          1,
          "4e7e0c1099d4efec",
        ],
      ]
    `);
  });
});

describe('what a record says was inspected', () => {
  const details = (key: string) =>
    SYSTEM_CHECKLISTS.find(({ document }) => document.key === key)?.document.sections[0]?.fields;

  it('names the scaffold', () => {
    expect(details('hse.scaffold_weekly')).toContainEqual(
      expect.objectContaining({ key: 'scaffold_no', type: 'text', required: true }),
    );
  });

  it('names the plant and its type, and describes a type that is not listed', () => {
    expect(details('hse.plant_prestart')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'plant_no', type: 'text', required: true }),
        expect.objectContaining({
          key: 'plant_type',
          type: 'choice',
          required: true,
          options: expect.arrayContaining([expect.objectContaining({ key: 'other' })]) as unknown[],
        }),
        expect.objectContaining({
          key: 'plant_type_other',
          visibleWhen: "plant_type == 'other'",
          requiredWhen: "plant_type == 'other'",
        }),
      ]),
    );
  });
});
