import type { ChatMessage } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { ActionMenu, Button } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';

/** One message: the writer's name over the first of a turn, own messages at the far side. */
export function MessageItem({
  message,
  isOwn,
  startsTurn,
  company,
  withDate = false,
  canChange = false,
  onEdit,
  onRemove,
}: {
  readonly message: Pick<ChatMessage, 'id' | 'body' | 'createdAt' | 'editedAt' | 'senderName'>;
  readonly isOwn: boolean;
  readonly startsTurn: boolean;
  /** Whom the writer wrote for, where a thread has several companies. */
  readonly company?: string;
  /** A record's thread runs over weeks: a time alone would not place a message. */
  readonly withDate?: boolean;
  readonly canChange?: boolean;
  readonly onEdit?: () => void;
  readonly onRemove?: () => void;
}) {
  const { t } = useTranslation('chat');
  const format = useFormatters();
  return (
    <li
      data-message={message.id}
      className={`flex flex-col gap-1 ${isOwn ? 'items-end' : 'items-start'}`}
    >
      {startsTurn && !isOwn && (
        <span className="mt-2 text-sm font-semibold">
          <bdi>{message.senderName}</bdi>
          {company !== undefined && (
            <span className="font-normal text-text-muted">
              {' '}
              · <bdi>{company}</bdi>
            </span>
          )}
        </span>
      )}
      <div className={`flex w-full items-center gap-1 ${isOwn ? 'justify-end' : 'justify-start'}`}>
        {canChange && onEdit !== undefined && onRemove !== undefined && (
          <ActionMenu
            label={t('messageActions', { time: format.time(new Date(message.createdAt)) })}
            align="start"
            actions={[
              { label: t('edit'), onSelect: onEdit },
              { label: t('remove'), onSelect: onRemove },
            ]}
          />
        )}
        <div
          className={`max-w-[85%] min-w-0 rounded-card border px-3 py-2 md:max-w-[70%] ${
            isOwn ? 'border-transparent bg-accent-tint' : 'border-card-line bg-raised'
          }`}
        >
          {message.body === null ? (
            <p className="text-text-muted italic">{t('removed')}</p>
          ) : (
            <p dir="auto" className="wrap-anywhere whitespace-pre-wrap">
              {message.body}
            </p>
          )}
          <p className="text-end text-xs text-text-muted">
            {isOwn && <span className="sr-only">{t('you')} </span>}
            {message.editedAt !== null && message.body !== null && <span>{t('edited')} · </span>}
            <time dateTime={message.createdAt}>
              {withDate && `${format.date(new Date(message.createdAt))} · `}
              {format.time(new Date(message.createdAt))}
            </time>
          </p>
        </div>
      </div>
    </li>
  );
}

/** A message on its way, or one that did not get there. */
export function PendingItem({
  body,
  hasFailed,
  onRetry,
  onDiscard,
}: {
  readonly body: string;
  readonly hasFailed: boolean;
  readonly onRetry: () => void;
  readonly onDiscard: () => void;
}) {
  const { t } = useTranslation('chat');
  return (
    <li className="flex flex-col items-end gap-1">
      <div className="max-w-[85%] rounded-card border border-dashed border-divider-strong px-3 py-2 md:max-w-[70%]">
        <p dir="auto" className="wrap-anywhere whitespace-pre-wrap">
          {body}
        </p>
      </div>
      {hasFailed ? (
        <div role="alert" className="flex items-center gap-1 text-sm text-critical">
          {t('notSent')}
          <Button variant="quiet" size="sm" onClick={onRetry}>
            {t('retry')}
          </Button>
          <Button variant="quiet" size="sm" onClick={onDiscard}>
            {t('discard')}
          </Button>
        </div>
      ) : (
        <span className="text-xs text-text-muted">{t('sending')}</span>
      )}
    </li>
  );
}
