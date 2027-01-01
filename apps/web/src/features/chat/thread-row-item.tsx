import type { ChatMessage } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { useFormatters } from '../../i18n/use-formatters';
import { MessageItem } from './message-item';
import { dayName } from './moments';
import { mayStillChange, type ThreadRow } from './thread-model';

const WHEN: Intl.DateTimeFormatOptions = {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
};

/** One row of a thread: a day, what is kept from the reader, where the unread begin, a message. */
export function ThreadRowItem({
  row,
  userId,
  canWrite,
  readAt,
  onEdit,
  onRemove,
}: {
  readonly row: ThreadRow;
  readonly userId: string | null;
  readonly canWrite: boolean;
  /** When the messages were last read: what the edit window is measured from. */
  readonly readAt: number;
  readonly onEdit: (message: ChatMessage) => void;
  readonly onRemove: (message: ChatMessage) => void;
}) {
  const { t } = useTranslation('chat');
  const format = useFormatters();
  if (row.kind === 'day') {
    return (
      <li className="py-2 text-center text-xs font-medium text-text-muted">
        {dayName(format, row.at, { today: t('today'), yesterday: t('yesterday') })}
      </li>
    );
  }
  if (row.kind === 'hidden') {
    const { from, to } = row.period;
    // Date and time: a time alone means nothing on another day, and a date alone says too much.
    const moment = (instant: string) => format.dateParts(new Date(instant), WHEN);
    return (
      <li className="my-2 rounded-control border border-dashed border-divider-strong px-3 py-2 text-center text-sm text-text-muted">
        {from === null
          ? t('hiddenBefore', { to: moment(to) })
          : t('hiddenBetween', {
              from: moment(from),
              to: moment(to),
            })}
      </li>
    );
  }
  if (row.kind === 'new') {
    return (
      <li className="my-2 flex items-center gap-2 text-xs font-semibold text-critical before:h-px before:flex-1 before:bg-critical after:h-px after:flex-1 after:bg-critical">
        {t('newFrom')}
      </li>
    );
  }
  const { message } = row;
  const isOwn = message.senderUserId === userId;
  return (
    <MessageItem
      message={message}
      isOwn={isOwn}
      startsTurn={row.startsTurn}
      canChange={isOwn && canWrite && mayStillChange(message, readAt)}
      onEdit={() => {
        onEdit(message);
      }}
      onRemove={() => {
        onRemove(message);
      }}
    />
  );
}
