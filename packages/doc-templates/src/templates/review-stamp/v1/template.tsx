import { DEFAULT_REVIEW_LETTERS } from '../../../core/review-codes.js';
import { defineTemplate } from '../../../core/template.js';
import { REVIEW_STAMP_MESSAGES } from './messages.js';
import { reviewStampSchema } from './schema.js';
import { reviewStampCss } from './styles.js';

const direction = { en: 'ltr', ar: 'rtl' } as const;
const HASH_LINE = 32;

/**
 * The review stamp of a decision, version 1 (design 02 §2.4.4a): one transparent page the size of
 * the sheet it is laid over, with the stamp in its bottom right corner. It signs nothing and says
 * so. A published version never changes: a fix is v2 (ADR-0017 D5).
 */
export const reviewStampV1 = defineTemplate({
  manifest: {
    id: 'review-stamp',
    version: 1,
    locales: ['en', 'ar'],
    overlay: true,
    // The real size comes with the data: the sheet the stamp lies on.
    page: { size: 'A4', orientation: 'portrait', bottomMarginMm: 0 },
    archivalProfile: 'plain',
    audience: 'record',
    commercialScope: 'none',
    maxSensitivity: 'S2',
  },
  schema: reviewStampSchema,
  title: ({ data }) => `Review stamp ${data.reference}`,
  layout: ({ data, locale, digits }) => ({
    footer: { locale, digits, reference: data.reference, pageLabel: '', ofLabel: '' },
    tableRowKeys: [],
    estimatedPages: 1,
  }),
  images: (data) => ({ 'seal.png': data.seal }),
  body: ({ data, locale, format }) => {
    const t = REVIEW_STAMP_MESSAGES[locale];
    const { outcome, chain } = data;
    const stopped = outcome === 'revise_and_resubmit' || outcome === 'rejected';
    return (
      <html lang={locale} dir={direction[locale]}>
        <head>
          <meta charSet="utf-8" />
          <title>{`Review stamp ${data.reference}`}</title>
          {/* Static CSS and numbers the schema bounds. */}
          <style dangerouslySetInnerHTML={{ __html: reviewStampCss(data.page, outcome) }} />
        </head>
        <body>
          <div className="stamp">
            <div className="frame">
              <div className="verdict">
                <p className="letter">
                  <bdi dir="ltr">{DEFAULT_REVIEW_LETTERS[outcome]}</bdi>
                </p>
                <div>
                  <p className="label">{t.labels[outcome]}</p>
                  <p className="condition">
                    {chain.complete || stopped ? (
                      t.conditions[outcome]
                    ) : (
                      <>
                        {t.awaiting} <bdi>{chain.awaiting}</bdi>
                      </>
                    )}
                  </p>
                </div>
              </div>
              <div className="by">
                <div>
                  <p className="caption">{t.reviewedBy}</p>
                  <p className="organisation">
                    <bdi>{data.organisation}</bdi>
                  </p>
                  <p>
                    <bdi>{data.reviewerName}</bdi> · <bdi>{data.reviewerPosition}</bdi>
                  </p>
                  <p>
                    {format.date(data.reviewedOn)} · <bdi dir="ltr">{data.reviewedAt}</bdi>{' '}
                    {t.timeZone}
                  </p>
                </div>
                {data.seal === undefined ? null : <img className="seal" src="seal.png" alt="" />}
              </div>
              <p className="record">
                <span>
                  {t.reference} <bdi dir="ltr">{data.reference}</bdi>
                </span>
                <span>
                  {t.revision} <bdi dir="ltr">{data.revision}</bdi>
                </span>
              </p>
              <div className="hash">
                <p className="caption">{t.fingerprint}</p>
                <p className="digits" dir="ltr">
                  {data.sourceSha256.slice(0, HASH_LINE)}
                </p>
                <p className="digits" dir="ltr">
                  {data.sourceSha256.slice(HASH_LINE)}
                </p>
              </div>
              <p className="unsigned">{t.unsigned}</p>
            </div>
          </div>
        </body>
      </html>
    );
  },
});
