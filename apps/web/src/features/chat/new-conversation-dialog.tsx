import { CHAT_CHANNEL_TITLE_MAX, type ChatConversation } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ProjectScope } from '../../api/query-keys';
import { Button, Dialog, ErrorState, Skeleton, TextField } from '../../components/ui';
import { matchesPerson, PersonLines } from './people';
import { PersonAvatar } from './person-avatar';
import { Problem } from './problem';
import { useRecipients, useStartConversation } from './queries';

const FORM_ID = 'new-chat-channel';
const ROW = 'flex min-h-14 w-full items-center gap-3 px-1 py-2 text-start hover:bg-accent-soft';

/**
 * A direct message starts by choosing a person; a channel by naming it and ticking people. Only
 * people the server says this reader may write to are listed.
 */
export function NewConversationDialog({
  scope,
  projectId,
  kind,
  onClose,
  onStarted,
}: {
  readonly scope: ProjectScope;
  readonly projectId: string;
  readonly kind: ChatConversation['kind'];
  readonly onClose: () => void;
  readonly onStarted: (conversation: ChatConversation) => void;
}) {
  const { t } = useTranslation('chat');
  const recipients = useRecipients(scope, projectId, true);
  const start = useStartConversation(scope, projectId);
  const [typed, setTyped] = useState('');
  const [title, setTitle] = useState('');
  const [titleError, setTitleError] = useState(false);
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const shown = (recipients.data ?? []).filter((person) => matchesPerson(person, typed));
  const isChannel = kind === 'channel';

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={isChannel ? t('newChannel') : t('newMessage')}
      appliesAtOnce={!isChannel}
      hasEntries={chosen.length > 0}
      footer={
        isChannel ? (
          <>
            <Button variant="secondary" onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button type="submit" form={FORM_ID} isLoading={start.isPending}>
              {t('create')}
            </Button>
          </>
        ) : undefined
      }
    >
      {isChannel && (
        <form
          id={FORM_ID}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (title.trim() === '') {
              setTitleError(true);
              return;
            }
            start.mutate(
              { kind: 'channel', title: title.trim(), memberIds: chosen },
              { onSuccess: onStarted },
            );
          }}
        >
          <TextField
            label={t('channelName')}
            required
            data-autofocus
            maxLength={CHAT_CHANNEL_TITLE_MAX}
            value={title}
            error={titleError ? t('nameNeeded') : undefined}
            onChange={(event) => {
              setTitle(event.target.value);
              setTitleError(false);
            }}
          />
        </form>
      )}
      <Problem error={start.error} />
      <TextField
        label={t('findPerson')}
        type="search"
        className="my-2"
        value={typed}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
      />
      {recipients.isPending && <Skeleton />}
      {recipients.error && (
        <ErrorState error={recipients.error} onRetry={() => void recipients.refetch()} />
      )}
      {recipients.data && shown.length === 0 && (
        <p className="py-3 text-text-muted">{t('noPeople')}</p>
      )}
      <ul aria-label={t('people')} className="max-h-72 divide-y divide-card-line overflow-y-auto">
        {shown.map((person) => (
          <li key={person.userId}>
            {isChannel ? (
              <label className={ROW}>
                <input
                  type="checkbox"
                  className="size-5 shrink-0 accent-accent"
                  checked={chosen.includes(person.userId)}
                  onChange={(event) => {
                    setChosen((held) =>
                      event.target.checked
                        ? [...held, person.userId]
                        : held.filter((id) => id !== person.userId),
                    );
                  }}
                />
                <PersonLines person={person} />
              </label>
            ) : (
              <button
                type="button"
                className={ROW}
                disabled={start.isPending}
                onClick={() => {
                  start.mutate({ kind: 'dm', userId: person.userId }, { onSuccess: onStarted });
                }}
              >
                <PersonAvatar id={person.userId} name={person.name} />
                <PersonLines person={person} />
              </button>
            )}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
