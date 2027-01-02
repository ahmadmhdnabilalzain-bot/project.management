import { useTranslation } from 'react-i18next';
import { problemTextKey } from '../../api/problem-text';

/** Why an action did not happen, in the reader's words. Nothing when it did. */
export function Problem({ error }: { readonly error: unknown }) {
  const { t } = useTranslation('errors');
  const { t: tCommon } = useTranslation('common');
  if (!error) return null;
  const key = problemTextKey(error);
  return (
    <p role="alert" className="text-sm text-critical">
      {key === undefined ? tCommon('error.body') : t(key)}
    </p>
  );
}
