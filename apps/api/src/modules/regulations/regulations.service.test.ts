import { buildKnowledge, createCodeCorpus } from '@pm/regulations';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ProjectEmirateSource } from './project-emirate.js';
import { NOT_IN_REFERENCE_MESSAGE, RegulationsService } from './regulations.service.js';

const folder = new URL('../../../../../docs/product/source/regulations/', import.meta.url);
const corpus = createCodeCorpus(
  buildKnowledge((name) => readFileSync(new URL(name, folder), 'utf8')),
);
class InDubai extends ProjectEmirateSource {
  override emirateOf(): Promise<'dubai'> {
    return Promise.resolve('dubai');
  }
}
const service = new RegulationsService(corpus, new InDubai());

describe('the reference of a project whose emirate is known', () => {
  it('searches_that_emirate_and_the_federal_rules', async () => {
    const found = await service.search('t', 'p', { q: 'boundary wall height' });
    expect(found).toMatchObject({ outcome: 'found', emirates: ['dubai'], projectEmirate: 'dubai' });
    expect(found.data.map((entry) => entry.id)).toContain('DXB-DBC-018');
    expect(found.data.every((entry) => !entry.otherEmirate)).toBe(true);
  });

  it('says_that_an_entry_of_another_emirate_is_one', async () => {
    await expect(service.entry('t', 'p', 'AUH-VIL-001')).resolves.toMatchObject({
      otherEmirate: true,
    });
    await expect(service.entry('t', 'p', 'DXB-DBC-999')).resolves.toBeUndefined();
  });

  it('never_says_that_no_rule_exists', async () => {
    const found = await service.search('t', 'p', { q: 'zorbing unicorns' });
    expect(found.message).toEqual(NOT_IN_REFERENCE_MESSAGE);
    expect(found.data).toEqual([]);
  });

  it('speaks_arabic_as_well_as_english', async () => {
    const found = await service.search('t', 'p', { q: 'zorbing unicorns' });
    expect(found.message.ar).toContain('لا يعني');
    await expect(service.entry('t', 'p', 'AUH-VIL-001')).resolves.toMatchObject({
      notices: expect.arrayContaining([
        expect.objectContaining({ en: expect.stringContaining('another emirate') as string }),
      ]) as unknown,
    });
  });
});

describe('the reference of a project without an emirate', () => {
  it('says_that_the_emirate_is_missing_and_searches_the_federal_rules', async () => {
    const found = await new RegulationsService(corpus, new ProjectEmirateSource()).search(
      't',
      'p',
      {
        q: 'boundary wall height',
      },
    );
    expect(found).toMatchObject({ projectEmirate: null, emirates: [] });
    expect(found.message.en).toContain('emirate of this project is not recorded');
    expect(found.message.ar).toContain('الإمارة');
  });

  it('never_calls_a_rule_of_an_emirate_another_emirate_and_asks_to_confirm', async () => {
    const service = new RegulationsService(corpus, new ProjectEmirateSource());
    const found = await service.search('t', 'p', { q: 'boundary wall height', emirate: 'dubai' });
    const dubai = await service.entry('t', 'p', 'DXB-DBC-018');
    for (const entry of [dubai, ...found.data.filter((e) => e.jurisdiction !== 'federal')]) {
      expect(entry?.otherEmirate).toBe(false);
      expect(entry?.notices).toContainEqual({
        en: "The project's emirate is not recorded; confirm that these rules apply.",
        ar: 'إمارة المشروع غير مسجلة، يرجى التأكد من أن هذه القواعد تنطبق.',
      });
      expect(JSON.stringify(entry?.notices)).not.toContain('another emirate');
    }
    const federal = await service.entry('t', 'p', 'FED-FIRE-002');
    expect(federal?.notices).toEqual([]);
  });
});
