import { describe, expect, it } from 'vitest';
import {
  type ComposeRequest,
  pageText,
  REVIEW_CODES,
  type ReviewStampData,
  reviewStampV1,
  stampScale,
  TemplateInputError,
} from '../src/index.js';
import { png } from './png.js';

const DATA: ReviewStampData = {
  outcome: 'approved_with_comments',
  organisation: 'Meridian Engineering Consultants',
  reviewerName: 'Sara Al Mansoori',
  reviewerPosition: 'Resident Engineer',
  reviewedOn: '2026-12-23',
  reviewedAt: '14:05',
  reference: 'DXB1-SUB-0042',
  revision: '1',
  sourceSha256: '9f2c4a7b1d8e3f506172839405a6b7c8d9e0f1a2b3c4d5e6f708192a3b4c5d6e',
  chain: { complete: true },
};

const compose = (patch: Partial<ReviewStampData> = {}, locale: ComposeRequest['locale'] = 'en') =>
  reviewStampV1.compose({
    data: { ...DATA, ...patch },
    theme: { organisation: 'Host' },
    locale,
  });
const textOf = (patch?: Partial<ReviewStampData>, locale?: ComposeRequest['locale']) =>
  pageText(compose(patch, locale).indexHtml);

describe('the review stamp', () => {
  it('is a transparent page as wide as the sheet and taller by the strip for the stamp', () => {
    const bundle = compose({ page: { widthPt: 3370, heightPt: 2384 } });
    const strip = bundle.stripHeightPt ?? 0;

    expect(bundle.overlay).toBe(true);
    expect(bundle.archivalProfile).toBe('plain');
    expect(strip).toBeGreaterThan(100);
    expect(bundle.indexHtml).toContain(`size:3370pt ${2384 + strip}pt`);
    expect(bundle.indexHtml).toContain('background:transparent');
  });

  it('says the code, the company, the reviewer, the time, the record and the fingerprint', () => {
    const text = textOf();

    for (const part of [
      'B',
      'Approved with comments',
      'Meridian Engineering Consultants',
      'Sara Al Mansoori',
      'Resident Engineer',
      '14:05',
      'GST',
      'DXB1-SUB-0042',
    ]) {
      expect(text).toContain(part);
    }
    expect(text.replaceAll(/\s/g, '')).toContain(DATA.sourceSha256);
  });

  it.each(REVIEW_CODES)('claims no signature it was not given (%s)', (outcome) => {
    expect(textOf({ outcome })).toContain('Not an electronic signature');
    expect(textOf({ outcome })).not.toContain('Signed electronically');
  });

  it.each(['en', 'ar'] as const)('says who signed, and when, once it was (%s)', (locale) => {
    const signature = {
      signerName: 'Sara Al Mansoori',
      signerPosition: 'Resident Engineer',
      signedOn: '2026-12-23',
      signedAt: '14:06',
      reference: '9f2c4a7b1d8e',
    };
    const text = textOf({ signature }, locale);

    expect(text).toContain(locale === 'en' ? 'Signed electronically by' : 'وُقّع');
    expect(text).toContain('14:06');
    expect(text).toContain('9f2c4a7b1d8e');
    expect(text).not.toContain(locale === 'en' ? 'Not an electronic' : 'ليس توقيعاً');
  });

  it('lists every code and marks the one decided', () => {
    const { indexHtml } = compose({ outcome: 'rejected' });

    for (const label of ['Approved', 'Approved with comments', 'Revise and resubmit']) {
      expect(pageText(indexHtml)).toContain(label);
    }
    expect(indexHtml.match(/code chosen/g)).toHaveLength(1);
    expect(indexHtml).toMatch(/code chosen"><p class="letter"><bdi dir="ltr">D</);
  });

  it.each(['approved', 'approved_with_comments'] as const)(
    'names who is still to approve and says nothing about proceeding (%s)',
    (outcome) => {
      const text = textOf({ outcome, chain: { complete: false, awaiting: 'Al Noor Development' } });

      expect(text).toContain('Still to be approved by');
      expect(text).toContain('Al Noor Development');
      expect(text).not.toContain('proceed');
    },
  );

  it.each(['revise_and_resubmit', 'rejected'] as const)(
    'says work must not proceed after %s',
    (outcome) => {
      expect(textOf({ outcome })).toContain('must not proceed');
    },
  );

  it('reads right to left in Arabic', () => {
    const bundle = compose({}, 'ar');

    expect(bundle.indexHtml).toContain('dir="rtl"');
    expect(pageText(bundle.indexHtml)).toContain('معتمد مع ملاحظات');
    expect(pageText(bundle.indexHtml)).toContain('ليس توقيعاً إلكترونياً');
  });

  it('draws the seal of a company that has one, and none otherwise', () => {
    const seal = new Uint8Array(png(120, 120));

    expect(compose({ seal }).assets).toEqual([{ name: 'seal.png', bytes: seal }]);
    expect(compose({ seal }).indexHtml).toContain('src="seal.png"');
    expect(compose().assets).toEqual([]);
  });

  it('refuses a fingerprint that is not a hash', () => {
    expect(() => compose({ sourceSha256: 'abc' })).toThrow(TemplateInputError);
  });

  it('asks for a taller strip when the names are long', () => {
    const long = compose({ organisation: 'Consultants '.repeat(13).trim() });

    expect(long.stripHeightPt).toBeGreaterThan(compose().stripHeightPt ?? 0);
  });

  it('grows with the sheet and never past its width', () => {
    expect(stampScale(595, 842)).toBe(1);
    expect(stampScale(2384, 3370)).toBeCloseTo(2, 1);
    expect(stampScale(14_400, 14_400)).toBe(2.4);
    // A narrow sheet: the stamp is drawn smaller to fit across it.
    expect(stampScale(420, 595)).toBeLessThan(1);
  });
});
