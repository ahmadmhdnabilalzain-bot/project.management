import type { FormVersionSummaryResponse } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, Heading, TextField } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useCompanyCan } from '../../shell/company-permissions';
import { useSignedInUser } from '../auth/session-context';
import { TEMPLATE_PERMISSIONS } from './permissions';
import { useRetire } from './queries';

/** What has been published: a version never changes, a newer one takes its place. */
export function Versions({
  versions,
}: {
  readonly versions: readonly FormVersionSummaryResponse[];
}) {
  const { t } = useTranslation('formBuilder');
  const format = useFormatters();
  const may = useCompanyCan();
  const [retiring, setRetiring] = useState<FormVersionSummaryResponse | null>(null);
  if (versions.length === 0) return null;
  return (
    <section className="mt-6 flex flex-col gap-3 border-t border-card-line pt-4">
      <Heading level={2} className="text-lg">
        {t('versions.title')}
      </Heading>
      <ul className="flex flex-col gap-2">
        {versions.map((version) => (
          <li key={version.id} className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {t(`version.${version.status}`, { number: version.number })}
              {' · '}
              {format.date(new Date(version.publishedAt))}
            </span>
            {version.status === 'published' && may(TEMPLATE_PERMISSIONS.retire) && (
              <Button
                variant="secondary"
                size="sm"
                aria-label={t('versions.retireNamed', { number: version.number })}
                onClick={() => {
                  setRetiring(version);
                }}
              >
                {t('versions.retire')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {retiring && (
        <RetireDialog
          version={retiring}
          onClose={() => {
            setRetiring(null);
          }}
        />
      )}
    </section>
  );
}

function RetireDialog({
  version,
  onClose,
}: {
  readonly version: FormVersionSummaryResponse;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('formBuilder');
  const form = useId();
  const retire = useRetire(useSignedInUser());
  const [reason, setReason] = useState('');
  const [isAsked, setAsked] = useState(false);

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setAsked(true);
    if (reason.trim() === '' || retire.isPending) return;
    retire.mutate({ versionId: version.id, reason: reason.trim() }, { onSuccess: onClose });
  };

  return (
    <Dialog
      isOpen
      title={t('versions.retireTitle', { number: version.number })}
      description={t('versions.retireBody')}
      onClose={onClose}
      isDismissible={!retire.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={retire.isPending}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" form={form} variant="danger" isLoading={retire.isPending}>
            {t('versions.retire')}
          </Button>
        </>
      }
    >
      <form id={form} onSubmit={submit} noValidate className="flex flex-col gap-4">
        {retire.error !== null && (
          <ErrorState title={t('failed')} error={retire.error} headingLevel={3} />
        )}
        <TextField
          label={t('versions.reason')}
          value={reason}
          required
          error={isAsked && reason.trim() === '' ? t('versions.reasonMissing') : undefined}
          onChange={(event) => {
            setReason(event.target.value);
          }}
        />
      </form>
    </Dialog>
  );
}
