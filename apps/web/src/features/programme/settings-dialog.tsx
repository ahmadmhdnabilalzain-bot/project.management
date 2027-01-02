import type { Programme } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useChangeProgramme } from './queries';

/** The three dates the whole programme is calculated from. */
export function SettingsDialog({
  programme,
  onClose,
}: {
  readonly programme: Programme;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('programme');
  const user = useSignedInUser();
  const form = useId();
  const save = useChangeProgramme(user, programme.projectId);
  const [version] = useState(programme.rowVersion);
  const [projectStart, setStart] = useState(programme.projectStart);
  const [dataDate, setDataDate] = useState(programme.dataDate ?? '');
  const [mustFinishBy, setMustFinish] = useState(programme.mustFinishBy ?? '');
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (projectStart === '') return;
    const settings = {
      projectStart,
      dataDate: dataDate === '' ? null : dataDate,
      mustFinishBy: mustFinishBy === '' ? null : mustFinishBy,
    };
    save.mutate({ version, change: { settings } }, { onSuccess: onClose });
  };
  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('settings.title')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={save.isPending}>
            {t('save')}
          </Button>
        </>
      }
    >
      <form id={form} onSubmit={submit} className="grid gap-4">
        {save.error && (
          <ErrorState
            title={t('saveFailed')}
            description={t('saveFailedBody')}
            error={save.error}
            headingLevel={3}
          />
        )}
        <TextField
          type="date"
          required
          data-autofocus
          label={t('settings.projectStart')}
          value={projectStart}
          onChange={(event) => {
            setStart(event.target.value);
          }}
        />
        <TextField
          type="date"
          label={t('settings.dataDate')}
          hint={t('settings.dataDateHint')}
          value={dataDate}
          onChange={(event) => {
            setDataDate(event.target.value);
          }}
        />
        <TextField
          type="date"
          label={t('settings.mustFinishBy')}
          value={mustFinishBy}
          onChange={(event) => {
            setMustFinish(event.target.value);
          }}
        />
      </form>
    </Dialog>
  );
}
