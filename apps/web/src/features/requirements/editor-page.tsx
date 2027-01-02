import type { RequirementDraft } from '@pm/contracts';
import { useBlocker, useParams } from '@tanstack/react-router';
import { useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { ClauseFields } from './clause-fields';
import { HeaderFields } from './header-fields';
import { IssueDialog } from './issue-dialog';
import { CertificateFields, MakerFields } from './list-fields';
import { emptyCertificate, emptyClause, emptyMaker } from './model';
import { REGISTER_PATH } from './paths';
import { REQUIREMENT_PERMISSIONS } from './permissions';
import { useDraft, useSaveDraft, useSystems } from './queries';
import { RowSection } from './row-section';
import { SaveFailure } from './save-failure';
import { useDraftForm } from './use-draft-form';

/** The draft of one system. The form starts from what was read and is sent back whole. */
export function EditorPage() {
  const { t } = useTranslation('document-control');
  const { systemCode = '' }: { systemCode?: string } = useParams({ strict: false });
  useDocumentTitle(systemCode);
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const draft = useDraft(user, projectId, systemCode);
  // Saving or a conflict starts the form afresh from the server's version.
  const [restarts, setRestarts] = useState(0);

  if (draft.data === undefined) {
    // A later read that fails leaves the open form, and what was typed in it.
    return draft.error ? (
      <ErrorState error={draft.error} onRetry={() => void draft.refetch()} />
    ) : (
      <Skeleton />
    );
  }
  return (
    <Editor
      key={`${systemCode}:${String(restarts)}`}
      projectId={projectId}
      draft={draft.data}
      title={t('requirements.draftOf', { code: draft.data.systemCode })}
      onReload={() => {
        void draft.refetch().then(() => {
          setRestarts((count) => count + 1);
        });
      }}
    />
  );
}

function Editor({
  projectId,
  draft,
  title,
  onReload,
}: {
  readonly projectId: string;
  readonly draft: RequirementDraft;
  readonly title: string;
  readonly onReload: () => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const can = useCan();
  const save = useSaveDraft(user, projectId);
  const systems = useSystems(user, projectId);
  const issued = systems.data?.data.find((row) => row.systemCode === draft.systemCode);
  const { form, errors, isDirty, change, changeRow, check, markSaved } = useDraftForm(draft);
  const [version, setVersion] = useState(draft.rowVersion);
  const [isIssuing, setIssuing] = useState(false);
  const leaving = useBlocker({
    shouldBlockFn: () => isDirty,
    enableBeforeUnload: () => isDirty,
    withResolver: true,
  });

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const checked = check();
    if (checked === undefined) return;
    save.mutate(
      { systemCode: draft.systemCode, version, body: checked.body },
      {
        // Only the version is taken over: the form may have been typed in meanwhile.
        onSuccess: (saved) => {
          setVersion(saved.rowVersion);
          markSaved(checked.sent);
        },
      },
    );
  };

  const listError = (list: 'clauses' | 'makers') =>
    errors.has(`body.${list}`) && (
      <p role="alert" className="text-critical">
        {t(`requirements.error.${list}Twice`)}
      </p>
    );

  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: t('requirements.title'), to: REGISTER_PATH.replace('$projectId', projectId) },
          { label: draft.systemCode },
        ]}
      />
      <form noValidate onSubmit={submit} className="flex flex-col gap-6">
        <div className="grid gap-3 md:grid-cols-2">
          <HeaderFields projectId={projectId} values={form} errors={errors} onChange={change} />
        </div>
        <RowSection
          heading={t('requirements.clauses')}
          add={t('requirements.clause.add')}
          rows={form.clauses}
          onAdd={() => {
            change({ clauses: [...form.clauses, emptyClause()] });
          }}
          row={(clause, index) => (
            <ClauseFields
              key={clause.key}
              index={index}
              clause={clause}
              errors={errors}
              onChange={(changes) => {
                changeRow('clauses', clause.key, changes);
              }}
              onRemove={() => {
                changeRow('clauses', clause.key, null);
              }}
            />
          )}
        >
          {listError('clauses')}
        </RowSection>
        <RowSection
          heading={t('requirements.makers')}
          add={t('requirements.maker.add')}
          rows={form.makers}
          onAdd={() => {
            change({ makers: [...form.makers, emptyMaker()] });
          }}
          row={(maker, index) => (
            <MakerFields
              key={maker.key}
              index={index}
              row={maker}
              errors={errors}
              onChange={(changes) => {
                changeRow('makers', maker.key, changes);
              }}
              onRemove={() => {
                changeRow('makers', maker.key, null);
              }}
            />
          )}
        >
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              className="size-5 accent-accent"
              checked={form.orEqual}
              onChange={(event) => {
                change({ orEqual: event.target.checked });
              }}
            />
            {t('requirements.orEqual')}
          </label>
          {listError('makers')}
        </RowSection>
        <RowSection
          heading={t('requirements.certificates')}
          add={t('requirements.certificate.add')}
          rows={form.certificates}
          onAdd={() => {
            change({ certificates: [...form.certificates, emptyCertificate()] });
          }}
          row={(certificate, index) => (
            <CertificateFields
              key={certificate.key}
              index={index}
              row={certificate}
              errors={errors}
              onChange={(changes) => {
                changeRow('certificates', certificate.key, changes);
              }}
              onRemove={() => {
                changeRow('certificates', certificate.key, null);
              }}
            />
          )}
        />
        {save.error && <SaveFailure error={save.error} isDirty={isDirty} onReload={onReload} />}
        {errors.size > 0 && (
          <p role="alert" className="text-critical">
            {t('requirements.error.summary')}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" isLoading={save.isPending}>
            {t('requirements.save')}
          </Button>
          {can(REQUIREMENT_PERMISSIONS.issue) && (
            <Button
              variant="secondary"
              disabled={isDirty || save.isPending || systems.data === undefined}
              onClick={() => {
                setIssuing(true);
              }}
            >
              {t('requirements.issue.open')}
            </Button>
          )}
          <p role="status" className="text-sm text-text-muted">
            {isDirty ? t('requirements.unsaved') : save.isSuccess ? t('requirements.saved') : ''}
          </p>
        </div>
      </form>
      {isIssuing && (
        <IssueDialog
          projectId={projectId}
          systemCode={draft.systemCode}
          isChange={issued !== undefined}
          onClose={() => {
            setIssuing(false);
          }}
        />
      )}
      {leaving.status === 'blocked' && (
        <Dialog
          isOpen
          title={t('requirements.leave.title')}
          onClose={leaving.reset}
          footer={
            <>
              <Button variant="danger" onClick={leaving.proceed}>
                {t('requirements.leave.discard')}
              </Button>
              <Button variant="secondary" data-autofocus onClick={leaving.reset}>
                {t('requirements.leave.stay')}
              </Button>
            </>
          }
        />
      )}
    </>
  );
}
