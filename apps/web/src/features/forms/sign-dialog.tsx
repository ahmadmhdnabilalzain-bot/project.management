import type { FormSignatureChallengeResponse } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState } from '../../components/ui';
import type { MarkDraft } from '../submittals/signing/mark';
import { MarkInput } from '../submittals/signing/mark-input';
import { useWords } from './words';

/** What is about to be signed, exactly as the server fixed it, and the signer's mark. */
export function SignDialog({
  shown,
  mark,
  markError,
  onMark,
  isSending,
  error,
  onClose,
  onSign,
}: {
  readonly shown: FormSignatureChallengeResponse;
  readonly mark: MarkDraft;
  readonly markError: string | undefined;
  readonly onMark: (mark: MarkDraft) => void;
  readonly isSending: boolean;
  readonly error: unknown;
  readonly onClose: () => void;
  readonly onSign: () => void;
}) {
  const { t, i18n } = useTranslation('forms');
  const words = useWords();
  const isArabic = i18n.resolvedLanguage === 'ar';
  return (
    <Dialog
      isOpen
      title={t('sign.title')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('sign.back')}
          </Button>
          <Button isLoading={isSending} onClick={onSign}>
            {t('sign.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p>
          <bdi className="font-medium">{shown.ref}</bdi>
          {shown.title && (
            <span className="block">
              <bdi>{words({ en: shown.title.en ?? '', ar: shown.title.ar ?? undefined })}</bdi>
            </span>
          )}
        </p>
        <section className="rounded-control border border-accent bg-accent-soft p-3">
          <p dir="auto" className="font-medium">
            {isArabic ? shown.intent.textAr : shown.intent.textEn}
          </p>
          <p className="mt-2 text-sm">
            <bdi>{(isArabic ? shown.signer.nameAr : null) ?? shown.signer.nameEn}</bdi>
          </p>
        </section>
        <MarkInput mark={mark} error={markError} onChange={onMark} />
        {error ? <ErrorState title={t('sign.failed')} error={error} headingLevel={3} /> : null}
      </div>
    </Dialog>
  );
}
