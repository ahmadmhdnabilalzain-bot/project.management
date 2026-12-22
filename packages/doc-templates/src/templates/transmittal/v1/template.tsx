import { defineTemplate } from '../../../core/template.js';
import { TRANSMITTAL_MESSAGES } from './messages.js';
import { transmittalSchema } from './schema.js';
import { Facts, Items, Masthead, Parties, Purposes, Signatures, Token } from './sections.js';
import { FOOTER_CSS, transmittalCss } from './styles.js';

const direction = { en: 'ltr', ar: 'rtl' } as const;

/**
 * Document transmittal sheet, version 1. A published version never changes: a fix is v2
 * (ADR-0017 D5).
 */
export const transmittalV1 = defineTemplate({
  manifest: {
    id: 'transmittal',
    version: 1,
    locales: ['en', 'ar'],
    page: { size: 'A4', orientation: 'portrait' },
    archivalProfile: 'pdfa-2u',
    audience: 'record',
    commercialScope: 'none',
    maxSensitivity: 'S2',
  },
  schema: transmittalSchema,
  title: ({ data, locale }) =>
    `${TRANSMITTAL_MESSAGES[locale].documentType} ${data.transmittalNumber}`,
  body: (context) => {
    const props = { context, t: TRANSMITTAL_MESSAGES[context.locale] };
    return (
      <html lang={context.locale} dir={direction[context.locale]}>
        <head>
          <meta charSet="utf-8" />
          <title>{`${props.t.documentType} ${context.data.transmittalNumber}`}</title>
          {/* Static CSS plus one parsed colour: no input text can reach it. */}
          <style
            dangerouslySetInnerHTML={{
              __html: transmittalCss(context.locale, context.theme.accent),
            }}
          />
        </head>
        <body>
          <Masthead {...props} />
          <main>
            <Parties {...props} />
            <Facts {...props} />
            <Purposes {...props} />
            <Items {...props} />
            {context.data.remarks === undefined ? null : (
              <section className="remarks">
                <h2>{props.t.remarks}</h2>
                <p dir="auto">{context.data.remarks}</p>
              </section>
            )}
            <Signatures {...props} />
          </main>
        </body>
      </html>
    );
  },
  footer: ({ data, locale }) => {
    const t = TRANSMITTAL_MESSAGES[locale];
    return (
      <html lang={locale} dir={direction[locale]}>
        <head>
          <meta charSet="utf-8" />
          <style dangerouslySetInnerHTML={{ __html: FOOTER_CSS }} />
        </head>
        <body>
          <div className="furniture">
            <span>
              <Token>{data.project.code}</Token> · <Token>{data.transmittalNumber}</Token>
            </span>
            <span>
              {t.page} <span className="pageNumber" /> {t.pageOf} <span className="totalPages" />
            </span>
          </div>
        </body>
      </html>
    );
  },
});
