import { ASSISTANT_LIMITS, type AssistantTurnResponse, PROBLEM_CODES } from '@pm/contracts';
import { useEffect, useId, useRef, type KeyboardEvent, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { problemTextKey } from '../../api/problem-text';
import { Button } from '../../components/ui/button';
import { TextArea } from '../../components/ui/text-area';
import { PHONE_QUERY, useMediaQuery } from '../../components/ui';
import { TurnView } from './turn-view';
import type { useAsk } from './queries';

export interface Conversation {
  readonly turns: readonly AssistantTurnResponse[];
  readonly draft: string;
  /** A conversation the server no longer has, so the next question does not name it. */
  readonly gone?: string | undefined;
}

const NEW_CONVERSATION: Conversation = { turns: [], draft: '' };

interface PanelProps {
  /** Both held by the dock, so that closing the panel loses nothing. */
  readonly ask: ReturnType<typeof useAsk>;
  readonly conversation: Conversation;
  /** False where the tenant keeps nothing: there is no conversation to continue. */
  readonly keepsConversations: boolean;
  readonly onChange: (change: (was: Conversation) => Conversation) => void;
  readonly onClose: () => void;
}

/** From the last control Tab goes to the first, and back: the page behind is not seen. */
function keepTabInside(event: KeyboardEvent<HTMLElement>): void {
  const stops = event.currentTarget.querySelectorAll<HTMLElement>(
    'a[href], button:not([disabled]), textarea:not([disabled])',
  );
  const [first, last] = [stops[0], stops[stops.length - 1]];
  const from = event.shiftKey ? first : last;
  if (document.activeElement !== from) return;
  event.preventDefault();
  (event.shiftKey ? last : first)?.focus();
}

/** Docked at the bottom and not modal: the page behind stays usable (design §8). */
export function AssistantPanel({
  ask,
  conversation,
  keepsConversations,
  onChange,
  onClose,
}: PanelProps) {
  // On a phone the panel covers the page: following a record puts it away, and Tab stays inside.
  const isSheet = useMediaQuery(PHONE_QUERY);
  const onFollow = isSheet ? onClose : undefined;
  const { t } = useTranslation(['assistant', 'errors']);
  const titleId = useId();
  const question = useRef<HTMLTextAreaElement>(null);
  const { turns, draft, gone } = conversation;

  useEffect(() => {
    question.current?.focus();
  }, []);

  const send = (event: SyntheticEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (text === '' || ask.isPending) return;
    const last = keepsConversations ? turns.at(-1)?.conversationId : undefined;
    const conversationId = last === gone ? undefined : last;
    ask.mutate(
      { question: text, ...(conversationId === undefined ? {} : { conversationId }) },
      {
        onSuccess: (turn) => {
          onChange((was) => ({
            ...was,
            turns: [...was.turns, turn],
            draft: was.draft.trim() === text ? '' : was.draft,
          }));
        },
        onError: (error) => {
          if (error instanceof ApiError && error.code === PROBLEM_CODES.referenceInvalid) {
            onChange((was) => ({ ...was, gone: conversationId }));
          }
        },
      },
    );
  };

  const startAfresh = () => {
    // Also lets go of a question still being answered: its answer is not added here.
    ask.reset();
    onChange(() => NEW_CONVERSATION);
    question.current?.focus();
  };

  const handleKeys = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Tab' && isSheet) keepTabInside(event);
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    onClose();
  };

  const failure = ask.error === null ? undefined : problemTextKey(ask.error);

  return (
    <section
      role="dialog"
      aria-labelledby={titleId}
      onKeyDown={handleKeys}
      className="fixed inset-0 z-30 flex flex-col bg-raised text-text shadow-elev-2 md:inset-auto md:end-4 md:bottom-20 md:h-[max(40vh,26rem)] md:max-h-[calc(100dvh-6rem)] md:w-[28rem] md:rounded-card"
    >
      <header className="flex items-center justify-between gap-2 border-b border-divider p-3">
        <h2 id={titleId} className="text-lg font-medium">
          {t('title')}
        </h2>
        <div className="flex gap-2">
          {turns.length > 0 && (
            <Button variant="ghost" size="sm" onClick={startAfresh}>
              {t('newConversation')}
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t('close')}
          </Button>
        </div>
      </header>
      <div className="flex-1 overflow-y-auto p-3">
        {turns.length === 0 && <p className="text-text-muted">{t('intro')}</p>}
        <div role="log" aria-live="polite">
          <ol className="flex flex-col gap-4">
            {turns.map((turn) => (
              <TurnView key={turn.turnId} turn={turn} onFollow={onFollow} />
            ))}
          </ol>
        </div>
        {ask.isPending && (
          <p role="status" className="pt-3 text-text-muted">
            {t('working')}
          </p>
        )}
        {ask.error !== null && (
          <p role="alert" className="pt-3 text-critical">
            {t(failure ?? 'noAnswer', { ns: failure === undefined ? 'assistant' : 'errors' })}
          </p>
        )}
      </div>
      <form onSubmit={send} className="flex items-end gap-2 border-t border-divider p-3">
        <TextArea
          ref={question}
          label={t('question')}
          className="flex-1"
          rows={2}
          maxLength={ASSISTANT_LIMITS.questionLength}
          value={draft}
          onChange={(event) => {
            const value = event.target.value;
            onChange((was) => ({ ...was, draft: value }));
          }}
          onKeyDown={(event) => {
            // Enter asks, Shift and Enter writes a new line.
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
            send(event);
          }}
        />
        <Button type="submit" isLoading={ask.isPending}>
          {t('ask')}
        </Button>
      </form>
    </section>
  );
}
