import { pageFurnitureCss } from '../../../core/page-furniture.js';
import { defineTemplate, type RenderContext } from '../../../core/template.js';
import type { RunningFooter } from '../../../core/types.js';
import { Words } from '../../../core/words.js';
import { TABLE_EXPORT_MESSAGES } from './messages.js';
import { type TableExportModel, tableExportSchema } from './schema.js';
import { BOTTOM_MARGIN_MM, tableExportCss } from './styles.js';

const direction = { en: 'ltr', ar: 'rtl' } as const;
/** Rows of one line that fit a page, less than the truth: wrapped rows take more. */
const ROWS_PER_PAGE = 24;

const footerOf = ({ locale, digits, data }: RenderContext<TableExportModel>): RunningFooter => ({
  locale,
  digits,
  reference: data.generatedOn,
  pageLabel: TABLE_EXPORT_MESSAGES[locale].page,
  ofLabel: TABLE_EXPORT_MESSAGES[locale].of,
});

/**
 * A list as a table, version 1: a working export of the person who asked, not a controlled record
 * (ADR-0017 D3). A published version never changes: a fix is v2.
 */
export const tableExportV1 = defineTemplate({
  manifest: {
    id: 'table-export',
    version: 1,
    locales: ['en', 'ar'],
    page: { size: 'A4', orientation: 'portrait', bottomMarginMm: BOTTOM_MARGIN_MM },
    archivalProfile: 'plain',
    audience: 'requester',
    commercialScope: 'none',
    maxSensitivity: 'S2',
  },
  schema: tableExportSchema,
  title: ({ data }) => data.title,
  layout: (context) => ({
    footer: footerOf(context),
    tableRowKeys: [],
    estimatedPages: Math.max(1, Math.ceil(context.data.rows.length / ROWS_PER_PAGE)),
  }),
  body: (context) => {
    const { data, format, locale } = context;
    const t = TABLE_EXPORT_MESSAGES[locale];
    return (
      <html lang={locale} dir={direction[locale]}>
        <head>
          <meta charSet="utf-8" />
          <title>{data.title}</title>
          {/* Static CSS, one parsed colour, and footer text that `cssString` escapes. */}
          <style
            dangerouslySetInnerHTML={{
              __html: `${tableExportCss(context.theme.accent)}\n${pageFurnitureCss(footerOf(context))}`,
            }}
          />
        </head>
        <body>
          <header>
            <h1>
              <bdi>{data.title}</bdi>
            </h1>
            <p>
              <bdi>{data.projectName}</bdi>
            </p>
            <p>
              {t.generatedOn} {format.date(data.generatedOn)} · {t.generatedBy}{' '}
              <bdi>{data.generatedBy}</bdi>
            </p>
          </header>
          <main>
            {data.rows.length === 0 ? (
              <p className="count">{t.none}</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    {data.columns.map((column, i) => (
                      <th key={i} scope="col">
                        {column.header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row, i) => (
                    <tr key={i}>
                      {row.map((value, column) => {
                        const kind = data.columns[column]?.kind;
                        return (
                          <td key={column} className={kind === 'text' ? undefined : 'tight'}>
                            {value === null ? (
                              '–'
                            ) : kind === 'date' ? (
                              format.date(value)
                            ) : kind === 'integer' ? (
                              format.integer(Number(value))
                            ) : kind === 'token' ? (
                              <bdi dir="ltr">{value}</bdi>
                            ) : (
                              <Words locale={locale}>{value}</Words>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="count">
              {t.rows}: {format.integer(data.rows.length)}
            </p>
          </main>
        </body>
      </html>
    );
  },
});
