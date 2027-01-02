import {
  SNAG_CRITICALITIES,
  SNAG_PRIORITY_DAYS,
  type EditSnagRequest,
  type SnagChoices,
  type SnagCriticality,
  type SnagPriority,
} from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextArea, TextField } from '../../components/ui';
import { offeredDisciplines, placesFor } from '../quality/discipline-options';
import { useNames } from '../quality/names';
import { CommandError } from './command-error';

export interface SnagValues {
  readonly title: string;
  readonly description: string;
  readonly locationNodeId: string;
  readonly disciplineCode: string;
  readonly priority: string;
  readonly criticality: string;
}

const EMPTY: SnagValues = {
  title: '',
  description: '',
  locationNodeId: '',
  disciplineCode: '',
  priority: '2',
  criticality: 'normal',
};

const PRIORITIES = Object.keys(SNAG_PRIORITY_DAYS).map(Number) as SnagPriority[];

/** A new snag, which names its round, or a change to one, which keeps it. */
export function SnagDialog({
  choices,
  rounds,
  initialRoundId,
  initial,
  isPlaceKept = false,
  isBusy,
  error,
  onClose,
  onSave,
}: {
  readonly choices: SnagChoices;
  /** Absent when an existing snag is changed. */
  readonly rounds?: readonly { readonly value: string; readonly label: string }[];
  readonly initialRoundId?: string | undefined;
  readonly initial?: SnagValues;
  /** A repair is under way: the place and the trade stay as they are. */
  readonly isPlaceKept?: boolean;
  readonly isBusy: boolean;
  readonly error: unknown;
  readonly onClose: () => void;
  readonly onSave: (body: EditSnagRequest, snagListId: string) => void;
}) {
  const { t, i18n } = useTranslation(['defects', 'document-control']);
  const { path } = useNames();
  const form = useId();
  const [values, setValues] = useState(initial ?? EMPTY);
  const [roundId, setRound] = useState(initialRoundId ?? '');
  const [isTried, setTried] = useState(false);
  const set = (field: keyof SnagValues) => (event: { target: { value: string } }) => {
    setValues((now) => ({ ...now, [field]: event.target.value }));
  };
  // A place the new trade does not take is chosen no longer.
  const setDiscipline = (event: { target: { value: string } }) => {
    const disciplineCode = event.target.value;
    setValues((now) => {
      const takes = placesFor(choices.locations, disciplineCode);
      const stays = takes.some((place) => place.id === now.locationNodeId);
      return { ...now, disciplineCode, locationNodeId: stays ? now.locationNodeId : '' };
    });
  };
  const missing = (value: string) =>
    isTried && value.trim() === '' ? t('form.required') : undefined;

  const save = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    const { title, description, locationNodeId, disciplineCode } = values;
    if ([title.trim(), locationNodeId, disciplineCode].includes('')) return;
    if (rounds !== undefined && roundId === '') return;
    onSave(
      {
        title: title.trim(),
        ...(description.trim() === '' ? {} : { description: description.trim() }),
        lang: i18n.resolvedLanguage === 'ar' ? 'ar' : 'en',
        locationNodeId,
        disciplineCode,
        priority: Number(values.priority) as SnagPriority,
        criticality: values.criticality as SnagCriticality,
      },
      roundId,
    );
  };

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t(initial ? 'snag.editTitle' : 'snag.newTitle')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('form.close')}
          </Button>
          <Button type="submit" form={form} disabled={isBusy}>
            {t('snag.save')}
          </Button>
        </>
      }
    >
      <form id={form} onSubmit={save} className="flex flex-col gap-3" noValidate>
        {rounds !== undefined && (
          <Select
            label={t('snag.round')}
            value={roundId}
            error={missing(roundId)}
            placeholder={t('form.choose')}
            options={[...rounds]}
            onChange={(event) => {
              setRound(event.target.value);
            }}
          />
        )}
        <TextField
          label={t('snag.what')}
          value={values.title}
          error={missing(values.title)}
          onChange={set('title')}
        />
        <TextArea
          label={t('snag.details')}
          value={values.description}
          onChange={set('description')}
        />
        <Select
          label={t('snag.discipline')}
          value={values.disciplineCode}
          error={missing(values.disciplineCode)}
          placeholder={t('form.choose')}
          options={offeredDisciplines(choices, (key) => t(`document-control:discipline.${key}`))}
          onChange={setDiscipline}
          disabled={isPlaceKept}
          hint={isPlaceKept ? t('snag.placeKept') : undefined}
        />
        <Select
          label={t('snag.place')}
          value={values.locationNodeId}
          error={missing(values.locationNodeId)}
          placeholder={t('form.choose')}
          options={placesFor(choices.locations, values.disciplineCode).map((node) => ({
            value: node.id,
            label: path(node),
          }))}
          onChange={set('locationNodeId')}
          disabled={isPlaceKept}
        />
        <Select
          label={t('snag.priority')}
          value={values.priority}
          options={PRIORITIES.map((value) => ({
            value: String(value),
            label: t('snag.priorityOption', { value, days: SNAG_PRIORITY_DAYS[value] }),
          }))}
          onChange={set('priority')}
        />
        <Select
          label={t('snag.criticality')}
          value={values.criticality}
          options={SNAG_CRITICALITIES.map((value) => ({
            value,
            label: t(`snag.criticalityOption.${value}`),
          }))}
          onChange={set('criticality')}
        />
      </form>
      <CommandError error={error} />
    </Dialog>
  );
}
