import { useTranslation } from 'react-i18next';
import { ErrorState } from '../../components/ui';
import type { useInspectionChoices } from './queries';

/** Without the choices a request cannot be made or changed: said, where its button is missing. */
export function ChoicesError({
  choices,
}: {
  readonly choices: ReturnType<typeof useInspectionChoices>;
}) {
  const { t } = useTranslation('quality');
  if (choices.data || !choices.error) return null;
  return (
    <ErrorState
      title={t('inspection.choicesFailed')}
      error={choices.error}
      onRetry={() => void choices.refetch()}
      headingLevel={2}
    />
  );
}
