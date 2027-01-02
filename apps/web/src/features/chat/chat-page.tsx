import type { ChatConversation } from '@pm/contracts';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import {
  Button,
  buttonStyles,
  EmptyState,
  ErrorState,
  PageHeader,
  PHONE_QUERY,
  Skeleton,
  useMediaQuery,
} from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { CONVERSATION_PATH, ConversationList } from './conversation-list';
import { ConversationView } from './conversation-view';
import { NewConversationDialog } from './new-conversation-dialog';
import { CHAT_PERMISSIONS } from './permissions';
import { useConversation, useConversations } from './queries';

/** The frame takes the height the window leaves, so the messages scroll and the page does not. */
const FRAME = 'flex overflow-hidden rounded-card border border-card-line bg-raised';
const BESIDE_HEADER = 'h-[max(28rem,calc(100dvh-var(--banner-block,0px)-15rem))]';
/** An open conversation on a phone has the screen to itself, with the box to write at its foot. */
const WHOLE_PHONE = 'h-[calc(100dvh-var(--banner-block,0px)-6rem)]';

/** The conversations beside the one that is open; on a phone, one of the two at a time. */
export function ChatPage() {
  const { t } = useTranslation('chat');
  useDocumentTitle(t('title'));
  const projectId = useProjectId() ?? '';
  const params: Readonly<Record<string, unknown>> = useParams({ strict: false });
  const selectedId =
    typeof params['conversationId'] === 'string' ? params['conversationId'] : undefined;
  const user = useSignedInUser();
  const navigate = useNavigate();
  const can = useCan();
  const isPhone = useMediaQuery(PHONE_QUERY);
  const [starting, setStarting] = useState<ChatConversation['kind'] | null>(null);
  // Held from the answer that opened it, until the list has it too.
  const [opened, setOpened] = useState<ChatConversation | null>(null);
  const list = useConversations(user, projectId);
  const conversations = list.data?.pages.flatMap((page) => page.items) ?? [];
  const listed =
    conversations.find((one) => one.id === selectedId) ??
    (opened?.id === selectedId ? opened : undefined);
  // An old link, a conversation far down the list, or one the person was taken out of.
  const byId = useConversation(
    user,
    projectId,
    list.data && listed === undefined ? selectedId : undefined,
  );
  const selected = listed ?? byId.data ?? null;
  const showsList = !isPhone || selectedId === undefined;
  const showsThread = !isPhone || selectedId !== undefined;
  const isAlone = isPhone && selectedId !== undefined;

  return (
    <>
      {isAlone ? (
        <h1 className="sr-only">{t('title')}</h1>
      ) : (
        <PageHeader
          title={t('title')}
          description={t('notice')}
          actions={
            <>
              {can(CHAT_PERMISSIONS.openChannel) && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setStarting('channel');
                  }}
                >
                  {t('newChannel')}
                </Button>
              )}
              {can(CHAT_PERMISSIONS.startDirect) && (
                <Button
                  onClick={() => {
                    setStarting('dm');
                  }}
                >
                  {t('newMessage')}
                </Button>
              )}
            </>
          }
        />
      )}
      {list.isPending && <Skeleton />}
      {list.error && !list.data && (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      )}
      {list.data && conversations.length === 0 && selectedId === undefined && (
        <EmptyState title={t('none')} description={t('noneHint')} />
      )}
      {list.data && (conversations.length > 0 || selectedId !== undefined) && (
        <div className={`${FRAME} ${isAlone ? WHOLE_PHONE : BESIDE_HEADER}`}>
          {showsList && (
            <div className="flex min-h-0 w-full shrink-0 flex-col md:w-72 md:border-e md:border-card-line lg:w-80">
              <ConversationList
                projectId={projectId}
                conversations={conversations}
                selectedId={selectedId}
                hasMore={list.hasNextPage}
                isLoadingMore={list.isFetchingNextPage}
                onMore={() => void list.fetchNextPage()}
              />
            </div>
          )}
          {showsThread && selected !== null && (
            <ConversationView
              key={selected.id}
              scope={user}
              projectId={projectId}
              userId={user.userId}
              conversation={selected}
            />
          )}
          {showsThread && selected === null && selectedId === undefined && (
            <p className="m-auto p-4 text-text-muted">{t('pick')}</p>
          )}
          {showsThread && selected === null && selectedId !== undefined && (
            <Unreachable projectId={projectId} conversation={byId} />
          )}
        </div>
      )}
      {starting !== null && (
        <NewConversationDialog
          scope={user}
          projectId={projectId}
          kind={starting}
          onClose={() => {
            setStarting(null);
          }}
          onStarted={(conversation) => {
            setStarting(null);
            setOpened(conversation);
            void navigate({
              to: CONVERSATION_PATH,
              params: { projectId, conversationId: conversation.id },
            });
          }}
        />
      )}
    </>
  );
}

/** The address names a conversation that did not come: still reading, refused, or failed. */
function Unreachable({
  projectId,
  conversation,
}: {
  readonly projectId: string;
  readonly conversation: ReturnType<typeof useConversation>;
}) {
  const { t } = useTranslation('chat');
  if (conversation.error === null) {
    return (
      <div className="flex-1 p-4">
        <Skeleton />
      </div>
    );
  }
  const isAbsent = conversation.error instanceof ApiError && conversation.error.status === 404;
  return (
    <div className="m-auto flex flex-col items-center gap-3 p-4 text-center">
      {isAbsent ? (
        <p className="text-text-muted">{t('unavailable')}</p>
      ) : (
        <ErrorState error={conversation.error} onRetry={() => void conversation.refetch()} />
      )}
      <Link
        to="/projects/$projectId/chat"
        params={{ projectId }}
        className={buttonStyles('secondary')}
      >
        {t('back')}
      </Link>
    </div>
  );
}
