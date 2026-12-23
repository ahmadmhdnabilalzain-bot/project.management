import type { BlockerDetail, BlockerDirectory } from '@pm/contracts';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, buttonStyles, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { CommandError, isOvertaken } from './command-error';
import { ImpactFields, Part, PlaceField, TitleFields } from './form-fields';
import {
  checkEdit,
  editBody,
  rebase,
  valuesOf,
  type Editable,
  type Errors,
  type Values,
} from './form-model';
import { RECORD_PATH, REGISTER_PATH } from './paths';
import { useBlocker, useDirectory, useEdit } from './queries';

/** Changing the words, the impact or the place of an open blocker. */
export function EditBlockerPage() {
  const { t } = useTranslation('blockers');
  const projectId = useProjectId() ?? '';
  const { blockerId = '' }: { blockerId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const record = useBlocker(user, projectId, blockerId);
  const directory = useDirectory(user, projectId);
  const blocker = record.data;
  const title = t('form.editTitle', { ref: blocker?.ref ?? '' });
  useDocumentTitle(title);
  const error = record.error ?? directory.error;

  if (error && (!blocker || !directory.data)) {
    return (
      <ErrorState
        title={t('record.errorTitle')}
        error={error}
        onRetry={() => {
          void record.refetch();
          void directory.refetch();
        }}
      />
    );
  }
  if (!blocker || !directory.data) return <Skeleton />;
  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: t('record.back'), to: REGISTER_PATH.replace('$projectId', projectId) },
          { label: blocker.ref },
        ]}
      />
      <EditForm projectId={projectId} blocker={blocker} directory={directory.data} />
    </>
  );
}

interface Start {
  /** What the person's changes are measured against. */
  readonly base: Values;
  /** The version of the record on screen: a save says which it was made on. */
  readonly rowVersion: number;
}

function EditForm({
  projectId,
  blocker,
  directory,
}: {
  readonly projectId: string;
  readonly blocker: BlockerDetail;
  readonly directory: BlockerDirectory;
}) {
  const { t } = useTranslation('blockers');
  const user = useSignedInUser();
  const navigate = useNavigate();
  const save = useEdit(user, projectId, blocker.id);
  const [start, setStart] = useState<Start>(() => ({
    base: valuesOf(blocker),
    rowVersion: blocker.rowVersion,
  }));
  const [values, setValues] = useState(start.base);
  const [errors, setErrors] = useState<Errors>({});
  const [conflict, setConflict] = useState<readonly Editable[]>();
  const [isUnchanged, setUnchanged] = useState(false);
  const isBehind = save.error !== null && isOvertaken(save.error);

  // Someone else saved: the form takes their change where the person made none of their own.
  if (isBehind && blocker.rowVersion !== start.rowVersion) {
    const next = valuesOf(blocker);
    const merged = rebase(values, start.base, next);
    setStart({ base: next, rowVersion: blocker.rowVersion });
    setValues(merged.values);
    setConflict(merged.both);
  }

  const done = () => {
    void navigate({ to: RECORD_PATH, params: { projectId, blockerId: blocker.id } });
  };
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const found = checkEdit(values, blocker.wbsNodeId !== null);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const body = editBody(values, start.base);
    setUnchanged(Object.keys(body).length === 0);
    if (Object.keys(body).length === 0) return;
    save.mutate({ body, rowVersion: start.rowVersion }, { onSuccess: done });
  };
  const props = {
    values,
    errors,
    directory,
    onChange: (change: Partial<Values>) => {
      setValues((current) => ({ ...current, ...change }));
    },
  };
  const fieldName = (field: Editable) =>
    t(
      `form.${
        (
          {
            titleEn: 'titleEn',
            titleAr: 'titleAr',
            description: 'description',
            impactLevel: 'impact',
            locationId: 'place',
            crewIdleCount: 'crew',
            estimatedDelayDays: 'delay',
          } as const
        )[field]
      }`,
    );
  const mayEdit = blocker.actions.includes('edit');

  return (
    <form noValidate onSubmit={submit} className="flex max-w-4xl flex-col gap-5">
      <Part title={t('form.what')}>
        <TitleFields {...props} />
      </Part>
      <Part title={t('form.where')}>
        <PlaceField {...props} keep={blocker.locationId} />
      </Part>
      <Part title={t('form.when')}>
        <ImpactFields {...props} />
      </Part>
      {conflict !== undefined && (
        <div role="alert" className="text-sm text-critical">
          <p>{t('form.changed')}</p>
          {conflict.length > 0 && (
            <p>{t('form.both', { fields: conflict.map(fieldName).join(', ') })}</p>
          )}
        </div>
      )}
      {!mayEdit && (
        <p role="alert" className="text-sm text-critical">
          {t('form.notAllowed')}
        </p>
      )}
      {isUnchanged && <p role="status">{t('form.noChange')}</p>}
      {save.error && !isBehind && <CommandError error={save.error} />}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" isLoading={save.isPending} disabled={!mayEdit}>
          {t('form.save')}
        </Button>
        <Link
          to={RECORD_PATH}
          params={{ projectId, blockerId: blocker.id }}
          className={buttonStyles('secondary')}
        >
          {t('form.cancel')}
        </Link>
      </div>
    </form>
  );
}
