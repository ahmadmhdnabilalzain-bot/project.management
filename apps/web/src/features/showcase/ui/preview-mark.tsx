import { useTranslation } from 'react-i18next';

/** Quiet, beside a page's title: this screen shows example data and changes nothing. */
export function PreviewMark() {
  const { t } = useTranslation('showcase');
  return (
    <span
      title={t('previewHint')}
      className="rounded-full border border-divider-strong px-2 text-xs font-medium text-text-muted"
    >
      {t('preview')}
    </span>
  );
}
