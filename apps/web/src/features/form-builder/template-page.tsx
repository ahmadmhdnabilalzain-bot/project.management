import type { FormDefinitionDetailResponse } from '@pm/contracts';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Button, buttonStyles, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useCompanyCan } from '../../shell/company-permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useSignedInUser } from '../auth/session-context';
import { useWords } from '../forms/words';
import { Editor } from './editor';
import { copyOf, editableDocument, type EditableDocument } from './model';
import { LIBRARY_PATH, TEMPLATE_PATH } from './paths';
import { TEMPLATE_PERMISSIONS } from './permissions';
import { Preview } from './preview';
import { useCreateTemplate, useDraft, useTemplate, useVersion } from './queries';
import { Versions } from './versions';

export function TemplatePage() {
  const { definitionId = '' }: { definitionId?: string } = useParams({ strict: false });
  // A copy opens another template on this same route: nothing typed may carry over.
  return <Template key={definitionId} definitionId={definitionId} />;
}

function Template({ definitionId }: { readonly definitionId: string }) {
  const { t } = useTranslation('formBuilder');
  const words = useWords();
  const user = useSignedInUser();
  const template = useTemplate(user, definitionId);
  const isShipped = template.data?.origin === 'system';
  const draft = useDraft(user, definitionId, template.data?.origin === 'tenant');
  // A shipped template has no draft: its newest version is what there is to show.
  const shipped = useVersion(user, isShipped ? template.data?.versions[0]?.id : undefined);
  const document: unknown = draft.data?.document ?? shipped.data?.document;
  const editable = editableDocument(document);
  const title = editable === null ? t('editor.heading') : words(editable.title);
  useDocumentTitle(title || t('library.untitled'));

  const error = template.error ?? draft.error ?? shipped.error;
  if (error !== null) {
    return (
      <>
        <PageHeader title={t('editor.heading')} />
        <ErrorState title={t('editor.failed')} error={error} />
      </>
    );
  }
  if (template.data === undefined || document === undefined) {
    return <Skeleton className="h-64" />;
  }
  return (
    <>
      <PageHeader
        title={title || t('library.untitled')}
        actions={
          <Link to={LIBRARY_PATH} className={buttonStyles('secondary')}>
            {t('editor.back')}
          </Link>
        }
      />
      {draft.data !== undefined && editable !== null ? (
        <Editor definitionId={definitionId} draft={draft.data} initial={editable} />
      ) : (
        <ReadOnly template={template.data} document={document} editable={editable} />
      )}
      <Versions versions={template.data.versions} />
    </>
  );
}

function ReadOnly({
  template,
  document,
  editable,
}: {
  readonly template: FormDefinitionDetailResponse;
  readonly document: unknown;
  readonly editable: EditableDocument | null;
}) {
  const { t } = useTranslation('formBuilder');
  const may = useCompanyCan();
  const navigate = useNavigate();
  const create = useCreateTemplate(useSignedInUser());
  const isShipped = template.origin === 'system';
  return (
    <div className="flex flex-col gap-4">
      <p>{t(isShipped ? 'editor.shipped' : 'editor.advanced')}</p>
      {create.error !== null && <ErrorState title={t('failed')} error={create.error} />}
      {isShipped && editable !== null && may(TEMPLATE_PERMISSIONS.create) && (
        <Button
          className="self-start"
          isLoading={create.isPending}
          onClick={() => {
            create.mutate(copyOf(editable), {
              onSuccess: ({ id }) =>
                void navigate({ to: TEMPLATE_PATH, params: { definitionId: id } }),
            });
          }}
        >
          {t('editor.copy')}
        </Button>
      )}
      <Preview document={document} />
    </div>
  );
}
