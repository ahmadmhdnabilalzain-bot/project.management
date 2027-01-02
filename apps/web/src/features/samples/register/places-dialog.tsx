import type { ApprovedSampleDetail } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Skeleton } from '../../../components/ui';
import { useSignedInUser } from '../../auth/session-context';
import { CommandError, isOvertaken } from '../../submittals/command-error';
import { LocationField } from '../location-field';
import { useChoices, useSavePlaces } from './queries';

export function PlacesDialog({
  projectId,
  entry,
  onClose,
}: {
  readonly projectId: string;
  readonly entry: ApprovedSampleDetail;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const form = useId();
  const choices = useChoices(user, projectId);
  const save = useSavePlaces(user, projectId);
  const [isWhole, setWhole] = useState(entry.appliesProjectWide);
  const [chosen, setChosen] = useState<readonly string[]>(entry.locations.map((place) => place.id));
  const [isTried, setTried] = useState(false);
  const isEmpty = !isWhole && chosen.length === 0;

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (isEmpty) return;
    save.mutate(
      { entry, appliesProjectWide: isWhole, locationNodeIds: isWhole ? [] : chosen },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog
      isOpen
      title={t('approved.action.places')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('submittals.cancel')}
          </Button>
          <Button
            type="submit"
            form={form}
            isLoading={save.isPending}
            disabled={save.error !== null && isOvertaken(save.error)}
          >
            {t('submittals.save')}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={submit} className="flex flex-col gap-3">
        {save.error && <CommandError error={save.error} />}
        {choices.error && <CommandError error={choices.error} />}
        {!choices.data && !choices.error && <Skeleton />}
        {choices.data && (
          <LocationField
            locations={choices.data.locations}
            truncated={choices.data.truncated}
            saved={entry.locations}
            isWhole={isWhole}
            chosen={chosen}
            onChange={(change) => {
              if (change.appliesProjectWide !== undefined) setWhole(change.appliesProjectWide);
              if (change.usageLocationNodeIds) setChosen(change.usageLocationNodeIds);
            }}
          />
        )}
        {isTried && isEmpty && (
          <p role="alert" className="text-sm text-critical">
            {t('approved.choosePlace')}
          </p>
        )}
      </form>
    </Dialog>
  );
}
