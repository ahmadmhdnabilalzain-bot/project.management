import type { CreateInspectionRequest, InspectionChoices } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextArea } from '../../components/ui';
import { CommandError } from './command-error';
import { offeredDisciplines, placesFor } from './discipline-options';
import { useNames } from './names';

export interface RequestValues {
  readonly disciplineCode: string;
  readonly wbsNodeId: string;
  readonly locationNodeId: string;
  readonly noItpReason: string;
  readonly notes: string;
}

type RequestBody = Omit<CreateInspectionRequest, 'notes'> & { notes?: string | null };

const EMPTY: RequestValues = {
  disciplineCode: '',
  wbsNodeId: '',
  locationNodeId: '',
  noItpReason: '',
  notes: '',
};

/** A new request, or a draft being changed: the discipline of a request is fixed once made. */
export function RequestDialog({
  choices,
  initial,
  isBusy,
  error,
  canMove = true,
  onClose,
  onSave,
}: {
  readonly choices: InspectionChoices;
  readonly initial?: RequestValues;
  readonly isBusy: boolean;
  readonly error: unknown;
  /** `false` once the request has been sent: its place and work package are fixed. */
  readonly canMove?: boolean;
  readonly onClose: () => void;
  readonly onSave: (body: RequestBody) => void;
}) {
  const { t, i18n } = useTranslation(['quality', 'document-control']);
  const { path } = useNames();
  const form = useId();
  const [values, setValues] = useState(initial ?? EMPTY);
  const [isTried, setTried] = useState(false);
  const set = (field: keyof RequestValues) => (event: { target: { value: string } }) => {
    setValues((now) => ({ ...now, [field]: event.target.value }));
  };
  // A place the new discipline does not take is chosen no longer.
  const setDiscipline = (event: { target: { value: string } }) => {
    const disciplineCode = event.target.value;
    setValues((now) => {
      const takes = placesFor(choices.locations, disciplineCode);
      const stays = takes.some((place) => place.id === now.locationNodeId);
      return { ...now, disciplineCode, locationNodeId: stays ? now.locationNodeId : '' };
    });
  };
  const missing = (field: keyof RequestValues) =>
    isTried && values[field].trim() === '' ? t('inspection.required') : undefined;

  const save = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    const { disciplineCode, wbsNodeId, locationNodeId, noItpReason, notes } = values;
    if ([disciplineCode, wbsNodeId, locationNodeId, noItpReason.trim()].includes('')) return;
    onSave({
      disciplineCode,
      wbsNodeId,
      locationNodeId,
      noItpReason: noItpReason.trim(),
      // An emptied field of a draft is sent as such, or the old words would stay.
      ...(notes.trim() === '' ? (initial?.notes ? { notes: null } : {}) : { notes: notes.trim() }),
      lang: i18n.resolvedLanguage === 'ar' ? 'ar' : 'en',
    });
  };

  const nodes = (list: InspectionChoices['locations']) =>
    list.map((node) => ({ value: node.id, label: path(node) }));
  const disciplines = offeredDisciplines(choices, (key) => t(`document-control:discipline.${key}`));

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t(initial ? 'inspection.editTitle' : 'inspection.newTitle')}
      footer={(dismiss) => (
        <>
          <Button variant="secondary" onClick={dismiss}>
            {t('inspection.close')}
          </Button>
          <Button type="submit" form={form} disabled={isBusy}>
            {t('inspection.saveDraft')}
          </Button>
        </>
      )}
    >
      <form id={form} onSubmit={save} className="flex flex-col gap-3" noValidate>
        {initial === undefined && (
          <Select
            label={t('inspection.discipline')}
            value={values.disciplineCode}
            error={missing('disciplineCode')}
            placeholder={t('inspection.choose')}
            options={disciplines}
            onChange={setDiscipline}
          />
        )}
        {canMove && (
          <>
            <Select
              label={t('inspection.workPackage')}
              value={values.wbsNodeId}
              error={missing('wbsNodeId')}
              placeholder={t('inspection.choose')}
              options={nodes(choices.workPackages)}
              onChange={set('wbsNodeId')}
            />
            <Select
              label={t('inspection.place')}
              value={values.locationNodeId}
              error={missing('locationNodeId')}
              placeholder={t('inspection.choose')}
              options={nodes(placesFor(choices.locations, values.disciplineCode))}
              onChange={set('locationNodeId')}
            />
          </>
        )}
        <TextArea
          label={t('inspection.reason')}
          hint={t('inspection.reasonHint')}
          value={values.noItpReason}
          error={missing('noItpReason')}
          onChange={set('noItpReason')}
        />
        <TextArea label={t('inspection.notes')} value={values.notes} onChange={set('notes')} />
      </form>
      <CommandError error={error} />
    </Dialog>
  );
}
