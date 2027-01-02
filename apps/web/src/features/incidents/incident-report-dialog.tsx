import {
  INCIDENT_LIMITS,
  POTENTIAL_SEVERITIES,
  REPORTED_KINDS,
  type IncidentChoices,
  type ReportIncident,
} from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextArea, TextField } from '../../components/ui';
import { atSite, useNames } from '../quality/names';
import { useCompanyName } from '../hse/permit-names';
import { InjuredFields } from './injured-fields';
import { ReportError } from './report-error';

const EMPTY = {
  reportedKind: '',
  day: '',
  time: '',
  locationNodeId: '',
  wbsNodeId: '',
  summary: '',
  sharedSummary: '',
  reportedOnBehalfOf: '',
  potentialSeverity: '',
};
type Values = typeof EMPTY;

const NEEDED = [
  'reportedKind',
  'day',
  'time',
  'locationNodeId',
  'summary',
  'sharedSummary',
] as const;

/** A new report. The day and time are the site's; an injured person is an employer, not a name. */
export function IncidentReportDialog({
  choices,
  isBusy,
  error,
  onClose,
  onSave,
}: {
  readonly choices: IncidentChoices;
  readonly isBusy: boolean;
  readonly error: unknown;
  readonly onClose: () => void;
  readonly onSave: (body: ReportIncident) => void;
}) {
  const { t, i18n } = useTranslation('incidents');
  const { path } = useNames();
  const companyName = useCompanyName();
  const form = useId();
  const [values, setValues] = useState(EMPTY);
  const [employers, setEmployers] = useState<readonly string[]>([]);
  const [workStopped, setWorkStopped] = useState(false);
  const [isTried, setTried] = useState(false);
  const set = (field: keyof Values) => (event: { target: { value: string } }) => {
    setValues((now) => ({ ...now, [field]: event.target.value }));
  };
  const missing = (field: (typeof NEEDED)[number]) =>
    isTried && values[field].trim() === '' ? t('form.required') : undefined;

  const save = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    const reportedKind = REPORTED_KINDS.find((one) => one === values.reportedKind);
    const blank = NEEDED.some((field) => values[field].trim() === '');
    if (reportedKind === undefined || blank || employers.includes('')) return;
    const potentialSeverity = POTENTIAL_SEVERITIES.find((one) => one === values.potentialSeverity);
    const behalf = values.reportedOnBehalfOf.trim();
    onSave({
      reportedKind,
      occurredAt: atSite(values.day, values.time),
      locationNodeId: values.locationNodeId,
      ...(values.wbsNodeId === '' ? {} : { wbsNodeId: values.wbsNodeId }),
      summary: values.summary.trim(),
      sharedSummary: values.sharedSummary.trim(),
      summaryLanguage: i18n.resolvedLanguage === 'ar' ? 'ar' : 'en',
      ...(behalf === '' ? {} : { reportedOnBehalfOf: behalf }),
      workStopped,
      ...(potentialSeverity === undefined ? {} : { potentialSeverity }),
      injured: employers.map((employerOrgId) => ({ employerOrgId })),
    });
  };

  const nodes = (list: IncidentChoices['locations']) =>
    list.map((node) => ({ value: node.id, label: path(node) }));

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('form.title')}
      description={t('form.siteClock')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('form.cancel')}
          </Button>
          <Button type="submit" form={form} disabled={isBusy}>
            {t('form.send')}
          </Button>
        </>
      }
    >
      <form id={form} onSubmit={save} className="flex flex-col gap-3" noValidate>
        <Select
          label={t('form.kind')}
          value={values.reportedKind}
          error={missing('reportedKind')}
          placeholder={t('form.choose')}
          options={REPORTED_KINDS.map((value) => ({ value, label: t(`kind.${value}`) }))}
          onChange={set('reportedKind')}
        />
        <div className="grid grid-cols-2 gap-3">
          <TextField
            label={t('form.day')}
            type="date"
            value={values.day}
            error={missing('day')}
            onChange={set('day')}
          />
          <TextField
            label={t('form.time')}
            type="time"
            value={values.time}
            error={missing('time')}
            onChange={set('time')}
          />
        </div>
        <Select
          label={t('form.place')}
          value={values.locationNodeId}
          error={missing('locationNodeId')}
          placeholder={t('form.choose')}
          options={nodes(choices.locations)}
          onChange={set('locationNodeId')}
        />
        <Select
          label={t('form.workPackage')}
          value={values.wbsNodeId}
          placeholder={t('form.none')}
          options={nodes(choices.workPackages)}
          onChange={set('wbsNodeId')}
        />
        <TextArea
          label={t('form.summary')}
          hint={t('form.summaryHint')}
          maxLength={INCIDENT_LIMITS.summary}
          value={values.summary}
          error={missing('summary')}
          onChange={set('summary')}
        />
        <TextArea
          label={t('form.shared')}
          hint={t('form.sharedHint')}
          maxLength={INCIDENT_LIMITS.summary}
          value={values.sharedSummary}
          error={missing('sharedSummary')}
          onChange={set('sharedSummary')}
        />
        <InjuredFields
          employers={employers}
          companies={choices.companies.map((one) => ({
            value: one.organisationId,
            label: companyName(one.name),
          }))}
          isTried={isTried}
          onChange={setEmployers}
        />
        <Select
          label={t('form.severity')}
          value={values.potentialSeverity}
          placeholder={t('form.none')}
          options={POTENTIAL_SEVERITIES.map((value) => ({ value, label: t(`severity.${value}`) }))}
          onChange={set('potentialSeverity')}
        />
        <TextField
          label={t('form.behalf')}
          maxLength={INCIDENT_LIMITS.crewLabel}
          value={values.reportedOnBehalfOf}
          onChange={set('reportedOnBehalfOf')}
        />
        <label className="flex min-h-11 items-start gap-2">
          <input
            type="checkbox"
            className="mt-1 size-5"
            checked={workStopped}
            onChange={(event) => {
              setWorkStopped(event.target.checked);
            }}
          />
          <span>{t('form.workStopped')}</span>
        </label>
      </form>
      <ReportError error={error} />
    </Dialog>
  );
}
