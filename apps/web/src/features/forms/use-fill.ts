import type { FormSignatureChallengeResponse, FormSubmissionDetail } from '@pm/contracts';
import { useIsMutating } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { useMediaQuery, PHONE_QUERY } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { clientFacts } from '../submittals/signing/client-facts';
import { EMPTY_MARK, hasMark, markToSend } from '../submittals/signing/mark';
import { uploadKey } from './file-queries';
import { definitionOf, resolve, sendable } from './model';
import { useCommands } from './queries';
import { isUnsaved, useDraft } from './use-draft';

const isStale = (error: unknown): boolean =>
  error instanceof ApiError && error.code === 'STALE_VERSION';

/** Saving and signing a draft, without losing what is typed while the server is asked. */
export function useFill(projectId: string, submission: FormSubmissionDetail) {
  const { i18n } = useTranslation();
  const user = useSignedInUser();
  const isPhone = useMediaQuery(PHONE_QUERY);
  const definition = definitionOf(submission.document);
  const answers = useDraft(submission);
  const { draft } = answers;
  const { save, challenge, submit } = useCommands(user, projectId, submission.id);
  const isUploading = useIsMutating({ mutationKey: uploadKey(submission.id) }) > 0;
  const [isBusy, setBusy] = useState(false);
  const [shown, setShown] = useState<{
    readonly challenge: FormSignatureChallengeResponse;
    readonly edits: number;
  }>();
  const [mark, setMark] = useState(EMPTY_MARK);
  const [isMarkMissing, setMarkMissing] = useState(false);
  const [changedWhileSigning, setChangedWhileSigning] = useState(false);

  const isDirty = isUnsaved(draft);
  const isNewer = !isBusy && submission.rowVersion > draft.rowVersion;
  // Nothing of one's own to lose: simply show what the server holds now.
  const { adopt } = answers;
  useEffect(() => {
    if (isNewer && !isDirty) adopt(submission);
  });

  const needsSignature = definition.sections.some((section) =>
    section.fields.some((field) => field.type === 'signature'),
  );

  /** Saves until the server holds what is on screen, and answers with the version it then has. */
  const keep = async (): Promise<number> => {
    for (;;) {
      const now = answers.now();
      if (!isUnsaved(now)) return now.rowVersion;
      const resolution = resolve(submission.versionId, submission.document, now.values);
      const saved = await save.mutateAsync({
        values: sendable(definition, now.values, resolution),
        rowVersion: now.rowVersion,
      });
      answers.saved(saved.rowVersion, now.edits);
    }
  };

  // Every failure is shown from its mutation; nothing is lost here.
  const run = (work: () => Promise<unknown>) => () => {
    save.reset();
    challenge.reset();
    submit.reset();
    setChangedWhileSigning(false);
    setBusy(true);
    work()
      .catch(() => undefined)
      .finally(() => {
        setBusy(false);
      });
  };

  const review = run(async () => {
    for (;;) {
      const rowVersion = await keep();
      if (!needsSignature) {
        await submit.mutateAsync({ body: {}, rowVersion });
        return;
      }
      const { edits } = answers.now();
      const next = await challenge.mutateAsync(rowVersion);
      // Typed meanwhile: what was fixed for signing is no longer what is on screen.
      if (answers.now().edits === edits) {
        setShown({ challenge: next, edits });
        return;
      }
    }
  });

  const sign = run(async () => {
    if (!shown) return;
    if (answers.now().edits !== shown.edits) {
      setShown(undefined);
      setChangedWhileSigning(true);
      return;
    }
    if (!hasMark(mark)) {
      setMarkMissing(true);
      return;
    }
    await submit.mutateAsync({
      rowVersion: answers.now().rowVersion,
      body: {
        signature: {
          challengeId: shown.challenge.challengeId,
          localeShown: i18n.resolvedLanguage === 'ar' ? 'ar' : 'en',
          mark: await markToSend(mark),
          client: clientFacts(isPhone),
        },
      },
    });
    setShown(undefined);
  });

  const failure = save.error ?? challenge.error ?? (shown ? null : submit.error);

  return {
    answers,
    definition,
    needsSignature,
    isDirty,
    isSaved: save.isSuccess && !isDirty,
    isBusy,
    isUploading,
    isSaving: save.isPending,
    isReviewing: challenge.isPending || (submit.isPending && !shown),
    // A version the server moved to while answers here are not saved: the person chooses.
    hasConflict: isNewer && isDirty,
    failure: isStale(failure) ? null : failure,
    /** Which of the two did not happen: a refused submission may follow a good save. */
    refused: save.error ? ('notSaved' as const) : ('notSubmitted' as const),
    changedWhileSigning,
    save: run(keep),
    review,
    keepMine: () => {
      save.reset();
      challenge.reset();
      submit.reset();
      answers.rebase(submission.rowVersion);
      run(keep)();
    },
    takeTheirs: () => {
      save.reset();
      challenge.reset();
      submit.reset();
      adopt(submission);
    },
    signing: shown && {
      shown: shown.challenge,
      mark,
      markError: isMarkMissing,
      isSending: submit.isPending,
      error: submit.error,
      onMark: (next: typeof mark) => {
        setMarkMissing(false);
        setMark(next);
      },
      onClose: () => {
        setShown(undefined);
        submit.reset();
      },
      onSign: sign,
    },
  };
}
