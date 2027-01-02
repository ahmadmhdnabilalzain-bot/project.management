import type { ChatConversation, ChatMessage } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { ProjectScope } from '../../api/query-keys';
import {
  Button,
  buttonStyles,
  ChevronIcon,
  Dialog,
  ErrorState,
  Skeleton,
} from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { Composer } from './composer';
import { useKept } from './kept';
import { titleOf } from './conversation-list';
import { MembersDialog } from './members-dialog';
import { PendingItem } from './message-item';
import { useCompanyName } from './people';
import { ChannelMark, PersonAvatar } from './person-avatar';
import { CHAT_PERMISSIONS } from './permissions';
import { Problem } from './problem';
import { useMarkRead } from './queries';
import { threadRows } from './thread-model';
import { useThread, type Outgoing } from './thread-queries';
import { ThreadRowItem } from './thread-row-item';

/** This close to the end, the reader is following the conversation and stays at the end. */
const FOLLOWING_PX = 80;

export function ConversationView({
  scope,
  projectId,
  userId,
  conversation,
}: {
  readonly scope: ProjectScope;
  readonly projectId: string;
  readonly userId: string | null;
  readonly conversation: ChatConversation;
}) {
  const { t } = useTranslation('chat');
  const company = useCompanyName();
  const can = useCan();
  const { query, older, post, change } = useThread(scope, projectId, conversation.id);
  const markRead = useMarkRead(scope, projectId);
  // Where the unread messages began when the conversation was opened.
  const [readTo] = useState(() => (conversation.unread > 0 ? conversation.lastReadSeq : null));
  const [{ draft, pending }, keep] = useKept(userId, conversation.id);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [removing, setRemoving] = useState<ChatMessage | null>(null);
  const [showsMembers, setShowsMembers] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const isFollowing = useRef(true);

  const messages = query.data?.messages ?? [];
  const newest = messages.at(-1)?.seq ?? 0;
  const rows = threadRows(messages, {
    hidden: conversation.hidden,
    readTo,
    ownUserId: userId,
    hasOlder: query.data?.hasOlder ?? false,
  });

  useLayoutEffect(() => {
    const element = log.current;
    if (element && isFollowing.current) element.scrollTop = element.scrollHeight;
    // A refusal changes what is pending without changing how many.
  }, [newest, pending]);

  useEffect(() => {
    if (newest > conversation.lastReadSeq && document.visibilityState === 'visible') {
      markRead({ conversationId: conversation.id, lastReadSeq: newest });
    }
  }, [newest, conversation.id, conversation.lastReadSeq, markRead]);

  const without = (clientMsgId: string) => {
    keep((held) => ({
      ...held,
      pending: held.pending.filter((one) => one.clientMsgId !== clientMsgId),
    }));
  };
  const send = (message: Outgoing) => {
    isFollowing.current = true;
    keep((held) => ({
      ...held,
      pending: [...held.pending.filter((one) => one.clientMsgId !== message.clientMsgId), message],
    }));
    // The failure is shown on the message itself, with the reason under the thread.
    post.mutateAsync(message).then(
      () => {
        without(message.clientMsgId);
      },
      (error: unknown) => {
        // Only what is still kept: sign-out may have dropped it meanwhile.
        keep((held) => ({
          ...held,
          pending: held.pending.map((one) =>
            one.clientMsgId === message.clientMsgId ? { ...one, failure: { error } } : one,
          ),
        }));
      },
    );
  };
  const failure = pending.findLast((one) => one.failure !== undefined)?.failure;

  /** Back to the message that was being edited. */
  const stopEditing = (messageId: string) => {
    flushSync(() => {
      setEditing(null);
    });
    log.current?.querySelector<HTMLElement>(`[data-message="${messageId}"] button`)?.focus();
  };

  const canWrite = !conversation.readOnly && can(CHAT_PERMISSIONS.write);
  const other = conversation.counterpart;
  return (
    <section aria-label={titleOf(conversation)} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex items-center gap-3 border-b border-card-line px-3 py-2">
        <Link
          to="/projects/$projectId/chat"
          params={{ projectId }}
          aria-label={t('back')}
          className={`${buttonStyles('ghost', 'sm')} md:hidden`}
        >
          <ChevronIcon className="size-5 -scale-x-100 rtl:scale-x-100" />
        </Link>
        {other === null ? <ChannelMark /> : <PersonAvatar id={other.userId} name={other.name} />}
        <div className="min-w-0 flex-1">
          {/* `dir` on the cut element, so a Latin name on an Arabic page is cut at its own end. */}
          <h2 dir="auto" className="truncate text-lg font-semibold rtl:text-right">
            {titleOf(conversation)}
          </h2>
          <p className="truncate text-sm text-text-muted">
            {other === null ? t('channel') : <bdi>{company(other)}</bdi>}
          </p>
        </div>
        {conversation.kind === 'channel' && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setShowsMembers(true);
            }}
          >
            {t('members')}
          </Button>
        )}
      </header>
      {/* The page's header carries this notice where there is room for it. */}
      <p className="border-b border-card-line px-3 py-1 text-xs text-text-muted md:hidden">
        {t('notice')}
      </p>

      <div
        ref={log}
        role="log"
        aria-label={t('conversations')}
        tabIndex={0}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 py-3"
        onScroll={({ currentTarget: at }) => {
          isFollowing.current = at.scrollHeight - at.scrollTop - at.clientHeight < FOLLOWING_PX;
        }}
      >
        {query.isPending && <Skeleton />}
        {query.error !== null && !query.data && (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        )}
        {query.data?.hasOlder && (
          <div className="flex justify-center">
            <Button
              variant="quiet"
              size="sm"
              isLoading={older.isPending}
              onClick={() => {
                isFollowing.current = false;
                older.mutate();
              }}
            >
              {t('older')}
            </Button>
          </div>
        )}
        <Problem error={older.error} />
        {query.data && rows.length === 0 && pending.length === 0 && (
          <p className="py-8 text-center text-text-muted">{t('noMessages')}</p>
        )}
        {/* A short thread stands next to the box it is written in. */}
        <ol className="mt-auto flex flex-col gap-1">
          {rows.map((row) => (
            <ThreadRowItem
              key={row.key}
              row={row}
              userId={userId}
              canWrite={canWrite}
              readAt={query.dataUpdatedAt}
              onEdit={(message) => {
                change.reset();
                setEditing(message);
              }}
              onRemove={(message) => {
                change.reset();
                setRemoving(message);
              }}
            />
          ))}
          {pending.map((one) => (
            <PendingItem
              key={one.clientMsgId}
              body={one.body}
              hasFailed={one.failure !== undefined}
              onRetry={() => {
                send(one);
              }}
              onDiscard={() => {
                without(one.clientMsgId);
              }}
            />
          ))}
        </ol>
      </div>

      {failure !== undefined && (
        <div className="px-3">
          <Problem error={failure.error} />
        </div>
      )}
      {!canWrite && (
        <p className="border-t border-card-line p-3 text-sm text-text-muted">{t('readOnly')}</p>
      )}
      {canWrite && editing === null && (
        <Composer
          initial={draft}
          onDraft={(text) => {
            keep((held) => ({ ...held, draft: text }));
          }}
          label={t('write')}
          sendLabel={t('send')}
          onSend={(body) => {
            send({ body, clientMsgId: crypto.randomUUID() });
          }}
        />
      )}
      {canWrite && editing !== null && (
        <div>
          <p className="border-t border-card-line px-3 pt-2 text-sm font-medium">{t('editing')}</p>
          <div className="px-3">
            <Problem error={change.error} />
          </div>
          <Composer
            key={editing.id}
            isFocused
            initial={editing.body ?? ''}
            label={t('editing')}
            sendLabel={t('save')}
            isBusy={change.isPending}
            onCancel={() => {
              stopEditing(editing.id);
            }}
            onSend={(body) => {
              change.mutate(
                { message: editing, body },
                {
                  onSuccess: () => {
                    stopEditing(editing.id);
                  },
                },
              );
            }}
          />
        </div>
      )}

      <Dialog
        isOpen={removing !== null}
        onClose={() => {
          setRemoving(null);
        }}
        title={t('removeTitle')}
        description={t('removeText')}
        appliesAtOnce
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setRemoving(null);
              }}
            >
              {t('cancel')}
            </Button>
            <Button
              variant="danger"
              isLoading={change.isPending}
              onClick={() => {
                if (removing === null) return;
                change.mutate(
                  { message: removing, body: null },
                  {
                    onSuccess: () => {
                      setRemoving(null);
                    },
                  },
                );
              }}
            >
              {t('remove')}
            </Button>
          </>
        }
      >
        <Problem error={change.error} />
      </Dialog>

      {conversation.kind === 'channel' && showsMembers && (
        <MembersDialog
          scope={scope}
          projectId={projectId}
          userId={userId}
          conversationId={conversation.id}
          onClose={() => {
            setShowsMembers(false);
          }}
        />
      )}
    </section>
  );
}
