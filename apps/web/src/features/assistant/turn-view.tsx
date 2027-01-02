import type { AssistantTurnResponse } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { DEFAULT_LANGUAGE, isLanguage } from '../../i18n/resources';
import { AnswerView } from './answer';
import { languageOfQuestion } from './question-language';

/** One question and what came of it. */
export function TurnView({
  turn,
  onFollow,
}: {
  turn: AssistantTurnResponse;
  onFollow: (() => void) | undefined;
}) {
  const { t, i18n } = useTranslation('assistant');
  const screen = isLanguage(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LANGUAGE;
  return (
    <li className="flex flex-col gap-2">
      <p className="self-end rounded-card bg-accent-soft px-3 py-2">
        <span className="sr-only">{t('you')}: </span>
        <bdi>{turn.question}</bdi>
      </p>
      <div>
        <span className="sr-only">{t('answer')}: </span>
        {turn.answer === undefined ? (
          <p>
            {turn.unavailableReason === undefined
              ? t('noAnswer')
              : t(`unavailable.${turn.unavailableReason}`)}
          </p>
        ) : (
          <AnswerView
            answer={turn.answer}
            language={languageOfQuestion(turn.question, screen)}
            onFollow={onFollow}
          />
        )}
      </div>
    </li>
  );
}
