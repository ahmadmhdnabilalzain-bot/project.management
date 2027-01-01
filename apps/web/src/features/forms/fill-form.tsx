import type { FormSignatureChallengeResponse, FormSubmissionDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, ErrorState, PHONE_QUERY, useMediaQuery } from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useSignedInUser } from '../auth/session-context';
import { clientFacts } from '../submittals/signing/client-facts';
import { EMPTY_MARK, hasMark, markToSend } from '../submittals/signing/mark';
import { useFormFiles } from './file-queries';
import { FormSections } from './form-sections';
import { answerErrors, definitionOf, resolve, sendable, type Values } from './model';
import { FORM_PERMISSIONS } from './permissions';
import { useCommands } from './queries';
import { SignDialog } from './sign-dialog';

/** A draft being filled in: save it half done, or sign and submit it. */
export function FillForm({
  projectId,
  submission,
}: {
  readonly projectId: string;
  readonly submission: FormSubmissionDetail;
}) {
  const { t, i18n } = useTranslation('forms');
  const user = useSignedInUser();
  const can = useCan();
  const isPhone = useMediaQuery(PHONE_QUERY);
  const definition = definitionOf(submission.document);
  const files = useFormFiles(user, projectId, submission.id);
  const { save, challenge, submit } = useCommands(user, projectId, submission.id);
  const [values, setValues] = useState<Values>(submission.values);
  // The version the answers on screen are built on; a colleague's save makes the next one fail.
  const [rowVersion, setRowVersion] = useState(submission.rowVersion);
  const [isDirty, setDirty] = useState(false);
  const [shown, setShown] = useState<FormSignatureChallengeResponse>();
  const [mark, setMark] = useState(EMPTY_MARK);
  const [isMarkMissing, setMarkMissing] = useState(false);

  const resolution = resolve(submission.versionId, submission.document, values);
  const needsSignature = definition.sections.some((section) =>
    section.fields.some((field) => field.type === 'signature'),
  );
  const failure = save.error ?? challenge.error ?? (shown ? null : submit.error);

  /** Saves what is on screen, if anything changed, and answers with the version it now has. */
  const keep = async (): Promise<number> => {
    if (!isDirty) return rowVersion;
    const saved = await save.mutateAsync({
      values: sendable(definition, values, resolution),
      rowVersion,
    });
    setRowVersion(saved.rowVersion);
    setDirty(false);
    return saved.rowVersion;
  };

  // Every failure is shown from its mutation; nothing is lost here.
  const run = (work: () => Promise<unknown>) => () => {
    save.reset();
    challenge.reset();
    submit.reset();
    work().catch(() => undefined);
  };

  const review = run(async () => {
    const version = await keep();
    if (needsSignature) setShown(await challenge.mutateAsync(version));
    else await submit.mutateAsync({ body: {}, rowVersion: version });
  });

  const sign = run(async () => {
    if (!shown) return;
    if (!hasMark(mark)) {
      setMarkMissing(true);
      return;
    }
    await submit.mutateAsync({
      rowVersion,
      body: {
        signature: {
          challengeId: shown.challengeId,
          localeShown: i18n.resolvedLanguage === 'ar' ? 'ar' : 'en',
          mark: await markToSend(mark),
          client: clientFacts(isPhone),
        },
      },
    });
    setShown(undefined);
  });

  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <FormSections
        definition={definition}
        values={values}
        resolution={resolution}
        errors={answerErrors(failure)}
        places={submission.places}
        files={{
          projectId,
          submissionId: submission.id,
          files: files.data ?? [],
          mayAttach: can(FORM_PERMISSIONS.attach),
        }}
        onChange={(next) => {
          setValues(next);
          setDirty(true);
        }}
      />
      {failure && <ErrorState title={t('fill.refused')} error={failure} headingLevel={2} />}
      {/* Within reach of a thumb however long the checklist is. */}
      <div className="sticky bottom-0 flex flex-wrap items-center gap-3 border-t border-card-line bg-surface py-3">
        <Button
          isLoading={challenge.isPending || (submit.isPending && !shown)}
          disabled={save.isPending}
          onClick={review}
        >
          {t(needsSignature ? 'fill.signAndSubmit' : 'fill.submit')}
        </Button>
        <Button
          variant="secondary"
          isLoading={save.isPending}
          disabled={!isDirty}
          onClick={run(keep)}
        >
          {t('fill.save')}
        </Button>
        <p role="status" className="text-sm text-text-muted">
          {isDirty ? t('fill.unsaved') : save.isSuccess ? t('fill.saved') : ''}
        </p>
      </div>
      {shown && (
        <SignDialog
          shown={shown}
          mark={mark}
          markError={isMarkMissing ? t('sign.markNeeded') : undefined}
          onMark={(next) => {
            setMarkMissing(false);
            setMark(next);
          }}
          isSending={submit.isPending}
          error={submit.error}
          onClose={() => {
            setShown(undefined);
            submit.reset();
          }}
          onSign={sign}
        />
      )}
    </div>
  );
}
