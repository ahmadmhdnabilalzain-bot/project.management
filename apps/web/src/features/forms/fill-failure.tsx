import { useTranslation } from 'react-i18next';
import { API_CLIENT_ERROR, ApiError } from '../../api/errors';
import { problemTextKey } from '../../api/problem-text';

/**
 * Why nothing was saved or submitted, kept small: it stands with the buttons, over a phone's form,
 * and must not cover the answer it sends the person to.
 */
export function FillFailure({ title, error }: { readonly title: string; readonly error: unknown }) {
  const { t } = useTranslation(['common', 'errors', 'forms']);
  const textKey = problemTextKey(error);
  const isCut = error instanceof ApiError && error.code === API_CLIENT_ERROR.network;
  const reference = error instanceof ApiError ? error.requestId : undefined;
  return (
    <div role="alert" className="border-s-4 border-critical ps-3 text-sm">
      <p className="font-medium text-critical">{title}</p>
      {isCut ? (
        <p>{t('fill.offline', { ns: 'forms' })}</p>
      ) : (
        textKey && <p>{t(textKey, { ns: 'errors' })}</p>
      )}
      {reference && (
        <p className="break-all text-text-muted">
          {t('error.reference', { requestId: reference })}
        </p>
      )}
    </div>
  );
}
