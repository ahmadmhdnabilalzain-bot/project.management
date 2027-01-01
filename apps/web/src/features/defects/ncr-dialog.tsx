import {
  NCR_LIMITS,
  NCR_SEVERITIES,
  NCR_SOURCES,
  type CreateNcrRequest,
  type NcrChoices,
  type NcrSource,
} from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextArea, TextField } from '../../components/ui';
import { offeredDisciplines, placesFor } from '../quality/discipline-options';
import { useNames } from '../quality/names';
import { CommandError } from './command-error';
import { asksResponder, EMPTY_NCR, missingOf, requestOf, type NcrValues } from './ncr-draft';

/**
 * A new report, which names its source, or a change to a draft, which keeps it. `onSave` gets the
 * source only for a new one.
 */
export function NcrDialog({
  choices,
  initial,
  isBusy,
  error,
  onClose,
  onSave,
}: {
  readonly choices: NcrChoices;
  /** Absent for a new report. */
  readonly initial?: NcrValues;
  readonly isBusy: boolean;
  readonly error: unknown;
  readonly onClose: () => void;
  readonly onSave: (body: CreateNcrRequest) => void;
}) {
  const { t, i18n } = useTranslation(['defects', 'document-control']);
  const { name, path } = useNames();
  const form = useId();
  const [values, setValues] = useState(initial ?? EMPTY_NCR);
  const [source, setSource] = useState<NcrSource>('observation');
  const [requestId, setRequest] = useState('');
  const [isTried, setTried] = useState(false);
  const isNew = initial === undefined;
  const wantsRequest = isNew && source === 'wir';
  const missing = isTried ? missingOf(values) : [];
  const errorOf = (field: keyof NcrValues) =>
    missing.includes(field) ? t('form.required') : undefined;

  const set = (field: keyof NcrValues) => (event: { target: { value: string } }) => {
    const { value } = event.target;
    setValues((now) => ({ ...now, [field]: value }));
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
  // A rejected inspection fills in what it already says.
  const chooseRequest = (event: { target: { value: string } }) => {
    const found = choices.rejectedInspections.find((one) => one.id === event.target.value);
    setRequest(event.target.value);
    if (!found) return;
    setValues((now) => ({
      ...now,
      disciplineCode: found.disciplineCode,
      locationNodeId: found.locationNodeId,
      wbsNodeId: found.wbsNodeId,
      responsibleOrgId: found.ownerOrgId,
    }));
  };

  const save = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (missingOf(values).length > 0 || (wantsRequest && requestId === '')) return;
    onSave({
      ...requestOf(values, choices, i18n.resolvedLanguage === 'ar' ? 'ar' : 'en'),
      sourceKind: source,
      ...(wantsRequest ? { sourceRequestId: requestId } : {}),
    });
  };

  const companies = choices.companies.map((one) => ({ value: one.id, label: name(one) }));
  const places = (list: NcrChoices['locations'] | NcrChoices['workPackages']) =>
    list.map((node) => ({ value: node.id, label: path(node) }));

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t(isNew ? 'ncr.newTitle' : 'ncr.editTitle')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('form.close')}
          </Button>
          <Button type="submit" form={form} disabled={isBusy}>
            {t('ncr.save')}
          </Button>
        </>
      }
    >
      <form id={form} onSubmit={save} className="flex flex-col gap-3" noValidate>
        {isNew && (
          <Select
            label={t('ncr.source')}
            value={source}
            options={NCR_SOURCES.map((value) => ({ value, label: t(`ncr.sourceKind.${value}`) }))}
            onChange={(event) => {
              setSource(NCR_SOURCES.find((one) => one === event.target.value) ?? 'observation');
            }}
          />
        )}
        {wantsRequest && (
          <Select
            label={t('ncr.rejected')}
            hint={choices.rejectedInspections.length === 0 ? t('ncr.noRejected') : undefined}
            value={requestId}
            error={isTried && requestId === '' ? t('form.required') : undefined}
            placeholder={t('form.choose')}
            options={choices.rejectedInspections.map((one) => ({ value: one.id, label: one.ref }))}
            onChange={chooseRequest}
          />
        )}
        <Select
          label={t('ncr.severity')}
          value={values.severity}
          options={NCR_SEVERITIES.map((value) => ({
            value,
            label: t(`ncr.severityOption.${value}`),
          }))}
          onChange={set('severity')}
        />
        <TextField
          label={t('ncr.category')}
          maxLength={NCR_LIMITS.category}
          value={values.category}
          error={errorOf('category')}
          onChange={set('category')}
        />
        <TextArea
          label={t('ncr.description')}
          value={values.description}
          error={errorOf('description')}
          onChange={set('description')}
        />
        <Select
          label={t('snag.discipline')}
          value={values.disciplineCode}
          error={errorOf('disciplineCode')}
          placeholder={t('form.choose')}
          options={offeredDisciplines(choices, (key) => t(`document-control:discipline.${key}`))}
          onChange={setDiscipline}
        />
        <Select
          label={t('snag.place')}
          value={values.locationNodeId}
          error={errorOf('locationNodeId')}
          placeholder={t('form.choose')}
          options={places(placesFor(choices.locations, values.disciplineCode))}
          onChange={set('locationNodeId')}
        />
        <Select
          label={t('ncr.workPackage')}
          value={values.wbsNodeId}
          placeholder={t('ncr.none')}
          options={places(choices.workPackages)}
          onChange={set('wbsNodeId')}
        />
        <Select
          label={t('ncr.responsible')}
          value={values.responsibleOrgId}
          error={errorOf('responsibleOrgId')}
          placeholder={t('form.choose')}
          options={companies}
          onChange={set('responsibleOrgId')}
        />
        {asksResponder(choices, values.responsibleOrgId) && (
          <Select
            label={t('ncr.responder')}
            hint={t('ncr.responderHint')}
            value={values.respondingOrgId}
            placeholder={t('form.choose')}
            options={choices.mainContractors.map((one) => ({ value: one.id, label: name(one) }))}
            onChange={set('respondingOrgId')}
          />
        )}
        <Select
          label={t('ncr.delays')}
          value={values.causesDelay}
          options={(['no', 'yes'] as const).map((value) => ({ value, label: t(`ncr.${value}`) }))}
          onChange={set('causesDelay')}
        />
        {values.causesDelay === 'yes' && (
          <>
            <Select
              label={t('ncr.affectedWork')}
              value={values.affectedWbsNodeId}
              error={errorOf('affectedWbsNodeId')}
              placeholder={t('form.choose')}
              options={places(choices.workPackages)}
              onChange={set('affectedWbsNodeId')}
            />
            <Select
              label={t('ncr.affectedPlace')}
              value={values.affectedLocationNodeId}
              error={errorOf('affectedLocationNodeId')}
              placeholder={t('form.choose')}
              options={places(choices.locations)}
              onChange={set('affectedLocationNodeId')}
            />
            <TextField
              label={t('ncr.delayDays')}
              type="number"
              min={0}
              max={NCR_LIMITS.delayDays}
              value={values.delayDays}
              onChange={set('delayDays')}
            />
          </>
        )}
      </form>
      <CommandError error={error} />
    </Dialog>
  );
}
