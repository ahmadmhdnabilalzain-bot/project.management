import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';

const KNOWN = [
  'STALE_VERSION',
  'CONFLICT',
  'MONEY_IN_TEXT',
  'REFERENCE_INVALID',
  'EMERGENCY_PLAN_EMPTY',
] as const;

/** Why a change was not saved, in the reader's words; the request number for the rest. */
export function ProblemText({ error }: { readonly error: unknown }) {
  const { t } = useTranslation('emergency');
  if (error === null || error === undefined) return null;
  const code = error instanceof ApiError ? error.code : '';
  const known = KNOWN.find((one) => one === code);
  const requestId = error instanceof ApiError ? error.requestId : undefined;
  return (
    <p role="alert" className="text-sm text-critical">
      {known ? t(`problem.${known}`) : t('problem.other')}
      {!known && requestId && (
        <>
          {' '}
          <bdi dir="ltr">{requestId}</bdi>
        </>
      )}
    </p>
  );
}
