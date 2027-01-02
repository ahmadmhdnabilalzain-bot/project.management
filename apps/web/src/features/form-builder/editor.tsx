import type { FormDraftResponse, LintReportResponse } from '@pm/contracts';
import { useBlocker } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState } from '../../components/ui';
import { useCompanyCan } from '../../shell/company-permissions';
import { useSignedInUser } from '../auth/session-context';
import { useWords } from '../forms/words';
import type { Change } from './field-settings';
import { addSection, issuePlace, type EditableDocument } from './model';
import { TEMPLATE_PERMISSIONS } from './permissions';
import { Preview } from './preview';
import { useCheckDraft, usePublish, useSaveDraft } from './queries';
import { SectionEditor } from './section-editor';
import { WordsFields } from './words-field';

type Notice = 'saved' | 'published' | null;

/** The draft of one template on screen, and the three steps it takes: save, check, publish. */
function useEditor(definitionId: string, draft: FormDraftResponse, initial: EditableDocument) {
  const user = useSignedInUser();
  const save = useSaveDraft(user, definitionId);
  const check = useCheckDraft(definitionId);
  const publish = usePublish(user, definitionId);
  const [document, setDocument] = useState(initial);
  const [saved, setSaved] = useState({ document: initial, rowVersion: draft.rowVersion });
  const [report, setReport] = useState<LintReportResponse | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [isConfirming, setConfirming] = useState(false);
  const isDirty = document !== saved.document;

  const change: Change = (step) => {
    setNotice(null);
    setReport(null);
    setDocument(step);
  };

  /** The row version the server holds for what is on screen. */
  const keep = async (): Promise<number> => {
    if (!isDirty) return saved.rowVersion;
    const { rowVersion } = await save.mutateAsync({ document, rowVersion: saved.rowVersion });
    setSaved({ document, rowVersion });
    return rowVersion;
  };

  const run = (step: () => Promise<void>) => {
    setNotice(null);
    publish.reset();
    // Each failure is shown from its mutation.
    step().catch(() => undefined);
  };

  return {
    document,
    change,
    isDirty,
    report,
    notice,
    isConfirming,
    error: save.error ?? check.error ?? publish.error,
    isBusy: save.isPending || check.isPending || publish.isPending,
    save: () => {
      run(async () => {
        await keep();
        setNotice('saved');
      });
    },
    /** Saves, runs the server's checks and asks before publishing only when they pass. */
    askToPublish: () => {
      run(async () => {
        await keep();
        const found = await check.mutateAsync();
        setReport(found.ok ? null : found);
        setConfirming(found.ok);
      });
    },
    publish: () => {
      run(async () => {
        await publish.mutateAsync(saved.rowVersion);
        // Publishing moves the draft on by one: the next save is built on that.
        setSaved((held) => ({ ...held, rowVersion: held.rowVersion + 1 }));
        setNotice('published');
        setConfirming(false);
      });
    },
    cancel: () => {
      publish.reset();
      setConfirming(false);
    },
  };
}

export function Editor({
  definitionId,
  draft,
  initial,
}: {
  readonly definitionId: string;
  readonly draft: FormDraftResponse;
  readonly initial: EditableDocument;
}) {
  const { t } = useTranslation('formBuilder');
  const may = useCompanyCan();
  const editor = useEditor(definitionId, draft, initial);
  const { document, change } = editor;
  const isSigned = document.sections.some((section) =>
    section.fields.some((field) => field.type === 'signature'),
  );

  useBlocker({
    shouldBlockFn: () => editor.isDirty && !window.confirm(t('editor.leave')),
    enableBeforeUnload: () => editor.isDirty,
    disabled: !editor.isDirty,
  });

  return (
    <div className="grid grid-cols-1 gap-8 xl:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-4">
        <WordsFields
          label={t('editor.formTitle')}
          value={document.title}
          onChange={(title) => {
            change((held) => ({ ...held, title }));
          }}
        />
        {document.sections.map((section, index) => (
          <SectionEditor
            key={section.key}
            section={section}
            index={index}
            count={document.sections.length}
            isSigned={isSigned}
            onChange={change}
          />
        ))}
        <Button
          variant="secondary"
          className="self-start"
          onClick={() => {
            change(addSection);
          }}
        >
          {t('editor.addPart')}
        </Button>
        {editor.report && <Issues report={editor.report} />}
        {editor.error !== null && !editor.isConfirming && (
          <ErrorState title={t('failed')} error={editor.error} headingLevel={2} />
        )}
        <p role="status" className="text-sm text-text-muted">
          {editor.notice === null ? '' : t(`editor.${editor.notice}`)}
          {editor.notice === null && editor.isDirty ? t('editor.unsaved') : ''}
        </p>
        <div className="flex flex-wrap gap-3">
          {may(TEMPLATE_PERMISSIONS.edit) && (
            <Button
              variant="secondary"
              disabled={!editor.isDirty || editor.isBusy}
              onClick={editor.save}
            >
              {t('editor.save')}
            </Button>
          )}
          {may(TEMPLATE_PERMISSIONS.publish) && (
            <Button disabled={editor.isBusy} onClick={editor.askToPublish}>
              {t('editor.publish')}
            </Button>
          )}
        </div>
      </div>
      <section className="min-w-0" aria-label={t('preview.title')}>
        <h2 className="mb-3 text-lg">{t('preview.title')}</h2>
        <Preview document={document} />
      </section>
      {editor.isConfirming && (
        <Dialog
          isOpen
          title={t('publish.title')}
          description={t('publish.body')}
          onClose={editor.cancel}
          isDismissible={!editor.isBusy}
          footer={
            <>
              <Button variant="secondary" onClick={editor.cancel} disabled={editor.isBusy}>
                {t('actions.cancel')}
              </Button>
              <Button isLoading={editor.isBusy} onClick={editor.publish}>
                {t('editor.publish')}
              </Button>
            </>
          }
        >
          {editor.error !== null && (
            <ErrorState title={t('failed')} error={editor.error} headingLevel={3} />
          )}
        </Dialog>
      )}
    </div>
  );
}

/** What the server's checks found, in the reader's language. */
function Issues({ report }: { readonly report: LintReportResponse }) {
  const { t } = useTranslation('formBuilder');
  const words = useWords();
  const said = ({ path, message }: LintReportResponse['issues'][number]) => {
    const { part, line } = issuePlace(path);
    if (part === undefined) return words(message);
    return line === undefined
      ? t('publish.atPart', { part, message: words(message) })
      : t('publish.atLine', { part, line, message: words(message) });
  };
  return (
    <div role="alert" className="rounded-lg border border-critical p-3">
      <p className="font-medium">{t('publish.issues')}</p>
      <ul className="mt-2 list-disc ps-5 text-sm">
        {report.issues.map((issue) => (
          <li key={`${issue.code}:${issue.path.join('.')}`}>{said(issue)}</li>
        ))}
      </ul>
      {report.omitted > 0 && (
        <p className="mt-2 text-sm">{t('publish.more', { count: report.omitted })}</p>
      )}
    </div>
  );
}
