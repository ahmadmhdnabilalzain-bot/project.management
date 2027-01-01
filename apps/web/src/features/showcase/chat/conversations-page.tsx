import { Link } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { cx } from '../../../components/ui/class-names';
import { useMediaQuery } from '../../../components/ui';
import { ChevronIcon, SheetIcon } from '../../../components/ui/icons';
import { useFormatters } from '../../../i18n/use-formatters';
import { useProjectId } from '../../../shell/use-project-id';
import { NotFoundPage } from '../../../routes/not-found-page';
import { Avatar } from '../../../shell/avatar';
import type { PageProps } from '../define-area';
import { asDate } from '../seed';
import { ShowcaseHeader } from '../ui';
import { showcaseHref } from '../ui/record-link';
import { useViewer } from '../viewer';
import { useChatData, type ChatData } from './data';
import { conversationsFor, lastMessage, type Conversation } from './model';
import { RecordReference } from './record-reference';
import { recordOf } from './records';
import { chatPage } from './strings';
import { TaskCard } from './task-card';

const personOf = (data: ChatData, id: string) => data.parties.personas.find((p) => p.id === id);
const companyOf = (data: ChatData, id: string | undefined) =>
  data.parties.companies.find((c) => c.id === id)?.name;

function ConversationList({
  data,
  conversations,
  selected,
}: {
  readonly data: ChatData;
  readonly conversations: readonly Conversation[];
  readonly selected: string | undefined;
}) {
  const { t, i18n } = useTranslation('showcase-chat');
  const format = useFormatters();
  const projectId = useProjectId() ?? '';
  const language = i18n.resolvedLanguage === 'ar' ? 'ar' : 'en';
  return (
    <>
      {(['channel', 'record'] as const).map((kind) => {
        const rows = conversations.filter((c) => c.kind === kind);
        if (rows.length === 0) return null;
        return (
          <section key={kind} aria-labelledby={`chat-${kind}`}>
            <h2
              id={`chat-${kind}`}
              className="border-b border-divider bg-surface-2 px-4 py-2 text-xs font-medium text-text-muted"
            >
              {t(`list.${kind}`)}
            </h2>
            <ul>
              {rows.map((conversation) => {
                const last = lastMessage(conversation);
                const isSelected = conversation.id === selected;
                return (
                  <li key={conversation.id} className="border-b border-divider">
                    <Link
                      data-conversation={conversation.id}
                      to={showcaseHref(projectId, `chat/conversations/${conversation.id}`)}
                      aria-current={isSelected ? 'page' : undefined}
                      className={cx(
                        'flex min-h-11 flex-col gap-1 px-4 py-3 hover:bg-surface-2',
                        isSelected && 'bg-accent-soft hover:bg-accent-soft',
                      )}
                    >
                      <span className="flex items-baseline justify-between gap-3">
                        <span className="line-clamp-2 font-medium">
                          {conversation.title[language]}
                        </span>
                        {last && (
                          <span className="shrink-0 text-xs text-text-muted">
                            {last.sent_day === 0 ? last.at : format.date(asDate(last.sent_date))}
                          </span>
                        )}
                      </span>
                      {last && (
                        <span dir="auto" className="truncate text-sm text-text-muted">
                          {personOf(data, last.author)?.name}:{' '}
                          {language === 'ar' ? last.body_ar : last.body}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </>
  );
}

function Messages({
  data,
  conversation,
}: {
  readonly data: ChatData;
  readonly conversation: Conversation;
}) {
  const { t, i18n } = useTranslation('showcase-chat');
  const format = useFormatters();
  const arabic = i18n.resolvedLanguage === 'ar';
  const dayLabel = (day: number, date: string) =>
    day === 0 ? t('today') : day === -1 ? t('yesterday') : format.date(asDate(date));
  return (
    <ol className="flex flex-col gap-4">
      {conversation.messages.map((message, index) => {
        const author = personOf(data, message.author);
        const isNewDay = conversation.messages[index - 1]?.sent_day !== message.sent_day;
        return (
          <li key={message.id} className="flex flex-col gap-4">
            {isNewDay && (
              <p className="flex items-center gap-3 text-xs text-text-muted before:h-px before:flex-1 before:bg-divider after:h-px after:flex-1 after:bg-divider">
                {dayLabel(message.sent_day, message.sent_date)}
              </p>
            )}
            <div className="flex gap-3">
              <Avatar name={author?.name ?? null} />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <p className="flex flex-wrap items-baseline gap-x-2">
                  <bdi className="font-medium">{author?.name}</bdi>
                  <bdi className="text-xs text-text-muted">{companyOf(data, author?.company)}</bdi>
                  <bdi dir="ltr" className="text-xs text-text-muted">
                    {message.at}
                  </bdi>
                </p>
                <p dir="auto" className="w-fit max-w-prose break-words">
                  {arabic ? message.body_ar : message.body}
                </p>
                {message.attachments && (
                  <ul className="flex flex-wrap gap-2" aria-label={t('attachments')}>
                    {message.attachments.map((file) => (
                      <li
                        key={file}
                        className="flex min-h-8 max-w-full items-center gap-2 rounded-control border border-divider-strong px-2 text-sm"
                      >
                        <SheetIcon />
                        <bdi dir="ltr" className="truncate">
                          {file}
                        </bdi>
                      </li>
                    ))}
                  </ul>
                )}
                {message.task && <TaskCard data={data} taskId={message.task} />}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function ConversationView({
  data,
  conversation,
}: {
  readonly data: ChatData;
  readonly conversation: Conversation;
}) {
  const { t, i18n } = useTranslation('showcase-chat');
  const language = i18n.resolvedLanguage === 'ar' ? 'ar' : 'en';
  const record = conversation.record ? recordOf(data, conversation.record) : undefined;
  const title = conversation.title[language];
  return (
    <article aria-labelledby="chat-title" className="flex min-h-0 flex-1 flex-col">
      <header className="flex flex-col gap-1 border-b border-divider px-5 py-4">
        <h2 id="chat-title" tabIndex={-1} className="text-lg font-medium">
          {title}
        </h2>
        {record && <RecordReference record={record} />}
        <p className="text-xs text-text-muted">
          {t('members')}:{' '}
          {conversation.members.map((id, index) => (
            <span key={id}>
              {index > 0 && t('listSeparator')}
              <bdi>{personOf(data, id)?.name}</bdi>
            </span>
          ))}
        </p>
      </header>
      <section
        aria-label={t('messages')}
        // A scrolling region has to be reachable by keyboard.
        tabIndex={0}
        // Reversed, so that it opens at the latest message.
        className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto px-5 py-4"
      >
        <Messages data={data} conversation={conversation} />
      </section>
    </article>
  );
}

/** Below this width the list and a conversation take turns, as `lg:` in the classes says. */
const ONE_AT_A_TIME = '(max-width: 1023px)';

/** What was open last. Each address mounts the page anew, so it is kept outside of it. */
let lastOpened: string | undefined;

/** The focus follows: to the heading of an opened conversation, and back to its row. */
function useFocusFollows(recordId: string | undefined) {
  const takesTurns = useMediaQuery(ONE_AT_A_TIME);
  useEffect(() => {
    const from = lastOpened;
    lastOpened = recordId;
    if (!takesTurns || from === recordId) return;
    const target = recordId
      ? document.getElementById('chat-title')
      : document.querySelector<HTMLElement>(`[data-conversation="${from ?? ''}"]`);
    target?.focus();
  }, [recordId, takesTurns]);
}

function Page({ recordId }: PageProps) {
  const { t } = useTranslation('showcase-chat');
  const viewer = useViewer();
  const projectId = useProjectId() ?? '';
  const data = useChatData();
  const conversations = conversationsFor(data.chat, data.parties, viewer?.companyId, new Date());
  useFocusFollows(recordId);
  const opened = conversations.find((c) => c.id === recordId);
  // Somebody else's conversation and one that does not exist look the same.
  if (recordId && !opened) return <NotFoundPage />;
  // A wide screen has room for the latest one beside the list.
  const shown = opened ?? conversations[0];

  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('title')} description={t('description')} />
      {conversations.length === 0 ? (
        <p className="text-text-muted">{t('empty')}</p>
      ) : (
        <div className="grid overflow-hidden rounded-card border border-card-line bg-surface lg:h-[calc(100dvh-15rem)] lg:min-h-[32rem] lg:grid-cols-[minmax(15rem,20rem)_minmax(0,1fr)]">
          <nav
            aria-label={t('list.label')}
            className={cx(
              'min-h-0 overflow-y-auto border-divider lg:border-e',
              opened && 'max-lg:hidden',
            )}
          >
            <ConversationList data={data} conversations={conversations} selected={shown?.id} />
          </nav>
          <div className={cx('flex min-h-0 min-w-0 flex-col', !opened && 'max-lg:hidden')}>
            {opened && (
              <Link
                to={showcaseHref(projectId, 'chat/conversations')}
                className="flex min-h-11 items-center gap-1 border-b border-divider px-4 text-sm text-accent-text lg:hidden"
              >
                <ChevronIcon className="size-4 shrink-0 -scale-x-100 rtl:scale-x-100" />
                {t('back')}
              </Link>
            )}
            {shown && <ConversationView key={shown.id} data={data} conversation={shown} />}
          </div>
        </div>
      )}
    </div>
  );
}

export const ConversationsPage = chatPage(Page);
