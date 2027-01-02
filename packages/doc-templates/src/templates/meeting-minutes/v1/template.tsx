import { pageFurnitureCss } from '../../../core/page-furniture.js';
import { defineTemplate, type RenderContext } from '../../../core/template.js';
import type { DocumentLocale, RunningFooter } from '../../../core/types.js';
import { Words } from '../../../core/words.js';
import { MINUTES_MESSAGES, type MinutesMessageKey } from './messages.js';
import { type MeetingMinutesModel, meetingMinutesSchema } from './schema.js';
import { BOTTOM_MARGIN_MM, meetingMinutesCss } from './styles.js';

const direction = { en: 'ltr', ar: 'rtl' } as const;
const otherOf = (locale: DocumentLocale): DocumentLocale => (locale === 'en' ? 'ar' : 'en');
/** Items of a few lines that fit a page; longer ones take more, and the renderer counts. */
const ITEMS_PER_PAGE = 10;
const ATTENDEES_PER_PAGE = 30;

const footerOf = ({ locale, digits, data }: RenderContext<MeetingMinutesModel>): RunningFooter => ({
  locale,
  digits,
  reference: data.reference,
  pageLabel: MINUTES_MESSAGES[locale].page,
  ofLabel: MINUTES_MESSAGES[locale].of,
});

/** A label in the page's language, followed by the same in the other. */
function Both({ locale, of }: { locale: DocumentLocale; of: MinutesMessageKey }) {
  const other = otherOf(locale);
  return (
    <>
      {MINUTES_MESSAGES[locale][of]}{' '}
      <bdi lang={other} dir={direction[other]} className="other">
        {MINUTES_MESSAGES[other][of]}
      </bdi>
    </>
  );
}

/** "Decision by the consultant" stays one phrase in each language. */
function DecisionBy({ locale, party }: { locale: DocumentLocale; party: MinutesMessageKey }) {
  const other = otherOf(locale);
  const phrase = (of: DocumentLocale) =>
    `${MINUTES_MESSAGES[of].decisionBy} ${MINUTES_MESSAGES[of][party]}`;
  return (
    <>
      {phrase(locale)}
      {' · '}
      <bdi lang={other} dir={direction[other]} className="other">
        {phrase(other)}
      </bdi>
    </>
  );
}

/** A name in every language it is held in, the page's own first. */
function Name({
  locale,
  name,
}: {
  locale: DocumentLocale;
  name: { en: string | null; ar: string | null };
}) {
  const ordered = locale === 'ar' ? [name.ar, name.en] : [name.en, name.ar];
  const held = ordered.filter((one): one is string => one !== null);
  return (
    <>
      {held.map((one, at) => (
        <span key={at}>
          {at > 0 && ' · '}
          <Words locale={locale}>{one}</Words>
        </span>
      ))}
    </>
  );
}

function Item({
  context,
  item,
}: {
  context: RenderContext<MeetingMinutesModel>;
  item: MeetingMinutesModel['items'][number];
}) {
  const { locale, format } = context;
  const texts: (readonly [DocumentLocale, string | null])[] = [
    ['en', item.textEn],
    ['ar', item.textAr],
  ];
  if (locale === 'ar') texts.reverse();
  return (
    <li className="item">
      <p className="tag">
        {format.integer(item.seq)} ·{' '}
        {item.kind === 'decision' && item.decidedBy !== null ? (
          <DecisionBy locale={locale} party={item.decidedBy} />
        ) : (
          <Both locale={locale} of={item.kind} />
        )}
        {item.contractual && (
          <>
            {' · '}
            <Both locale={locale} of="contractual" />
          </>
        )}
      </p>
      {texts.map(([language, text]) =>
        text === null ? null : (
          <p key={language} className="text" lang={language} dir={direction[language]}>
            {text}
          </p>
        ),
      )}
      {item.action !== null && (
        <p className="meta">
          <bdi dir="ltr">{item.action.reference}</bdi> · <Both locale={locale} of="responsible" />:{' '}
          <Name locale={locale} name={item.action.company} />
          {item.action.person !== null && (
            <>
              {' · '}
              <bdi>{item.action.person}</bdi>
            </>
          )}{' '}
          · <Both locale={locale} of="dueOn" />: {format.date(item.action.dueOn)}
        </p>
      )}
    </li>
  );
}

