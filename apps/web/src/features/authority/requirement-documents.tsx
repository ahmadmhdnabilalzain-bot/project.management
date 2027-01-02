/** The parts of a requirement that concern its documents and the rule behind it. */
import type { AuthorityDocument, AuthorityRequirement } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import type { Field } from './form-dialog';

export function documentFields(
  t: ReturnType<typeof useTranslation<'authority'>>['t'],
  row: AuthorityRequirement,
): readonly Field[] {
  return [
    {
      name: 'referenceNo',
      label: t('reference'),
      type: 'text',
      isOptional: !row.referenceRequired,
    },
    { name: 'issueDate', label: t('issueDate'), type: 'date' },
    { name: 'expiryDate', label: t('expiryDate'), type: 'date', isOptional: true },
    {
      name: 'noExpiryReason',
      label: t('noExpiryReason'),
      type: 'text',
      isShown: (values) => !values['expiryDate'],
    },
    { name: 'correctionReason', label: t('correctionReason'), type: 'text', isOptional: true },
    { name: 'file', label: t('file'), type: 'file' },
  ];
}

/** A rule without a checked source is said to be so, never shown as a fact. */
export function Source({ source }: { readonly source: AuthorityRequirement['source'] }) {
  const { t } = useTranslation('authority');
  if (source === null) return t('noSource');
  return (
    <>
      <a
        href={source.link}
        target="_blank"
        rel="noreferrer"
        className="inline-flex min-h-11 items-center break-words text-accent-text underline"
      >
        <bdi>{source.title}</bdi>
      </a>
      {!source.verified && <span className="block text-sm">{t('notVerified')}</span>}
    </>
  );
}

export function DocumentEntry({
  label,
  document,
}: {
  readonly label: string;
  readonly document: AuthorityDocument;
}) {
  const { t } = useTranslation('authority');
  const format = useFormatters();
  const day = (value: string) => format.date(new Date(value));
  return (
    <div className="border-b border-divider py-2 last:border-b-0">
      <p className="font-medium">
        {label}: <bdi>{document.referenceNo}</bdi>
      </p>
      <p className="text-sm text-text-muted">
        {t('issueDate')}: {day(document.issueDate)} · {t('expiryDate')}:{' '}
        {document.expiryDate ? day(document.expiryDate) : t('noExpiry')}
      </p>
      {document.acceptedAt && (
        <p className="text-sm text-text-muted">
          {t('acceptedOn', { date: day(document.acceptedAt) })}
        </p>
      )}
      <Badge tone={document.fileState === 'refused' ? 'danger' : 'neutral'}>
        {t(`fileState.${document.fileState}`)}
      </Badge>
    </div>
  );
}
