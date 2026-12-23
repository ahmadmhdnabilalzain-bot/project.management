import { PROBLEM_CODES, SUBMITTAL_FILE_ROLES, type SubmittalFileRole } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { isTransient } from '../../api/query-client';
import { ErrorState } from '../../components/ui';

/** The fields the server may name, with the label each has on the form. */
const FIELDS = [
  'title',
  'titleEn',
  'titleAr',
  'disciplineCode',
  'wbsNodeId',
  'specSection',
  'countryOfOrigin',
  'drawingRef',
] as const;
type Field = (typeof FIELDS)[number];
const isField = (path: string): path is Field => (FIELDS as readonly string[]).includes(path);
const isRole = (name: string): name is SubmittalFileRole =>
  (SUBMITTAL_FILE_ROLES as readonly string[]).includes(name);

/** What a submit says is missing, in the reader's words; a path it does not know is left out. */
function useMissing(error: unknown): readonly string[] {
  const { t } = useTranslation('document-control');
  if (!(error instanceof ApiError) || error.code !== PROBLEM_CODES.validationFailed) return [];
  return (error.problem?.errors ?? []).flatMap(({ path }) => {
    if (isField(path)) return [t(`submittals.field.${path}`)];
    if (!path.startsWith('files.')) return [];
    const role = path.slice('files.'.length);
    // Otherwise the path names a file by its id: one that was uploaded and given no role.
    return [
      isRole(role)
        ? t('submittals.missing.file', { role: t(`submittals.files.roles.${role}`) })
        : t('submittals.missing.unnamed'),
    ];
  });
}

/**
 * Whether the server said no. Anything else (no answer, a failure on its side, an answer that
 * cannot be read, the first request still running) leaves open whether the change was made.
 */
function isRefused(error: unknown): boolean {
  if (!(error instanceof ApiError) || isTransient(error)) return false;
  if (error.code === PROBLEM_CODES.idempotencyInProgress) return false;
  return error.status !== undefined && error.status >= 400;
}

/** The record moved on: what was asked no longer fits it, so asking again cannot succeed. */
export const isOvertaken = (error: unknown): boolean =>
  isRefused(error) && error instanceof ApiError && (error.status === 409 || error.status === 412);

/**
 * Why a change was refused, in the reader's words. An incomplete draft also lists what is missing;
 * the server's own field messages are English and are not shown.
 */
export function CommandError({ error }: { readonly error: unknown }) {
  const { t } = useTranslation('document-control');
  const missing = useMissing(error);
  const words = !isRefused(error)
    ? { title: t('submittals.unconfirmed'), body: t('submittals.unconfirmedBody') }
    : {
        title: t('submittals.commandFailed'),
        body: t(isOvertaken(error) ? 'submittals.overtaken' : 'submittals.refused'),
      };
  return (
    <ErrorState title={words.title} description={words.body} error={error} headingLevel={3}>
      {missing.length > 0 && (
        <ul className="list-disc ps-5 text-sm">
          {missing.map((label) => (
            <li key={label}>{label}</li>
          ))}
        </ul>
      )}
    </ErrorState>
  );
}
