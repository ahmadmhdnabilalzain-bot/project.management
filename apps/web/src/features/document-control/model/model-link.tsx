import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { buttonStyles } from '../../../components/ui';
import type { RevisionOfDrawing } from './use-model';

/** Opens the 3D model of a revision whose file is one. */
export function ModelLink({ of }: { readonly of: RevisionOfDrawing }) {
  const { t } = useTranslation('document-control');
  return (
    <Link
      to="/projects/$projectId/document-control/drawings/$drawingId/model/$revisionId"
      params={of}
      className={buttonStyles('secondary', 'md')}
    >
      {t('model.open')}
    </Link>
  );
}
