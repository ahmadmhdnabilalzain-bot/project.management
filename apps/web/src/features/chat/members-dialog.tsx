import type { ChatMember } from '@pm/contracts';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ProjectScope } from '../../api/query-keys';
import {
  type Action,
  ActionMenu,
  Button,
  Dialog,
  ErrorState,
  Select,
  Skeleton,
} from '../../components/ui';
import { PersonLines, useCompanyName } from './people';
import { PersonAvatar } from './person-avatar';
import { Problem } from './problem';
import { useChangeMember, useMembers } from './queries';

export function MembersDialog({
  scope,
  projectId,
  userId,
  conversationId,
  onClose,
}: {
  readonly scope: ProjectScope;
  readonly projectId: string;
  readonly userId: string | null;
  readonly conversationId: string;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('chat');
  const company = useCompanyName();
  const navigate = useNavigate();
  const members = useMembers(scope, projectId, conversationId);
  const list = members.data?.items ?? [];
  const addable = members.data?.addable ?? [];
  const change = useChangeMember(scope, projectId, conversationId);
  const [chosen, setChosen] = useState('');
  // The one to be taken out, or the caller leaving, waiting for a yes.
  const [ending, setEnding] = useState<ChatMember | 'self' | null>(null);

  const leave = () => {
    if (userId === null) return;
    change.mutate(
      { userId, role: 'none' },
      {
        onSuccess: () => {
          void navigate({ to: '/projects/$projectId/chat', params: { projectId } });
        },
      },
    );
  };
  const end = () => {
    if (ending === 'self') leave();
    else if (ending !== null) change.mutate({ userId: ending.userId, role: 'none' });
    setEnding(null);
  };
  const markOf = (member: ChatMember): string | undefined => {
    const marks = [
      member.userId === userId ? t('you') : null,
      member.role === 'admin' ? t('admin') : null,
      member.active ? null : t('gone'),
    ].filter((mark) => mark !== null);
    return marks.length === 0 ? undefined : marks.join(' · ');
  };
  const actionsOn = (member: ChatMember): readonly Action[] => {
    // What may be changed is the server's answer; it is `false` for everybody but an administrator.
    if (!member.mayRemove) return [];
    const promote: Action = {
      label: t('makeAdmin'),
      onSelect: () => {
        change.mutate({ userId: member.userId, role: 'admin' });
      },
    };
    const takeOut: Action = {
      label: t('removeMember'),
      onSelect: () => {
        setEnding(member);
      },
    };
    return [
      ...(member.role !== 'admin' && member.active ? [promote] : []),
      takeOut,
    ];
  };

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('members')}
      appliesAtOnce
      footer={
        ending === null ? (
          <Button
            variant="danger"
            isLoading={change.isPending}
            onClick={() => {
              setEnding('self');
            }}
          >
            {t('leave')}
          </Button>
        ) : (
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setEnding(null);
              }}
            >
              {t('cancel')}
            </Button>
            <Button variant="danger" onClick={end}>
              {ending === 'self' ? t('leaveConfirm') : t('remove')}
            </Button>
          </>
        )
      }
    >
      {members.isPending && <Skeleton />}
      {members.error && !members.data && (
        <ErrorState error={members.error} onRetry={() => void members.refetch()} />
      )}
      <Problem error={change.error} />
      {ending !== null && (
        <p role="alert" className="mb-2 rounded-control bg-surface-2 p-3 text-sm font-medium">
          {ending === 'self' ? t('leaveAsk') : t('removeMemberAsk', { name: ending.name })}
        </p>
      )}
      <ul className="flex flex-col divide-y divide-card-line">
        {list.map((member) => {
          const actions = actionsOn(member);
          return (
            <li key={member.userId} className="flex items-center gap-3 py-2">
              <PersonAvatar id={member.userId} name={member.name} />
              <span className="min-w-0 flex-1">
                <PersonLines person={member} mark={markOf(member)} />
              </span>
              {actions.length > 0 && (
                <ActionMenu label={t('actionsFor', { name: member.name })} actions={actions} />
              )}
            </li>
          );
        })}
      </ul>
      {members.data?.ownCompanyOnly && (
        <p className="mt-3 text-sm text-text-muted">{t('ownCompanyOnly')}</p>
      )}
      {addable.length > 0 && (
        <form
          className="mt-3 flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            change.mutate({ userId: chosen, role: 'member' });
            setChosen('');
          }}
        >
          <Select
            label={t('addPerson')}
            placeholder={t('choosePerson')}
            className="min-w-0 flex-1"
            value={chosen}
            onChange={(event) => {
              setChosen(event.target.value);
            }}
            options={addable.map((person) => ({
              value: person.userId,
              label: `${person.name} · ${company(person)}`,
            }))}
          />
          <Button type="submit" variant="secondary" aria-disabled={chosen === ''}>
            {t('add')}
          </Button>
        </form>
      )}
    </Dialog>
  );
}
