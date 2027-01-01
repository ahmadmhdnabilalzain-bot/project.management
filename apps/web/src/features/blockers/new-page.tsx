import type { BlockerDirectory } from '@pm/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApiClient } from '../../api/api-client-context';
import { ApiError } from '../../api/errors';
import { ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { NotFoundPage } from '../../routes/not-found-page';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { emptyValues } from './form-model';
import { NewForm } from './new-form';
import type { Draft, Outbox } from './offline/outbox';
import { draftsChanged, type BlockerDraft } from './offline/session';
import { REGISTER_PATH } from './paths';
import { BLOCKER_PERMISSIONS } from './permissions';
import { startSending } from './sender';
import { useBlockerChoices, useDrafts } from './use-drafts';
import { WaitingList } from './waiting-list';

/** Raising a blocker: who is stopped, by whom, where, and by when it must be cleared. */
export function NewBlockerPage() {
  const projectId = useProjectId() ?? '';
  const client = useApiClient();
  const choices = useBlockerChoices(projectId);
  const device = useDrafts(projectId);
  // Sent from the page's own code too: a part that failed to load without a signal stays failed
  // until a reload, and whoever can write here must also be able to send.
  useEffect(() => startSending(client), [client]);
  // An answer that refuses is not a lost signal. Hidden and missing look the same.
  const refusal = choices.error;
  const refused = refusal instanceof ApiError && (refusal.status === 404 || refusal.status === 403);
  if (refused) {
    return <NotFoundPage />;
  }

  if (choices.data === null) return <NotFoundPage />;
  return (
    <RaisePage
      projectId={projectId}
      directory={choices.data}
      error={device.error ?? choices.error}
      outbox={device.outbox}
      drafts={device.drafts}
    />
  );
}

interface RaisePageProps {
  readonly projectId: string;
  readonly directory: BlockerDirectory | undefined;
  readonly outbox: Outbox<BlockerDraft> | undefined;
  readonly drafts: readonly Draft<BlockerDraft>[] | undefined;
  readonly error: Error | null;
}

/** Its own component, so that the title is set again when it takes the place of "Page not found". */
function RaisePage({ projectId, directory, outbox, drafts, error }: RaisePageProps) {
  const { t } = useTranslation('blockers');
  useDocumentTitle(t('form.newTitle'));
  const can = useCan();

  return (
    <>
      <PageHeader
        title={t('form.newTitle')}
        description={t('offline.description')}
        // A role may raise and read no register: it is not led to a page it cannot open.
        {...(can(BLOCKER_PERMISSIONS.view) && {
          breadcrumbs: [
            { label: t('record.back'), to: REGISTER_PATH.replace('$projectId', projectId) },
            { label: t('form.newTitle') },
          ],
        })}
      />
      {outbox && drafts && directory ? (
        <Workspace projectId={projectId} directory={directory} outbox={outbox} drafts={drafts} />
      ) : error ? (
        <ErrorState title={t('offline.unavailable')} error={error} />
      ) : (
        <Skeleton className="h-64" />
      )}
    </>
  );
}

interface WorkspaceProps {
  readonly projectId: string;
  readonly directory: BlockerDirectory;
  readonly outbox: Outbox<BlockerDraft>;
  readonly drafts: readonly Draft<BlockerDraft>[];
}

function Workspace({ projectId, directory, outbox, drafts }: WorkspaceProps) {
  const [editing, setEditing] = useState<{ id: string; values: BlockerDraft }>();
  // What was being written when the tab closed or the battery died comes back into the form.
  const unfinished = drafts.find((draft) => draft.state === 'writing' && draft.content !== null);
  const open =
    editing ??
    (unfinished?.content ? { id: unfinished.clientId, values: unfinished.content } : undefined);
  const [fresh, setFresh] = useState(() => crypto.randomUUID());
  const id = open?.id ?? fresh;

  return (
    <div className="flex flex-col gap-5">
      <NewForm
        key={id}
        clientId={id}
        projectId={projectId}
        initial={open?.values ?? emptyValues(directory.me.organisationId)}
        directory={directory}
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
          if (draft.content) setEditing({ id: draft.clientId, values: draft.content });
        }}
        onDelete={(draft) => {
          void outbox.remove(draft.clientId).then(draftsChanged);
        }}
      />
    </div>
  );
}
