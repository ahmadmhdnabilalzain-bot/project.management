import type { FormSubmissionDetail } from '@pm/contracts';
import { useBlocker } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { FillFailure } from './fill-failure';
import { useFormFiles } from './file-queries';
import { FormSections } from './form-sections';
import { answerErrors, resolve } from './model';
import { FORM_PERMISSIONS } from './permissions';
import { SignDialog } from './sign-dialog';
import { useFill } from './use-fill';
import { useSignedInUser } from '../auth/session-context';

/** Of a group of choices at fault, the chosen one, which is where the keyboard would land too. */
function focusFirstFault(within: HTMLElement | null): void {
  const first = within?.querySelector<HTMLInputElement>('[aria-invalid="true"]');
  if (!first) return;
  const chosen = [...(within?.querySelectorAll<HTMLInputElement>('input:checked') ?? [])].find(
    (input) => input.name === first.name,
  );
  const target = chosen ?? first;
  target.focus({ preventScroll: true });
  // The middle of the screen is clear of the header and of the buttons.
  target.scrollIntoView({ block: 'center' });
}

/** A draft being filled in: save it half done, or sign and submit it. */
export function FillForm({
  projectId,
  submission,
}: {
  readonly projectId: string;
  readonly submission: FormSubmissionDetail;
}) {
  const { t } = useTranslation('forms');
  const user = useSignedInUser();
  const can = useCan();
  const files = useFormFiles(user, projectId, submission.id);
  const fill = useFill(projectId, submission);
  const { failure, isDirty } = fill;
  const form = useRef<HTMLDivElement>(null);
  const errors = answerErrors(failure);
  const { values } = fill.answers.draft;

  useBlocker({
    shouldBlockFn: () => isDirty && !window.confirm(t('fill.leave')),
    enableBeforeUnload: () => isDirty,
    disabled: !isDirty,
  });

  // On a phone the answer at fault is far from the buttons: go to it.
  useEffect(() => {
    if (failure) focusFirstFault(form.current);
  }, [failure]);

  return (
    <div ref={form} className="flex max-w-3xl flex-col gap-5">
      <FormSections
        definition={fill.definition}
        values={values}
        resolution={resolve(submission.versionId, submission.document, values)}
        errors={errors}
        places={{
          projectId,
          submissionId: submission.id,
          places: submission.places,
          morePlaces: submission.morePlaces,
        }}
        files={{
          projectId,
          submissionId: submission.id,
          files: files.data ?? [],
          mayAttach: can(FORM_PERMISSIONS.attach),
        }}
        onChange={fill.answers.change}
      />
      {/* Within reach of a thumb however long the checklist is, with what went wrong. */}
      <section
        aria-label={t('fill.actions')}
        className="sticky bottom-0 flex flex-col gap-3 border-t border-card-line bg-surface py-3"
      >
        {fill.hasConflict && (
          <div role="alert" className="flex flex-col items-start gap-2">
            <p className="font-medium">{t('fill.conflict')}</p>
            <p className="text-sm">{t('fill.conflictBody')}</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={fill.keepMine}>
                {t('fill.keepMine')}
              </Button>
              <Button variant="secondary" size="sm" onClick={fill.takeTheirs}>
                {t('fill.takeTheirs')}
              </Button>
            </div>
          </div>
        )}
        {failure && (
          <FillFailure
            title={t(`fill.${fill.refused}${errors.size > 0 ? 'Marked' : ''}`)}
            error={failure}
          />
        )}
        {fill.changedWhileSigning && <p role="alert">{t('fill.changedWhileSigning')}</p>}
        <div className="flex flex-wrap items-center gap-3">
          <Button
            isLoading={fill.isReviewing}
            disabled={fill.isBusy || fill.isUploading || fill.hasConflict}
            onClick={fill.review}
          >
            {t(fill.needsSignature ? 'fill.signAndSubmit' : 'fill.submit')}
          </Button>
          <Button
            variant="secondary"
            isLoading={fill.isSaving}
            disabled={!isDirty || fill.isBusy || fill.hasConflict}
            onClick={fill.save}
          >
            {t('fill.save')}
          </Button>
          <p role="status" className="text-sm text-text-muted">
            {isDirty ? t('fill.unsaved') : fill.isSaved ? t('fill.saved') : ''}
          </p>
        </div>
      </section>
      {fill.signing && (
        <SignDialog
          {...fill.signing}
          markError={fill.signing.markError ? t('sign.markNeeded') : undefined}
        />
      )}
    </div>
  );
}
