import type { AssistantTurnResponse } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import type { Language } from '../../i18n/resources';
import { useFormatters } from '../../i18n/use-formatters';

type Answer = NonNullable<AssistantTurnResponse['answer']>;
type Part = Answer['parts'][number];
type AnswerRecord = Extract<Part, { kind: 'records' }>['records'][number];

/** A fact that is a calendar day arrives as `yyyy-mm-dd` and is written as the screens write it. */
const CIVIL_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** One record with its reference, which is its source, and the link to its own page. */
function RecordItem({
  record,
  language,
  onFollow,
}: {
  record: AnswerRecord;
  language: Language;
  onFollow: (() => void) | undefined;
}) {
  const formatters = useFormatters();
  const heading = (
    <>
      <bdi className="font-medium">{record.ref}</bdi>
      {record.title !== undefined && (
        <>
          {' · '}
          <bdi>{record.title}</bdi>
        </>
      )}
    </>
  );
  return (
    <li className="border-b border-divider py-2 last:border-b-0">
      {record.path === undefined ? (
        <span>{heading}</span>
      ) : (
        <Link to={record.path} className="underline underline-offset-4" onClick={onFollow}>
          {heading}
        </Link>
      )}
      {record.facts !== undefined && record.facts.length > 0 && (
        <dl className="flex flex-wrap gap-x-4 text-sm text-text-muted">
          {record.facts.map((fact) => (
            <div key={fact.label.en} className="flex gap-1">
              <dt>{fact.label[language]}:</dt>
              <dd>
                <bdi>
                  {CIVIL_DATE.test(fact.value) ? formatters.date(new Date(fact.value)) : fact.value}
                </bdi>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </li>
  );
}

/** What the server composed. Every line is shown as text: nothing of it is read as markup. */
export function AnswerView({
  answer,
  language,
  onFollow,
}: {
  answer: Answer;
  language: Language;
  /** Called when a record's link is followed. */
  onFollow: (() => void) | undefined;
}) {
  const { t } = useTranslation('assistant');
  const formatters = useFormatters();
  // The label and the line under an answer are the screen's words, in the screen's language and
  // direction; only what is inside follows the language of the question (design §8.1).
  return (
    <div className="flex flex-col gap-2">
      <p className="self-start rounded-card border border-divider px-2 text-xs font-medium">
        {t('aiLabel')}
      </p>
      <div lang={language} dir={language === 'ar' ? 'rtl' : 'ltr'} className="flex flex-col gap-2">
        {answer.parts.map((part, index) =>
          part.kind === 'records' ? (
            <ul key={index}>
              {part.records.map((record) => (
                <RecordItem
                  key={record.recordId}
                  record={record}
                  language={language}
                  onFollow={onFollow}
                />
              ))}
            </ul>
          ) : (
            <p key={index}>{part.text[language]}</p>
          ),
        )}
      </div>
      <p className="text-xs text-text-muted">
        {t('basis', { time: formatters.dateTime(new Date(answer.asOf)) })}
      </p>
    </div>
  );
}
