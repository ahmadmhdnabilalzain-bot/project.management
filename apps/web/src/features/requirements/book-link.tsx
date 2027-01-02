import type { BookSource } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useCan } from '../../shell/permissions';
import { REQUIREMENT_PERMISSIONS } from './permissions';

export const REQUIRED_PATH = '/projects/$projectId/document-control/required-submittals';

/** From the record that holds a specification book to what the book asks for. */
export function BookLink({
  projectId,
  source,
  sourceId,
}: {
  readonly projectId: string;
  readonly source: BookSource;
  readonly sourceId: string;
}) {
  const { t } = useTranslation('document-control');
  const can = useCan();
  if (!can(REQUIREMENT_PERMISSIONS.manage)) return null;
  return (
    <Link
      to={REQUIRED_PATH}
      params={{ projectId }}
      search={{ source, sourceId }}
      className="inline-flex min-h-11 items-center font-medium text-accent-text underline-offset-4 hover:underline"
    >
      {t('required.readBook')}
    </Link>
  );
}
