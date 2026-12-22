import { pageFurnitureCss } from '../../../core/page-furniture.js';
import { defineTemplate } from '../../../core/template.js';
import { TRANSMITTAL_MESSAGES } from './messages.js';
import { transmittalSchema } from './schema.js';
import { Facts, Items, Masthead, Parties, Purposes, Signatures } from './sections.js';
import { BOTTOM_MARGIN_MM, transmittalCss } from './styles.js';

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
    page: { size: 'A4', orientation: 'portrait', bottomMarginMm: BOTTOM_MARGIN_MM },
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
          {/* Static CSS, one parsed colour, and footer text that `cssString` escapes. */}
          <style
            dangerouslySetInnerHTML={{
              __html: `${transmittalCss(context.theme.accent)}\n${pageFurnitureCss({
                locale: context.locale,
                digits: context.digits,
                reference: `${context.data.project.code} · ${context.data.transmittalNumber}`,
                pageLabel: props.t.page,
                ofLabel: props.t.pageOf,
              })}`,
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
});
