import { CHAT_UNREAD_CAP, type ChatConversation } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, TextField } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useCompanyName } from './people';
import { shortMoment } from './moments';
import { ChannelMark, PersonAvatar } from './person-avatar';

export const CONVERSATION_PATH = '/projects/$projectId/chat/$conversationId';

export const titleOf = (conversation: ChatConversation): string =>
  conversation.counterpart?.name ?? conversation.title ?? '';

export function ConversationList({
  projectId,
  conversations,
  selectedId,
  hasMore,
  isLoadingMore,
  onMore,
}: {
  readonly projectId: string;
  readonly conversations: readonly ChatConversation[];
  readonly selectedId: string | undefined;
  readonly hasMore: boolean;
  readonly isLoadingMore: boolean;
  readonly onMore: () => void;
}) {
  const { t } = useTranslation('chat');
  const format = useFormatters();
  const company = useCompanyName();
  const [typed, setTyped] = useState('');
  const wanted = typed.trim().toLocaleLowerCase();
  const shown = conversations.filter((one) => titleOf(one).toLocaleLowerCase().includes(wanted));
  return (
    <nav aria-label={t('conversations')} className="flex min-h-0 flex-1 flex-col">
      <TextField
        label={t('filter')}
        isLabelHidden
        placeholder={t('filter')}
        type="search"
        className="border-b border-card-line p-2"
        value={typed}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
      />
      {shown.length === 0 && <p className="p-4 text-text-muted">{t('noMatch')}</p>}
      <ul className="min-h-0 flex-1 overflow-y-auto">
        {shown.map((conversation) => {
          const other = conversation.counterpart;
          const { unread } = conversation;
          return (
            <li key={conversation.id} className="border-b border-card-line">
              <Link
                to={CONVERSATION_PATH}
                params={{ projectId, conversationId: conversation.id }}
                aria-current={conversation.id === selectedId ? 'page' : undefined}
                className="flex min-h-16 items-center gap-3 px-3 py-2 hover:bg-accent-soft aria-[current=page]:bg-accent-tint"
              >
                {other === null ? (
                  <ChannelMark />
                ) : (
                  <PersonAvatar id={other.userId} name={other.name} />
                )}
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className={`flex ${unread > 0 ? 'font-semibold' : 'font-medium'}`}>
                    <span dir="auto" className="min-w-0 truncate">
                      {titleOf(conversation)}
                    </span>
                  </span>
                  <span className="truncate text-sm text-text-muted">
                    {other === null ? t('channel') : <bdi>{company(other)}</bdi>}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  {conversation.lastMessageAt !== null && (
                    <span className="text-xs text-text-muted">
                      {shortMoment(format, conversation.lastMessageAt)}
                    </span>
                  )}
                  {unread > 0 && (
                    <>
                      <span
                        aria-hidden="true"
                        className="min-w-5 rounded-full bg-accent px-1.5 text-center text-xs font-semibold text-on-accent"
                      >
                        {format.number(unread)}
                        {conversation.unreadCapped && unread >= CHAT_UNREAD_CAP ? '+' : ''}
                      </span>
                      <span className="sr-only">{t('unread', { count: unread })}</span>
                    </>
                  )}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      {hasMore && (
        <Button variant="quiet" size="sm" isLoading={isLoadingMore} onClick={onMore}>
          {t('more')}
        </Button>
      )}
    </nav>
  );
}
