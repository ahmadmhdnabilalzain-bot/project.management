import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { TextArea, TextField } from '../../components/ui';
import { FormDialog } from './form-dialog';

export interface Asked {
  readonly text: string;
  readonly day: string;
}

/** A sentence, and where asked for a day; either may be required. */
export function ReasonDialog({
  title,
  description,
  confirm,
  textLabel,
  textRequired = true,
  dayLabel,
  withText = true,
  initial,
  isSending,
  error,
  onClose,
  onSend,
  help,
}: {
  readonly title: string;
  readonly description?: string;
  readonly confirm: string;
  readonly textLabel?: string;
  readonly textRequired?: boolean;
  /** A day is asked for when this names it. */
  readonly dayLabel?: string;
  readonly withText?: boolean;
  readonly initial?: Partial<Asked>;
  readonly isSending: boolean;
  readonly error: unknown;
  readonly onClose: () => void;
  readonly onSend: (asked: Asked) => void;
  /** What the person can do about a refusal. */
  readonly help?: ReactNode;
}) {
  const { t } = useTranslation('handover');
  const [text, setText] = useState(initial?.text ?? '');
  const [day, setDay] = useState(initial?.day ?? '');
  const [tried, setTried] = useState(false);
  const missingText = withText && textRequired && text.trim() === '';
  const missingDay = dayLabel !== undefined && day === '';
  return (
    <FormDialog
      title={title}
      {...(description === undefined ? {} : { description })}
      confirm={confirm}
      isSending={isSending}
      error={error}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (!missingText && !missingDay) onSend({ text: text.trim(), day });
      }}
    >
      {dayLabel !== undefined && (
        <TextField
          type="date"
          label={dayLabel}
          required
          value={day}
          error={tried && missingDay ? t('needed') : undefined}
          onChange={(event) => {
            setDay(event.target.value);
          }}
        />
      )}
      {withText && (
        <TextArea
          label={textLabel ?? t('reason')}
          required={textRequired}
          value={text}
          error={tried && missingText ? t('needed') : undefined}
          onChange={(event) => {
            setText(event.target.value);
          }}
        />
      )}
      {help}
    </FormDialog>
  );
}
