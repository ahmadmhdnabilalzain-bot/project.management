import { ASSISTANT_LIMITS, type AssistantTurnResponse } from '@pm/contracts';
import { useEffect, useId, useRef, type KeyboardEvent, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { problemTextKey } from '../../api/problem-text';
import { Button } from '../../components/ui/button';
import { TextArea } from '../../components/ui/text-area';
import { PHONE_QUERY, useMediaQuery } from '../../components/ui';
import { TurnView } from './turn-view';
import { useAsk } from './queries';

export interface Conversation {
  readonly turns: readonly AssistantTurnResponse[];
  readonly draft: string;
}

const NEW_CONVERSATION: Conversation = { turns: [], draft: '' };

interface PanelProps {
  readonly projectId: string;
  /** Held by the dock, so that closing the panel loses nothing. */
  readonly conversation: Conversation;
  readonly onChange: (change: (was: Conversation) => Conversation) => void;
  readonly onClose: () => void;
}

/** Docked at the bottom and not modal: the page behind stays usable (design §8). */
export function AssistantPanel({ projectId, conversation, onChange, onClose }: PanelProps) {
  // On a phone the panel covers the page, so following a record has to put it away.
  const onFollow = useMediaQuery(PHONE_QUERY) ? onClose : undefined;
  const { t } = useTranslation(['assistant', 'errors']);
  const titleId = useId();
  const question = useRef<HTMLTextAreaElement>(null);
  const ask = useAsk(projectId);
  const { turns, draft } = conversation;

  useEffect(() => {
    question.current?.focus();
  }, []);

  const send = (event: SyntheticEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (text === '' || ask.isPending) return;
    const conversationId = turns.at(-1)?.conversationId;
    ask.mutate(
      { question: text, ...(conversationId === undefined ? {} : { conversationId }) },
      {
        onSuccess: (turn) => {
          onChange((was) => ({
            turns: [...was.turns, turn],
            draft: was.draft.trim() === text ? '' : was.draft,
          }));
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

  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    onClose();
  };

  const failure = ask.error === null ? undefined : problemTextKey(ask.error);

  return (
    <section
      role="dialog"
      aria-labelledby={titleId}
      onKeyDown={closeOnEscape}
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