/**
 * The minutes of one meeting as one company reads them, version 1: a working copy for the person
 * who asked, not the archived rendition (ADR-0017 D3). A published version never changes.
 */
export const meetingMinutesV1 = defineTemplate({
  manifest: {
    id: 'meeting-minutes',
    version: 1,
    locales: ['en', 'ar'],
    page: { size: 'A4', orientation: 'portrait', bottomMarginMm: BOTTOM_MARGIN_MM },
    archivalProfile: 'plain',
    audience: 'requester',
    commercialScope: 'none',
    maxSensitivity: 'S2',
  },
  schema: meetingMinutesSchema,
  title: ({ data, locale }) => `${MINUTES_MESSAGES[locale].documentType} ${data.reference}`,
  layout: (context) => ({
    footer: footerOf(context),
    tableRowKeys: [],
    estimatedPages: Math.max(
      1,
      Math.ceil(
        context.data.items.length / ITEMS_PER_PAGE +
          context.data.attendees.length / ATTENDEES_PER_PAGE,
      ),
    ),
  }),
  body: (context) => {
    const { data, format, locale } = context;
    return (
      <html lang={locale} dir={direction[locale]}>
        <head>
          <meta charSet="utf-8" />
          <title>{`${MINUTES_MESSAGES[locale].documentType} ${data.reference}`}</title>
          {/* Static CSS, one parsed colour, and footer text that `cssString` escapes. */}
          <style
            dangerouslySetInnerHTML={{
              __html: `${meetingMinutesCss(context.theme.accent)}\n${pageFurnitureCss(footerOf(context))}`,
            }}
          />
        </head>
        <body>
          <header>
            <h1>
              <Both locale={locale} of="documentType" />
            </h1>
            <p>
              <Name locale={locale} name={data.title} />
            </p>
            <p className="meta">
              <bdi dir="ltr">{data.reference}</bdi> · <bdi>{data.projectName}</bdi>
            </p>
            <p className="meta">
              <Both locale={locale} of="heldOn" />: {format.date(data.heldOn)} ·{' '}
              <Both locale={locale} of="issuedOn" />: {format.date(data.issuedOn)}
            </p>
            <p className="meta">
              <Both locale={locale} of="copyOf" />: <bdi>{data.companyName}</bdi>
            </p>
          </header>
          <main>
            <h2>
              <Both locale={locale} of="approval" />
            </h2>
            <p>
              {data.approval === null ? (
                <Both locale={locale} of="notApproved" />
              ) : (
                <>
                  <Both locale={locale} of="approvedBy" /> <bdi>{data.approval.name}</bdi>{' '}
                  <Both locale={locale} of="approvedOn" /> {format.date(data.approval.on)}
                </>
              )}
            </p>
            <h2>
              <Both locale={locale} of="items" />
            </h2>
            {data.items.length === 0 ? (
              <p className="meta">
                <Both locale={locale} of="noItems" />
              </p>
            ) : (
              <ol>
                {data.items.map((item) => (
                  <Item key={item.seq} context={context} item={item} />
                ))}
              </ol>
            )}
            <h2>
              <Both locale={locale} of="attendance" />
            </h2>
            <ul>
              {data.attendees.map((attendee, at) => (
                <li key={at} className="attendee">
                  <Name locale={locale} name={attendee.company} />
                  {attendee.person !== null && (
                    <>
                      {' · '}
                      <bdi>{attendee.person}</bdi>
                    </>
                  )}
                  {' · '}
                  <Both locale={locale} of={attendee.attendance} />
                </li>
              ))}
            </ul>
          </main>
        </body>
      </html>
    );
  },
});
