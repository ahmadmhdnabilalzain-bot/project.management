/** Above the sheet while a stamp is being placed: what to do, and what went wrong. */
import { useTranslation } from 'react-i18next';
import { Button, ErrorState } from '../../../components/ui';
import type { StampsView } from './use-stamps';

export function StampBar({ stamps }: { readonly stamps: StampsView }) {
  const { t } = useTranslation('document-control');
  const { placing, failure } = stamps;
  if (!placing) return null;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b border-divider bg-surface-2 p-3">
        <p role="status" className="min-w-0 flex-1 basis-60">
          {t('stamps.placing', { name: placing.name })}
        </p>
        <Button size="sm" disabled={!placing.at} isLoading={stamps.isSaving} onClick={stamps.save}>
          {t('stamps.save')}
        </Button>
        <Button variant="secondary" size="sm" onClick={stamps.cancel}>
          {t('stamps.cancel')}
        </Button>
      </div>
      {failure && (
        <ErrorState
          title={t('stamps.saveFailed')}
          description=""
          error={failure}
          headingLevel={3}
        />
      )}
    </>
  );
}
