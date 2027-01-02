import type { SignatureChallengeResponse } from '@pm/contracts';
import { SUBMITTAL_FILE_ROLES, type SubmittalFileRole, type SubmittalKind } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { fileRoleKey } from '../file-roles';
import { problemTextKey } from '../../../api/problem-text';
import { Button, Dialog } from '../../../components/ui';
import { GoingOut } from '../markup/going-out';
import { useFormatters } from '../../../i18n/use-formatters';
import { MarkInput } from './mark-input';
import type { MarkDraft } from './mark';
import { signerRoleKey } from './signer-role';
import { isDraftsChanged, SigningError } from './signing-error';

const isFileRole = (role: string): role is SubmittalFileRole =>
  (SUBMITTAL_FILE_ROLES as readonly string[]).includes(role);

/**
 * What is about to be signed, exactly as the server fixed it: nothing here is put together by the
 * page from what it holds.
 */
export function SigningDialog({
  shown,
  kind,
  outcomeLabel,
  mark,
  markError,
  onMark,
  isSending,
  isHeld,
  error,
  onClose,
  onSign,
  onAskAgain,
}: {
  readonly shown: SignatureChallengeResponse;
  /** The kind of the record, which names its files. */
  readonly kind: SubmittalKind;
  readonly outcomeLabel: string;
  readonly mark: MarkDraft;
  readonly markError: string | undefined;
  readonly onMark: (mark: MarkDraft) => void;
  readonly isSending: boolean;
  /** Marks are still on their way, or being read again. */
  readonly isHeld: boolean;
  readonly error: unknown;
  readonly onClose: () => void;
  /** Absent once this request to sign can no longer be used. */
  readonly onSign: (() => void) | undefined;
  readonly onAskAgain: () => void;
}) {
  const { t, i18n } = useTranslation('document-control');
  const isArabic = i18n.resolvedLanguage === 'ar';
  const format = useFormatters();
  const title =
    shown.title && ((isArabic ? shown.title.ar : null) ?? shown.title.en ?? shown.title.ar);
  // Two files may carry one name: each is then told apart by the start of its fingerprint.
  const isShared = (name: string | null) =>
    shown.files.filter((file) => file.fileName === name).length > 1;
  const signer = (isArabic ? shown.signer.nameAr : null) ?? shown.signer.nameEn;

  return (
    <Dialog
      isOpen
      title={t('submittals.sign.title')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('submittals.sign.back')}
          </Button>
          {onSign ? (
            <Button isLoading={isSending} disabled={isHeld} onClick={onSign}>
              {t('submittals.sign.confirm')}
            </Button>
          ) : (
            <Button onClick={onAskAgain}>{t('submittals.sign.again')}</Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <section aria-label={t('submittals.sign.what')} className="flex flex-col gap-2">
          <p className="flex flex-wrap items-baseline gap-x-3">
            <bdi className="font-medium">{shown.ref}</bdi>
            {shown.revisionNo !== null && (
              <span className="text-sm text-text-muted">
                {t('submittals.revisionNo', { number: shown.revisionNo })}
              </span>
            )}
          </p>
          {title && (
            <p dir="auto" className="break-words">
              {title}
            </p>
          )}
          <p className="text-lg font-medium">{outcomeLabel}</p>
          {shown.resubmissionDueOn !== null && (
            <p>
              {t('submittals.review.sendAgainBy', {
                date: format.date(new Date(shown.resubmissionDueOn)),
              })}
            </p>
          )}
          {shown.comment !== null && (
            <blockquote
              dir="auto"
              className="border-s-4 border-divider-strong ps-3 break-words whitespace-pre-wrap"
            >
              {shown.comment}
            </blockquote>
          )}
          {shown.files.length > 0 && (
            <ul className="flex flex-col divide-y divide-divider rounded-control border border-divider-strong">
              {shown.files.map((file) => (
                <li
                  key={file.documentVersionId}
                  className="flex flex-wrap justify-between gap-x-4 px-3 py-2"
                >
                  <bdi className="min-w-0 break-all">
                    {file.fileName ?? t('submittals.sign.unnamedFile')}
                  </bdi>
                  {isShared(file.fileName) && (
                    <code dir="ltr" className="text-sm text-text-muted">
                      {file.sha256.slice(0, 8)}
                    </code>
                  )}
                  {isFileRole(file.role) && (
                    <span className="text-sm text-text-muted">
                      {t(fileRoleKey(kind, file.role))}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="rounded-control border border-accent bg-accent-soft p-3">
          <p dir="auto" className="font-medium">
            {isArabic ? shown.intent.textAr : shown.intent.textEn}
          </p>
          <p className="mt-2 text-sm">
            <bdi>{signer}</bdi>
            <span aria-hidden="true"> · </span>
            {t(signerRoleKey(shown.signer.roleKey))}
          </p>
        </section>
        <GoingOut />
        <MarkInput mark={mark} error={markError} onChange={onMark} />
        {isDraftsChanged(error) ? (
          <p role="alert" className="font-medium text-attention">
            {t(problemTextKey(error) ?? 'network', { ns: 'errors' })}
          </p>
        ) : error ? (
          <SigningError error={error} />
        ) : null}
      </div>
    </Dialog>
  );
}
