import type { SiteCompanyListResponse, SiteSettingsResponse } from '@pm/contracts';
import { PROBLEM_CODES } from '@pm/contracts';
import { useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import {
  Button,
  Card,
  ErrorState,
  PageHeader,
  Select,
  Skeleton,
  TextField,
} from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useCompanyName } from './company-name';
import { SITE_PERMISSIONS } from './permissions';
import { useCompanies, useSettings, useUpdateSettings } from './queries';
import { SettingsRead } from './settings-read';
import {
  changes,
  check,
  rebase,
  RECORD_NUMBERS,
  REPORT_NUMBERS,
  TIME_FIELDS,
  valuesOf,
  type Errors,
  type NumberField,
  type Values,
} from './settings-model';

type Companies = SiteCompanyListResponse['items'] | undefined;

/** When reports are due, who files them, and what the site's devices and records allow. */
export function SettingsPage() {
  const { t } = useTranslation('site');
  useDocumentTitle(t('settings.title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const can = useCan();
  const mayChange = can(SITE_PERMISSIONS.configure);
  const settings = useSettings(user, projectId, mayChange);
  const companies = useCompanies(user, projectId);
  const offersChange = mayChange && settings.data?.mayChange === true;
  const [isEditing, setEditing] = useState(false);

  return (
    <>
      <PageHeader
        title={t('settings.title')}
        description={t('settings.zone')}
        actions={
          offersChange &&
          !isEditing && (
            <Button
              onClick={() => {
                setEditing(true);
              }}
            >
              {t('settings.edit')}
            </Button>
          )
        }
      />
      {settings.error && (
        <ErrorState
          title={t('settings.errorTitle')}
          error={settings.error}
          onRetry={() => void settings.refetch()}
        />
      )}
      {settings.isPending && <Skeleton />}
      {settings.data?.severalMainContractors === true && !settings.data.mayChange && (
        <p className="mb-4 text-sm">{t('settings.severalContractors')}</p>
      )}
      {settings.data &&
        (isEditing ? (
          <SettingsForm
            projectId={projectId}
            settings={settings.data}
            companies={companies.data}
            onDone={() => {
              setEditing(false);
            }}
          />
        ) : (
          <SettingsRead settings={settings.data} companies={companies.data} />
        ))}
    </>
  );
}

interface Start {
  readonly base: Values;
  readonly rowVersion: number;
}

function SettingsForm({
  projectId,
  settings,
  companies,
  onDone,
}: {
  readonly projectId: string;
  readonly settings: SiteSettingsResponse;
  readonly companies: Companies;
  readonly onDone: () => void;
}) {
  const { t } = useTranslation('site');
  const user = useSignedInUser();
  const save = useUpdateSettings(user, projectId);
  const company = useCompanyName(companies);
  const [start, setStart] = useState<Start>(() => ({
    base: valuesOf(settings),
    rowVersion: settings.rowVersion,
  }));
  const [values, setValues] = useState(start.base);
  const [errors, setErrors] = useState<Errors>({});
  const [isUnchanged, setUnchanged] = useState(false);
  const failure = save.error instanceof ApiError ? save.error : undefined;
  const isBehind = failure?.code === PROBLEM_CODES.staleVersion;

  // Someone else saved: the form takes their change where the person made none of their own.
  if (isBehind && settings.rowVersion !== start.rowVersion) {
    const next = valuesOf(settings);
    setValues(rebase(values, start.base, next));
    setStart({ base: next, rowVersion: settings.rowVersion });
  }

  const set = (change: Partial<Values>) => {
    setValues((current) => ({ ...current, ...change }));
  };
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const found = check(values);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const body = changes(values, start.base);
    const isSame = Object.keys(body).length === 0;
    setUnchanged(isSame);
    if (!isSame) save.mutate({ body, rowVersion: start.rowVersion }, { onSuccess: onDone });
  };
  const error = (field: keyof Values) => {
    const key = errors[field];
    return key && t(`settings.${key}`);
  };
  const number = (field: NumberField, max: number) => (
    <TextField
      key={field}
      type="number"
      min={0}
      max={max}
      inputMode="numeric"
      label={t(`settings.${field}`)}
      value={values[field]}
      error={error(field)}
      onChange={(event) => {
        set({ [field]: event.target.value });
      }}
    />
  );

  return (
    <form noValidate onSubmit={submit} className="flex max-w-4xl flex-col gap-5">
      <Card title={t('settings.reporting')}>
        <div className="grid gap-3 md:grid-cols-2">
          {TIME_FIELDS.map((field) => (
            <TextField
              key={field}
              type="time"
              label={t(`settings.${field}`)}
              value={values[field]}
              error={error(field)}
              onChange={(event) => {
                set({ [field]: event.target.value });
              }}
            />
          ))}
          {(Object.entries(REPORT_NUMBERS) as [NumberField, number][]).map(([field, max]) =>
            number(field, max),
          )}
          <Select
            label={t('settings.dsrGranularity')}
            value={values.dsrGranularity}
            options={(['site', 'location'] as const).map((value) => ({
              value,
              label: t(`settings.${value}`),
            }))}
            onChange={(event) => {
              set({ dsrGranularity: event.target.value === 'location' ? 'location' : 'site' });
            }}
          />
        </div>
        {companies && (
          <fieldset className="mt-3 flex flex-col">
            <legend className="text-sm font-medium">{t('settings.reporters')}</legend>
            {companies
              .filter(
                (one) =>
                  one.canReport || values.requiredReporterOrgIds.includes(one.organisationId),
              )
              .map(({ organisationId }) => (
                <label key={organisationId} className="flex min-h-11 items-center gap-2">
                  <input
                    type="checkbox"
                    className="size-5 accent-accent"
                    checked={values.requiredReporterOrgIds.includes(organisationId)}
                    onChange={(event) => {
                      set({
                        requiredReporterOrgIds: event.target.checked
                          ? [...values.requiredReporterOrgIds, organisationId]
                          : values.requiredReporterOrgIds.filter((id) => id !== organisationId),
                      });
                    }}
                  />
                  <bdi>{company(organisationId)}</bdi>
                </label>
              ))}
          </fieldset>
        )}
      </Card>
      <Card title={t('settings.records')}>
        <div className="grid gap-3 md:grid-cols-2">
          {(Object.entries(RECORD_NUMBERS) as [NumberField, number][]).map(([field, max]) =>
            number(field, max),
          )}
          <TextField
            label={t('settings.weatherStationId')}
            maxLength={64}
            dir="ltr"
            value={values.weatherStationId}
            onChange={(event) => {
              set({ weatherStationId: event.target.value });
            }}
          />
        </div>
      </Card>
      {isBehind && (
        <p role="alert" className="text-sm text-critical">
          {t('settings.changed')}
        </p>
      )}
      {isUnchanged && <p role="status">{t('settings.noChange')}</p>}
      {save.error && !isBehind && (
        <ErrorState
          title={t('settings.failed')}
          description={
            failure?.status === 403 &&
            values.requiredReporterOrgIds !== start.base.requiredReporterOrgIds
              ? t('settings.forbiddenReporters')
              : ''
          }
          error={save.error}
          headingLevel={3}
        />
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" isLoading={save.isPending}>
          {t('settings.save')}
        </Button>
        <Button variant="secondary" onClick={onDone}>
          {t('settings.cancel')}
        </Button>
      </div>
    </form>
  );
}
