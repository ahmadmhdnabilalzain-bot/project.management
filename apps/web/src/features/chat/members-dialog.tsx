import type { ChatMember } from '@pm/contracts';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ProjectScope } from '../../api/query-keys';
import { Button, Dialog, ErrorState, Select, Skeleton } from '../../components/ui';
import { PersonLines, useCompanyName } from './people';
import { Problem } from './problem';
import { useChangeMember, useMembers, useRecipients } from './queries';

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
  const list = members.data ?? [];
  const isAdmin = list.some((one) => one.userId === userId && one.role === 'admin');
  const recipients = useRecipients(scope, projectId, isAdmin);
  const change = useChangeMember(scope, projectId, conversationId);
  const [chosen, setChosen] = useState('');
  const others = (recipients.data ?? []).filter(
    (person) => !list.some((member) => member.userId === person.userId),
  );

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
  const markOf = (member: ChatMember): string | undefined => {
    const marks = [
      member.userId === userId ? t('you') : null,
      member.role === 'admin' ? t('admin') : null,
      member.active ? null : t('gone'),
    ].filter((mark) => mark !== null);
    return marks.length === 0 ? undefined : marks.join(' · ');
  };

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('members')}
      appliesAtOnce
      footer={
        <Button variant="danger" isLoading={change.isPending} onClick={leave}>
          {t('leave')}
        </Button>
      }
    >
      {members.isPending && <Skeleton />}
      {members.error && !members.data && (
        <ErrorState error={members.error} onRetry={() => void members.refetch()} />
      )}
      <Problem error={change.error} />
      <ul className="flex flex-col divide-y divide-card-line">
        {list.map((member) => (
          <li
            key={member.userId}
            className="flex flex-wrap items-center justify-between gap-2 py-2"
          >
            <PersonLines person={member} mark={markOf(member)} />
            {isAdmin && member.userId !== userId && (
              <span className="flex gap-1">
                {member.role !== 'admin' && member.active && (
                  <Button
                    variant="quiet"
                    size="sm"
                    onClick={() => {
                      change.mutate({ userId: member.userId, role: 'admin' });
                    }}
                  >
                    {t('makeAdmin')}
                  </Button>
                )}
                <Button
                  variant="quiet"
                  size="sm"
                  onClick={() => {
                    change.mutate({ userId: member.userId, role: 'none' });
                  }}
                >
                  {t('removeMember')}
                </Button>
              </span>
            )}
          </li>
        ))}
      </ul>
      {isAdmin && others.length > 0 && (
        <form
          className="mt-3 flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const person = others.find((one) => one.userId === chosen) ?? others[0];
            if (person === undefined) return;
            change.mutate({ userId: person.userId, role: 'member' });
            setChosen('');
          }}
        >
          <Select
            label={t('addPerson')}
            className="min-w-0 flex-1"
            value={chosen}
            onChange={(event) => {
              setChosen(event.target.value);
            }}
            options={others.map((person) => ({
              value: person.userId,
              label: `${person.name} · ${company(person)}`,
            }))}
          />
          <Button type="submit" variant="secondary">
            {t('add')}
          </Button>
        </form>
      )}
    </Dialog>
  );
}
