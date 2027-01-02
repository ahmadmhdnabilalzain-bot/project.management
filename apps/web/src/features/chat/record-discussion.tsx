import { CHAT_THREAD_SCOPES, type ChatThread, type ChatThreadScope } from '@pm/contracts';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, ErrorState, Skeleton } from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { Composer } from './composer';
import { MessageItem, PendingItem } from './message-item';
import { CHAT_PERMISSIONS } from './permissions';
import { Problem } from './problem';
import { useRecordThread, useThreadSummaries, type RecordRef } from './record-thread-queries';
import { useOutbox } from './use-outbox';

/** One record's two threads: the one everyone on it reads, and the reader's company's own. */
export function RecordDiscussion(record: RecordRef & { readonly userId: string | null }) {
  const { t } = useTranslation('chat');
  const [open, setOpen] = useState<ChatThreadScope>('shared');
  const summaries = useThreadSummaries(record);

  return (
    <Card title={t('discussion')}>
      <div role="group" aria-label={t('discussion')} className="mb-2 flex gap-2">
        {CHAT_THREAD_SCOPES.map((scope) => (
          <ThreadChoice
            key={scope}
            summary={summaries.data?.find((one) => one.scope === scope)}
            scope={scope}
            isOpen={scope === open}
            onOpen={() => {
              setOpen(scope);
            }}
          />
        ))}
      </div>
      <p className="mb-2 text-sm text-text-muted">{t(`thread.${open}Hint`)}</p>
      <Problem error={summaries.error} />
      {/* Made anew for each thread: the box starts with that thread's draft. */}
      <OpenThread key={open} {...record} threadScope={open} />
    </Card>
  );
}

function ThreadChoice({
  scope,
  summary,
  isOpen,
  onOpen,
}: {
  readonly scope: ChatThreadScope;
  readonly summary: ChatThread | undefined;
  readonly isOpen: boolean;
  readonly onOpen: () => void;
}) {
  const { t } = useTranslation('chat');
  const unread = isOpen ? 0 : (summary?.unread ?? 0);
  return (
    <Button
      variant={isOpen ? 'secondary' : 'ghost'}
      size="sm"
      aria-pressed={isOpen}
      onClick={onOpen}
    >
      {t(`thread.${scope}`)}{' '}
      {unread > 0 && (
        <>
          <span aria-hidden className="rounded-full bg-accent-tint px-2 text-xs">
            {unread}
          </span>
          <span className="sr-only">{t('unread', { count: unread })}</span>
        </>
      )}
    </Button>
  );
}

function OpenThread({
  userId,
  threadScope,
  ...record
}: RecordRef & { readonly userId: string | null; readonly threadScope: ChatThreadScope }) {
  const { t, i18n } = useTranslation('chat');
  const can = useCan();
  const { query, older, post, markRead } = useRecordThread(record, threadScope);
  const { draft, keepDraft, pending, send, discard, failure } = useOutbox(
    userId,
    `${record.recordType}:${record.recordId}:${threadScope}`,
    post.mutateAsync,
  );
  const log = useRef<HTMLDivElement>(null);
  const messages = query.data?.messages ?? [];
  const newest = messages.at(-1)?.seq ?? 0;

  useLayoutEffect(() => {
    const element = log.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [newest, pending]);

  useEffect(() => {
    if (newest > 0 && document.visibilityState === 'visible') markRead(newest);
  }, [newest, markRead]);

  return (
    <div className="flex flex-col">
      <div
        ref={log}
        role="log"
        aria-label={t(`thread.${threadScope}`)}
        tabIndex={0}
        className="max-h-96 overflow-y-auto py-2"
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
                older.mutate();
              }}
            >
              {t('older')}
            </Button>
          </div>
        )}
        <Problem error={older.error} />
        {query.data && messages.length === 0 && pending.length === 0 && (
          <p className="py-4 text-center text-text-muted">{t('noMessages')}</p>
        )}
        <ol className="flex flex-col gap-2">
          {messages.map((message) => (
            <MessageItem
              key={message.id}
              message={{ ...message, editedAt: null }}
              company={
                i18n.language === 'ar'
                  ? (message.organisationNameAr ?? message.organisationName)
                  : message.organisationName
              }
              isOwn={message.senderUserId === userId}
              startsTurn
              withDate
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
                discard(one.clientMsgId);
              }}
            />
          ))}
        </ol>
      </div>
      {failure !== undefined && <Problem error={failure.error} />}
      {can(CHAT_PERMISSIONS.write) && (
        <Composer
          initial={draft}
          onDraft={keepDraft}
          label={t('write')}
          sendLabel={t('send')}
          onSend={(body) => {
            send({ body, clientMsgId: crypto.randomUUID() });
          }}
        />
      )}
    </div>
  );
}
