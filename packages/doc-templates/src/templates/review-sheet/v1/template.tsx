import { pageFurnitureCss } from '../../../core/page-furniture.js';
import { defineTemplate } from '../../../core/template.js';
import { reviewSheetLayout, runningFooter } from './layout.js';
import { REVIEW_SHEET_MESSAGES } from './messages.js';
import { reviewSheetSchema } from './schema.js';
import { Closing, Comments, Documents, Facts, Masthead, Stamp } from './sections.js';
import { BOTTOM_MARGIN_MM, longNumberCss, reviewSheetCss, SIGNED_CSS } from './styles.js';

const direction = { en: 'ltr', ar: 'rtl' } as const;

/**
 * Submittal review sheet, version 1: the result of one review of one submittal revision. A
 * published version never changes: a fix is v2 (ADR-0017 D5).
 */
export const reviewSheetV1 = defineTemplate({
  manifest: {
    id: 'review-sheet',
    version: 1,
    locales: ['en', 'ar'],
    page: { size: 'A4', orientation: 'portrait', bottomMarginMm: BOTTOM_MARGIN_MM },
    archivalProfile: 'pdfa-2u',
    audience: 'record',
    commercialScope: 'none',
    maxSensitivity: 'S2',
  },
  schema: reviewSheetSchema,
  title: ({ data, locale }) =>
    `${REVIEW_SHEET_MESSAGES[locale].documentType} ${data.submittal.number}`,
  layout: reviewSheetLayout,
  images: (data) => ({ 'stamp.png': data.stamp.image }),
  body: (context) => {
    const props = { context, t: REVIEW_SHEET_MESSAGES[context.locale] };
    return (
      <html lang={context.locale} dir={direction[context.locale]}>
        <head>
          <meta charSet="utf-8" />
          <title>{`${props.t.documentType} ${context.data.submittal.number}`}</title>
          {/* Static CSS, one parsed colour, and footer text that `cssString` escapes. */}
          <style
            dangerouslySetInnerHTML={{
              __html: `${reviewSheetCss(context.theme.accent, context.data.review.outcome)}\n${pageFurnitureCss(runningFooter(context))}${longNumberCss(context.data.submittal.number, context.locale)}${context.data.signature === undefined ? '' : SIGNED_CSS}`,
            }}
          />
        </head>
        <body>
          <Masthead {...props} />
          <main>
            <Facts {...props} />
            <Documents {...props} />
            <Stamp {...props} />
            <Comments {...props} closing={<Closing {...props} />} />
          </main>
        </body>
      </html>
    );
  },
});
