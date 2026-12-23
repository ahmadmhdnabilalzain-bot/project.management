import type { DrawingOptions, DrawingRevision } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState } from '../../components/ui';
import type { useMoveRevision } from './add-queries';

/** Who is to review a revision. */
export function ShareDialog({
  revision,
  recipients,
  move,
  onClose,
}: {
  readonly revision: DrawingRevision;
  readonly recipients: DrawingOptions['recipients'];
  readonly move: ReturnType<typeof useMoveRevision>;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('document-control');
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [isTried, setTried] = useState(false);
  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('share.title', { code: revision.code })}
      description={t('share.description')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('revise.cancel')}
          </Button>
          <Button
            isLoading={move.isPending}
            onClick={() => {
              setTried(true);
              if (chosen.length === 0) return;
              move.mutate({ revision, recipientOrgIds: chosen }, { onSuccess: onClose });
            }}
          >
            {t('share.send')}
          </Button>
        </>
      }
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">{t('share.companies')}</legend>
        {recipients.map((company) => (
          <label key={company.organisationId} className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              className="size-5 accent-accent"
              checked={chosen.includes(company.organisationId)}
              onChange={(event) => {
                setChosen((current) =>
                  event.target.checked
                    ? [...current, company.organisationId]
                    : current.filter((id) => id !== company.organisationId),
                );
              }}
            />
            <bdi>{company.name}</bdi>
          </label>
        ))}
      </fieldset>
      {recipients.length === 0 && <p>{t('share.nobody')}</p>}
      {isTried && chosen.length === 0 && (
        <p role="alert" className="text-sm text-critical">
          {t('share.chooseOne')}
        </p>
      )}
      {move.error && <ErrorState title={t('share.failed')} error={move.error} />}
    </Dialog>
  );
}
