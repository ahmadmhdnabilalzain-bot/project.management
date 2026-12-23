import { DOCUMENT_CONTROL_PROBLEM_CODES, PROBLEM_CODES } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../../api/errors';
import { ErrorState } from '../../../components/ui';
import { CommandError } from '../command-error';

/** What each refusal of a signature asks of the signer. */
const WORDS = {
  [PROBLEM_CODES.signatureChallengeExpired]: 'expired',
  [PROBLEM_CODES.signatureChallengeUsed]: 'expired',
  // The request to sign belongs to one sign-in: after another one it is no longer found.
  [PROBLEM_CODES.notFound]: 'expired',
  [PROBLEM_CODES.stepUpRequired]: 'signInAgain',
  [PROBLEM_CODES.stepNotOpen]: 'decided',
  [PROBLEM_CODES.staleVersion]: 'changed',
  [PROBLEM_CODES.rateLimited]: 'tooMany',
  [PROBLEM_CODES.signatureKeyUnavailable]: 'unavailable',
  [DOCUMENT_CONTROL_PROBLEM_CODES.submittalCopyNotReady]: 'copyNotReady',
  [DOCUMENT_CONTROL_PROBLEM_CODES.submittalCopyRefused]: 'copyRefused',
} as const;
type Refusal = keyof typeof WORDS;

const isWorded = (code: string): code is Refusal => Object.hasOwn(WORDS, code);

export const refusalOf = (error: unknown): (typeof WORDS)[Refusal] | undefined =>
  error instanceof ApiError && isWorded(error.code) ? WORDS[error.code] : undefined;

/** A colleague changed the drafts of the company since they were shown. */
export const isDraftsChanged = (error: unknown): boolean =>
  error instanceof ApiError && error.code === PROBLEM_CODES.reviewDraftsChanged;

/** Why nothing was signed, and what to do about it. */
export function SigningError({ error }: { readonly error: unknown }) {
  const { t } = useTranslation('document-control');
  const refusal = refusalOf(error);
  // No answer, or a refusal any command can get: the words every command uses.
  if (refusal === undefined) return <CommandError error={error} />;
  return (
    <ErrorState
      title={t('submittals.sign.notSigned')}
      description={t(`submittals.sign.refusal.${refusal}`)}
      error={error}
      headingLevel={3}
    />
  );
}
