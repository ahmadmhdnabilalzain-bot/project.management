import { useTranslation } from 'react-i18next';
import { Button } from '../../../components/ui';

/** Said in place of the sheet: a file that may be a model is not drawn as one. */
export function ModelLookupFailed({ onRetry }: { readonly onRetry: () => void }) {
  const { t } = useTranslation('document-control');
  return (
    <div role="alert" className="flex flex-col items-start gap-3">
      <p>{t('model.lookupFailed')}</p>
      <Button variant="secondary" size="sm" onClick={onRetry}>
        {t('model.tryAgain')}
      </Button>
    </div>
  );
}
