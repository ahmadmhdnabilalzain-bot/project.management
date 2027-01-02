import { CHAT_BODY_MAX } from '@pm/contracts';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, TextArea, PHONE_QUERY, useMediaQuery } from '../../components/ui';

/** Enter sends and Shift+Enter breaks the line; on a phone Enter breaks the line. */
export function Composer({
  initial = '',
  label,
  sendLabel,
  isBusy = false,
  onSend,
  onCancel,
  onDraft,
  isFocused = false,
}: {
  readonly initial?: string;
  readonly label: string;
  readonly sendLabel: string;
  readonly isBusy?: boolean;
  readonly onSend: (body: string) => void;
  readonly onCancel?: (() => void) | undefined;
  /** Told of every change, by a caller that keeps the text. */
  readonly onDraft?: (text: string) => void;
  /** Takes the focus when it appears, with the cursor at the end. */
  readonly isFocused?: boolean;
}) {
  const { t } = useTranslation('chat');
  const isPhone = useMediaQuery(PHONE_QUERY);
  const [text, setText] = useState(initial);
  const body = text.trim();
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!isFocused) return;
    const element = field.current;
    element?.focus();
    element?.setSelectionRange(element.value.length, element.value.length);
  }, [isFocused]);
  const write = (next: string) => {
    setText(next);
    onDraft?.(next);
  };
  const send = () => {
    if (body === '' || isBusy) return;
    onSend(body);
    // An edit keeps its text until the server has taken it; the box is then gone.
    if (onCancel === undefined) write('');
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape') onCancel?.();
    // While a word is being composed, as in many input methods, Enter belongs to it.
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || isPhone) return;
    event.preventDefault();
    send();
  };
  return (
    <form
      className="flex items-end gap-2 border-t border-card-line p-2"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <TextArea
        ref={field}
        label={label}
        isLabelHidden
        placeholder={t('writeHint')}
        rows={Math.min(text.split('\n').length, 6)}
        maxLength={CHAT_BODY_MAX}
        className="min-w-0 flex-1"
        value={text}
        onKeyDown={onKeyDown}
        onChange={(event) => {
          write(event.target.value);
        }}
      />
      {onCancel && (
        <Button variant="ghost" onClick={onCancel}>
          {t('cancel')}
        </Button>
      )}
      <Button type="submit" isLoading={isBusy} aria-disabled={body === ''}>
        {sendLabel}
      </Button>
    </form>
  );
}
