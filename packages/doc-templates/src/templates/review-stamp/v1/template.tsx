import { DEFAULT_REVIEW_LETTERS, REVIEW_CODES } from '../../../core/review-codes.js';
import { defineTemplate } from '../../../core/template.js';
import type { DocumentLocale } from '../../../core/types.js';
import { REVIEW_STAMP_MESSAGES } from './messages.js';
import { type ReviewStampModel, reviewStampSchema } from './schema.js';
import { reviewStampCss, stampStripHeight } from './styles.js';

const direction = { en: 'ltr', ar: 'rtl' } as const;
/** The fingerprint in even lines that fit the column. */
const HASH_LINES = /.{16}/g;

/** An approval that leaves another open: a return or a rejection ends the round. */
const isOpen = ({ outcome, chain }: ReviewStampModel): boolean =>
  !chain.complete && (outcome === 'approved' || outcome === 'approved_with_comments');
/** Only a code that returns the submittal has a date to send it again. */
const resubmitByOf = ({ outcome, resubmitBy }: ReviewStampModel): string | undefined =>
  outcome === 'revise_and_resubmit' || outcome === 'rejected' ? resubmitBy : undefined;
const awaitedBy = ({ chain }: ReviewStampModel): string => (chain.complete ? '' : chain.awaiting);

function stripOf(data: ReviewStampModel, locale: DocumentLocale): number {
  const t = REVIEW_STAMP_MESSAGES[locale];
  const { signature } = data;
  return stampStripHeight(data.page, {
    condition: isOpen(data) ? `${t.awaiting} ${awaitedBy(data)}` : t.conditions[data.outcome],
    organisation: data.organisation,
    dated: resubmitByOf(data) !== undefined,
    reviewer: `${data.reviewerName} · ${data.reviewerPosition}`,
    reference: `${t.reference} ${data.reference}`,
    statement:
      signature === undefined
        ? t.unsigned
        : `${t.signed.by} ${signature.signerName}, ${signature.signerPosition}, ` +
          `00 September 0000 00:00 ${t.timeZone}. ` +
          `${t.signed.kept} ${t.signed.code} ${signature.reference}`,
    disclaimer: t.disclaimer,
    sealed: data.seal !== undefined,
  });
}

/**
 * The review stamp of a decision, version 1 (design 02 §2.4.4a): one transparent page as wide as
 * the sheet it goes with and taller by a strip, with the stamp in that strip. It covers nothing
 * drawn (RULINGS §32). It signs nothing and says so. A published version never changes: a fix is v2 (ADR-0017 D5).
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
    stripHeightPt: stripOf(data, locale),
    tableRowKeys: [],
    estimatedPages: 1,
  }),
  images: (data) => ({ 'seal.png': data.seal }),
  body: ({ data, locale, format }) => {
    const t = REVIEW_STAMP_MESSAGES[locale];
    const { outcome } = data;
    const resubmitBy = resubmitByOf(data);
    return (
      <html lang={locale} dir={direction[locale]}>
        <head>
          <meta charSet="utf-8" />
          <title>{`Review stamp ${data.reference}`}</title>
          {/* Static CSS and numbers the schema bounds. */}
          <style
            dangerouslySetInnerHTML={{
              __html: reviewStampCss(data.page, stripOf(data, locale), outcome),
            }}
          />
        </head>
        <body>
          <div className="strip">
            <div className="stamp">
              <div className="head">
                <p className="title">{t.title}</p>
                <p className="organisation">
                  <bdi>{data.organisation}</bdi>
                </p>
              </div>
              <div className="frame">
                <div className="codes">
                  {REVIEW_CODES.map((code) => (
                    <div key={code} className={code === outcome ? 'code chosen' : 'code'}>
                      <p className="letter">
                        <bdi dir="ltr">{DEFAULT_REVIEW_LETTERS[code]}</bdi>
                      </p>
                      <p className="label">{t.labels[code]}</p>
                    </div>
                  ))}
                </div>
                <div className="by">
                  <p className="condition">
                    {isOpen(data) ? (
                      <>
                        {t.awaiting} <bdi>{awaitedBy(data)}</bdi>
                      </>
                    ) : (
                      t.conditions[outcome]
                    )}
                  </p>
                  {resubmitBy === undefined ? null : (
                    <p className="again">
                      {t.sendAgainBy} <strong>{format.longDate(resubmitBy)}</strong>
                    </p>
                  )}
                  <div className="who">
                    <div>
                      <p className="caption">{t.reviewedBy}</p>
                      <p className="name">
                        <bdi>{data.reviewerName}</bdi>
                      </p>
                      <p>
                        <bdi>{data.reviewerPosition}</bdi>
                      </p>
                      <p>
                        {format.date(data.reviewedOn)} · <bdi dir="ltr">{data.reviewedAt}</bdi>{' '}
                        {t.timeZone}
                      </p>
                    </div>
                    {data.seal === undefined ? null : (
                      <img className="seal" src="seal.png" alt="" />
                    )}
                  </div>
                </div>
                <div className="about">
                  <p className="record">
                    {t.reference} <bdi dir="ltr">{data.reference}</bdi>
                  </p>
                  <p className="record">
                    {t.revision} <bdi dir="ltr">{data.revision}</bdi>
                  </p>
                  <p className="caption">{t.fingerprint}</p>
                  {data.sourceSha256.match(HASH_LINES)?.map((part, index) => (
                    <p key={index} className="digits" dir="ltr">
                      {part}
                    </p>
                  ))}
                </div>
              </div>
              <div className="foot">
                <p className={data.signature === undefined ? 'unsigned' : 'signed'}>
                  {data.signature === undefined ? (
                    t.unsigned
                  ) : (
                    <>
                      {t.signed.by} <bdi>{data.signature.signerName}</bdi>,{' '}
                      <bdi>{data.signature.signerPosition}</bdi>,{' '}
                      {format.date(data.signature.signedOn)}{' '}
                      <bdi dir="ltr">{data.signature.signedAt}</bdi> {t.timeZone}. {t.signed.kept}{' '}
                      {t.signed.code} <bdi dir="ltr">{data.signature.reference}</bdi>
                    </>
                  )}
                </p>
                <p className="caption">{t.disclaimer}</p>
              </div>
            </div>
          </div>
        </body>
      </html>
    );
  },
});
