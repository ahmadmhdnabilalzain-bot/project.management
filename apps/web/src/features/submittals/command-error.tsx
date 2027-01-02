import {
  DOCUMENT_CONTROL_PROBLEM_CODES,
  PROBLEM_CODES,
  SUBMITTAL_FILE_ROLES,
  type AttachmentResponse,
  type SubmittalFileRole,
  type SubmittalKind,
} from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { copyFailureTextKey } from '../../api/copy-failure-text';
import { ApiError } from '../../api/errors';
import { isTransient } from '../../api/query-client';
import { ErrorState } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { fileRoleKey } from './file-roles';

/** The fields the server may name, with the label each has on the form. */
const FIELDS = [
  'title',
  'titleEn',
  'titleAr',
  'disciplineCode',
  'wbsNodeId',
  'specSection',
  'countryOfOrigin',
  'sampleDescription',
  'proposedAs',
  'companyName',
  'tradeLicenceNo',
  'companyClassification',
  'approvedActivities',
  'companyReferences',
  'municipalityNote',
  'drawingRef',
] as const;
type Field = (typeof FIELDS)[number];
const isField = (path: string): path is Field => (FIELDS as readonly string[]).includes(path);
const isRole = (name: string): name is SubmittalFileRole =>
  (SUBMITTAL_FILE_ROLES as readonly string[]).includes(name);

interface Named {
  readonly key: string;
  readonly label: string;
}

/**
 * The fields and files a refused submit names, in the reader's words; a path this build does not
 * know is left out. The server's own messages are English and are not shown, but for a file whose
 * copy was refused the message is a code, which has words of its own.
 */
function useNamed(
  error: unknown,
  files: readonly AttachmentResponse[],
  kind: SubmittalKind | undefined,
): readonly Named[] {
  const { t } = useTranslation(['document-control', 'errors']);
  const format = useFormatters();
  if (!(error instanceof ApiError)) return [];
  const isRefusedCopy = error.code === DOCUMENT_CONTROL_PROBLEM_CODES.submittalCopyRefused;
  const isCopy =
    isRefusedCopy || error.code === DOCUMENT_CONTROL_PROBLEM_CODES.submittalCopyNotReady;
  // The words of the code also fit a drawing that waits for its approval; here it is the points.
  const openPoints = error.problem?.params?.['openCount'];
  if (typeof openPoints === 'number') {
    return [{ key: 'points', label: t('points.unanswered', { count: openPoints }) }];
  }
  if (!isCopy && error.code !== PROBLEM_CODES.validationFailed) return [];

  const label = (path: string, message: string): string | undefined => {
    if (isField(path)) return t(`submittals.field.${path}`);
    if (path === 'resubmissionDueOn') {
      // A code of the server, and for a day off the next working day after it.
      const next = /^DAY_OFF:(\d{4}-\d{2}-\d{2})$/.exec(message)?.[1];
      if (next !== undefined) {
        return t('submittals.decision.sendAgainDayOff', { date: format.date(new Date(next)) });
      }
      const fixed = /^ALREADY_SET:(\d{4}-\d{2}-\d{2})$/.exec(message)?.[1];
      if (fixed !== undefined) {
        return t('submittals.decision.sendAgainFixed', { date: format.date(new Date(fixed)) });
      }
      if (message === 'TOO_FAR_AHEAD') return t('submittals.decision.sendAgainTooFar');
      if (message === 'MUST_BE_AFTER_TODAY') return t('submittals.decision.sendAgainTooSoon');
      return undefined;
    }
    if (!path.startsWith('files.')) return undefined;
    const rest = path.slice('files.'.length);
    if (isRole(rest)) {
      return t('submittals.missing.file', { role: t(fileRoleKey(kind, rest)) });
    }
    // Otherwise the path names a file by its id.
    const name = files.find((file) => file.id === rest)?.filename;
    if (!isCopy) {
      return name === undefined
        ? t('submittals.missing.unnamed')
        : t('submittals.missing.unnamedFile', { name });
    }
    const shown = name ?? t('submittals.files.unavailable');
    return isRefusedCopy ? `${shown}: ${t(copyFailureTextKey(message), { ns: 'errors' })}` : shown;
  };
  return (error.problem?.errors ?? []).flatMap(({ path, message }) => {
    const words = label(path, message);
    return words === undefined ? [] : [{ key: path, label: words }];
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
export function CommandError({
  error,
  files = [],
  kind,
}: {
  readonly error: unknown;
  /** The files of the revision, so that one the server names by id is shown by its name. */
  readonly files?: readonly AttachmentResponse[];
  /** The kind of the record, which names its files. */
  readonly kind?: SubmittalKind;
}) {
  const { t } = useTranslation('document-control');
  const named = useNamed(error, files, kind);
  const words = !isRefused(error)
    ? { title: t('submittals.unconfirmed'), body: t('submittals.unconfirmedBody') }
    : {
        title: t('submittals.commandFailed'),
        body: t(isOvertaken(error) ? 'submittals.overtaken' : 'submittals.refused'),
      };
  return (
    <ErrorState title={words.title} description={words.body} error={error} headingLevel={3}>
      {named.length > 0 && (
        <ul className="list-disc ps-5 text-sm">
          {named.map(({ key, label }) => (
            <li key={key}>
              <bdi>{label}</bdi>
            </li>
          ))}
        </ul>
      )}
    </ErrorState>
  );
}
