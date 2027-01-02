import { describe, expect, it } from 'vitest';
import {
  SAMPLE_THEME_AR,
  SAMPLE_THEME_EN,
  SAMPLE_TRANSMITTAL_AR,
  SAMPLE_TRANSMITTAL_EN,
} from '../src/fixtures/transmittal.js';
import { type ComposeRequest, TemplateInputError, transmittalV2 } from '../src/index.js';
import { lintPage } from './lint.js';

const items = SAMPLE_TRANSMITTAL_EN.items.map(({ statusCode: _, ...item }) => item);
const arabicItems = SAMPLE_TRANSMITTAL_AR.items.map(({ statusCode: _, ...item }) => item);
const english: ComposeRequest = {
  data: {
    ...SAMPLE_TRANSMITTAL_EN,
    items,
    alsoTo: ['Second Contractor L.L.C.'],
    purposes: ['for_record'],
  },
  theme: SAMPLE_THEME_EN,
  locale: 'en',
};
const arabic: ComposeRequest = {
  data: {
    ...SAMPLE_TRANSMITTAL_AR,
    items: arabicItems,
    alsoTo: ['المقاول الثاني ذ.م.م'],
    purposes: ['for_record'],
  },
  theme: SAMPLE_THEME_AR,
  locale: 'ar',
};

const withData = (patch: object): ComposeRequest => ({
  ...english,
  data: { ...(english.data as object), ...patch },
});

function issuesOf(request: ComposeRequest): string[] {
  try {
    transmittalV2.compose(request);
  } catch (error) {
    if (error instanceof TemplateInputError) return error.issues.map((issue) => issue.path);
    throw error;
  }
  return [];
}

describe('transmittal v2', () => {
  it.each([
    ['en', english],
    ['ar', arabic],
  ])('matches_the_golden_page_in_%s_and_passes_the_lint', async (locale, request) => {
    const bundle = transmittalV2.compose(request);

    expect(lintPage(bundle.indexHtml)).toEqual([]);
    await expect(bundle.indexHtml).toMatchFileSnapshot(`golden/transmittal-v2.${locale}.html.snap`);
  });

  it('ticks_for_record_and_names_the_further_companies', () => {
    const { indexHtml } = transmittalV2.compose(english);

    expect(indexHtml).toContain('class="checked" data-purpose="for_record"');
    expect(indexHtml).toContain('<dt>Also to</dt><dd><span><bdi>Second Contractor L.L.C.</bdi>');
  });

  it('keeps_the_checks_on_dates_and_refuses_review_codes_and_other_fields', () => {
    expect(issuesOf(withData({ responseRequiredBy: '2026-01-01' }))).toEqual([
      'data.responseRequiredBy',
    ]);
    expect(issuesOf(withData({ items: SAMPLE_TRANSMITTAL_EN.items }))).toContain(
      'data.items.0.statusCode',
    );
    expect(issuesOf(withData({ amount: 5 }))).not.toEqual([]);
  });
});
