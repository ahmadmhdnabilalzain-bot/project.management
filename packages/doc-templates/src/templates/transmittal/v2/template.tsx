import { pageFurnitureCss } from '../../../core/page-furniture.js';
import { defineTemplate } from '../../../core/template.js';
import { TRANSMITTAL_MESSAGES } from '../v1/messages.js';
import { runningFooter, transmittalLayout } from '../v1/layout.js';
import { Facts, Items, Masthead, Parties, Signatures } from '../v1/sections.js';
import { BOTTOM_MARGIN_MM, transmittalCss } from '../v1/styles.js';
import { transmittalSchemaV2 } from './schema.js';
import { AlsoTo, asVersionOne, Purposes } from './sections.js';

const direction = { en: 'ltr', ar: 'rtl' } as const;

/**
 * Document transmittal sheet, version 2 (`schema.ts` says what it adds). A published version never
 * changes: a fix is a new version (ADR-0017 D5).
 */
export const transmittalV2 = defineTemplate({
  manifest: {
    id: 'transmittal',
    version: 2,
    locales: ['en', 'ar'],
    page: { size: 'A4', orientation: 'portrait', bottomMarginMm: BOTTOM_MARGIN_MM },
    archivalProfile: 'pdfa-2u',
    audience: 'record',
    commercialScope: 'none',
    maxSensitivity: 'S2',
  },
  schema: transmittalSchemaV2,
  title: ({ data, locale }) =>
    `${TRANSMITTAL_MESSAGES[locale].documentType} ${data.transmittalNumber}`,
  layout: (context) => transmittalLayout(asVersionOne(context)),
  body: (context) => {
    const props = { context: asVersionOne(context), t: TRANSMITTAL_MESSAGES[context.locale] };
    return (
      <html lang={context.locale} dir={direction[context.locale]}>
        <head>
          <meta charSet="utf-8" />
          <title>{`${props.t.documentType} ${context.data.transmittalNumber}`}</title>
          {/* Static CSS, one parsed colour, and footer text that `cssString` escapes. */}
          <style
            dangerouslySetInnerHTML={{
              __html: `${transmittalCss(context.theme.accent)}\n${pageFurnitureCss(runningFooter(asVersionOne(context)))}`,
            }}
          />
        </head>
        <body>
          <Masthead {...props} />
          <main>
            <Parties {...props} />
            <AlsoTo context={context} />
            <Facts {...props} />
            <Purposes context={context} />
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
