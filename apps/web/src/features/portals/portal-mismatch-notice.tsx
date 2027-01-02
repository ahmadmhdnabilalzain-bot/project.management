import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import type { Portal } from './portal';

export interface NoticeProps {
  readonly mismatch: { readonly picked: Portal; readonly own: readonly Portal[] };
  readonly onDismiss: () => void;
}

/** The words of the mismatch. Rarely shown, so it travels apart from the first load. */
export function PortalMismatchNotice({ mismatch, onDismiss }: NoticeProps) {
  const { t } = useTranslation('auth');
  const { locale } = useFormatters();
  const names = mismatch.own.map((portal) => t(`portal.${portal}`));
  return (
    <div
      role="status"
      className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-card border border-attention-line bg-attention-tint p-4 text-attention"
    >
      <p>
        {t('portal.wrong', {
          picked: t(`portal.${mismatch.picked}`),
          own: new Intl.ListFormat(locale).format(names),
        })}
      </p>
      <Button variant="ghost" onClick={onDismiss}>
        {t('portal.dismiss')}
      </Button>
    </div>
  );
}
