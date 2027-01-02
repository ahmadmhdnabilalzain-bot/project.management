import { PROBLEM_CODES } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { isTransient } from '../../api/query-client';
import { ErrorState } from '../../components/ui';

/** The server said no. Anything else leaves open whether the change was made. */
const isRefused = (error: unknown): error is ApiError =>
  error instanceof ApiError &&
  !isTransient(error) &&
  error.code !== PROBLEM_CODES.idempotencyInProgress &&
  error.status !== undefined &&
  error.status >= 400;

/** What was changed moved on: asking again with what the form started from cannot succeed. */
export const isOvertaken = (error: unknown): boolean =>
  isRefused(error) && error.code === PROBLEM_CODES.staleVersion;

const REFUSALS = {
  [PROBLEM_CODES.staleVersion]: 'command.overtaken',
  BOQ_ITEM_NO_TAKEN: 'command.itemNoTaken',
  BOQ_FULL: 'command.full',
  BOQ_KIND_MISMATCH: 'command.kindMismatch',
  BOQ_AMOUNT_TOO_LARGE: 'command.amountTooLarge',
  BOQ_CONTRACT_INVALID: 'command.contractInvalid',
  BOQ_NO_SCALE: 'command.noScale',
  BOQ_BAD_OUTLINE: 'command.badOutline',
  BOQ_OFF_SHEET: 'command.offSheet',
  BOQ_SHEET_FULL: 'command.sheetFull',
  BOQ_UNIT_MISMATCH: 'command.unitMismatch',
  BOQ_IMPORT_REFUSED: 'command.importRefused',
  BOQ_REVISION_NOT_DRAFT: 'command.overtaken',
  BOQ_REVISION_NOT_RETURNED: 'command.overtaken',
  BOQ_REVISION_NOT_SUBMITTED: 'command.overtaken',
  BOQ_COMMENT_TURN: 'command.overtaken',
  BOQ_EMPTY: 'command.empty',
  BOQ_NO_REVIEW: 'command.noReview',
  BOQ_NO_REVIEWER: 'command.noReviewer',
  BOQ_COMMENTS_OPEN: 'command.commentsOpen',
  BOQ_ANSWER_HAS_AMOUNT: 'command.answerHasAmount',
  MONEY_IN_TEXT: 'command.answerHasAmount',
} as const;

const isKnown = (code: string): code is keyof typeof REFUSALS => code in REFUSALS;

export function CommandError({ error }: { readonly error: unknown }) {
  const { t } = useTranslation('boq');
  const words = !isRefused(error)
    ? { title: t('command.unconfirmed'), body: t('command.unconfirmedBody') }
    : {
        title: t('command.failed'),
        body: t(isKnown(error.code) ? REFUSALS[error.code] : 'command.refused'),
      };
  return <ErrorState title={words.title} description={words.body} error={error} headingLevel={3} />;
}
