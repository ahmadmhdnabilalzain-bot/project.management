import { DOCUMENT_CONTROL_PROBLEM_CODES } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { ErrorState } from '../../components/ui';

/** The fields the server may name, with the label each has on the form. */
const FIELDS = [
  'titleEn',
  'titleAr',
  'disciplineCode',
  'specSection',
  'countryOfOrigin',
  'drawingRef',
  'files',
] as const;
type Field = (typeof FIELDS)[number];
const isField = (path: string): path is Field => (FIELDS as readonly string[]).includes(path);

/**
 * Why a change was refused, in the reader's words. An incomplete draft also lists what is missing;
 * the server's own field messages are English and are not shown.
 */
export function CommandError({ error }: { readonly error: unknown }) {
  const { t } = useTranslation('document-control');
  const missing =
    error instanceof ApiError && error.code === DOCUMENT_CONTROL_PROBLEM_CODES.submittalIncomplete
      ? (error.problem?.errors ?? []).map(({ path }) => path).filter(isField)
      : [];
  return (
    <ErrorState title={t('submittals.commandFailed')} error={error} headingLevel={3}>
      {missing.length > 0 && (
        <ul className="list-disc ps-5 text-sm">
          {missing.map((path) => (
            <li key={path}>{t(`submittals.field.${path}`)}</li>
          ))}
        </ul>
      )}
    </ErrorState>
  );
}
