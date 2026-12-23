import { type BlockerChoices } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApiClient } from '../../api/api-client-context';
import { ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { BlockerForm, EMPTY_FIELDS, type Fields } from './blocker-form';
import type { Draft, Outbox } from './offline/outbox';
import { draftsChanged, type BlockerDraft } from './offline/session';
import { startSending } from './sender';
import { useBlockerChoices, useDrafts } from './use-drafts';
import { WaitingList } from './waiting-list';

export function BlockersPage() {
  const { t } = useTranslation('blockers');
  const params: { projectId?: string } = useParams({ strict: false });
  const projectId = params.projectId ?? '';
  useDocumentTitle(t('title'));
  const choices = useBlockerChoices(projectId);
  const { outbox, drafts, error } = useDrafts(projectId);
  const client = useApiClient();
  // Sent from the page's own code too: a part that failed to load without a signal stays failed
  // until a reload, and whoever can write here must also be able to send.
  useEffect(() => startSending(client), [client]);

  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      {outbox && drafts && choices.data ? (
        <Workspace projectId={projectId} choices={choices.data} outbox={outbox} drafts={drafts} />
      ) : error || choices.error ? (
        <ErrorState title={t('unavailable')} error={error ?? choices.error} />
      ) : (
        <Skeleton className="h-64" />
      )}
    </>
  );
}

interface WorkspaceProps {
  readonly projectId: string;
  readonly choices: BlockerChoices;
  readonly outbox: Outbox<BlockerDraft>;
  readonly drafts: readonly Draft<BlockerDraft>[];
}

function Workspace({ projectId, choices, outbox, drafts }: WorkspaceProps) {
  const [editing, setEditing] = useState<{ id: string; fields: Fields }>();
  // What was being written when the tab closed or the battery died comes back into the form.
  const unfinished = drafts.find((draft) => draft.state === 'writing' && draft.content !== null);
  const open =
    editing ??
    (unfinished?.content ? { id: unfinished.clientId, fields: unfinished.content } : undefined);
  const [fresh, setFresh] = useState(() => crypto.randomUUID());
  const id = open?.id ?? fresh;

  return (
    <div className="flex flex-col gap-4">
      <BlockerForm
        key={id}
        clientId={id}
        projectId={projectId}
        initial={open?.fields ?? EMPTY_FIELDS}
        choices={choices}
        outbox={outbox}
        done={() => {
          setEditing(undefined);
          setFresh(crypto.randomUUID());
        }}
      />
      <WaitingList
        // One that can no longer be read is listed too, or it could never be removed.
        drafts={drafts.filter((draft) => draft.state !== 'writing' || draft.content === null)}
        onEdit={(draft) => {
          if (draft.content) setEditing({ id: draft.clientId, fields: draft.content });
        }}
        onDelete={(draft) => {
          void outbox.remove(draft.clientId).then(draftsChanged);
        }}
      />
    </div>
  );
}
