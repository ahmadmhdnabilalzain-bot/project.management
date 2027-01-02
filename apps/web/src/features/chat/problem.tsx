import { useTranslation } from 'react-i18next';
import { problemTextKey } from '../../api/problem-text';

/** Why an action did not happen, in the reader's words. Nothing when it did. */
export function Problem({ error }: { readonly error: unknown }) {
  const { t } = useTranslation('errors');
  const { t: tCommon } = useTranslation('common');
  const { t: tChat } = useTranslation('chat');
  if (!error) return null;
  const key = problemTextKey(error);
  const words = (): string => {
    if (key === undefined) return tCommon('error.body');
    // In a conversation, say where the price belongs.
    return key === 'code.MONEY_IN_TEXT' ? tChat('amountRefused') : t(key);
  };
  return (
    <p role="alert" className="text-sm text-critical">
      {words()}
    </p>
  );
}
