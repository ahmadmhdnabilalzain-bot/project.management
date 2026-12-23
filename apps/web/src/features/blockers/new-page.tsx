import { BLOCKER_REASON_CATEGORIES, type BlockerDirectory } from '@pm/contracts';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  buttonStyles,
  ErrorState,
  PageHeader,
  Select,
  Skeleton,
  TextField,
} from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { DISCIPLINE_CODES, DISCIPLINES } from '../document-control/disciplines';
import { CommandError } from './command-error';
import { ImpactFields, Part, PlaceField, TitleFields, useFieldProps } from './form-fields';
import { checkNew, emptyValues, raiseBody, type Errors, type Values } from './form-model';
import { dubaiToday, useNames } from './names';
import { RECORD_PATH, REGISTER_PATH } from './paths';
import { useDirectory, useRaise } from './queries';

/** Raising a blocker: who is stopped, by whom, where, and by when it must be cleared. */
export function NewBlockerPage() {
  const { t } = useTranslation('blockers');
  useDocumentTitle(t('form.newTitle'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const directory = useDirectory(user, projectId);
  return (
    <>
      <PageHeader
        title={t('form.newTitle')}
        breadcrumbs={[
          { label: t('record.back'), to: REGISTER_PATH.replace('$projectId', projectId) },
          { label: t('form.newTitle') },
        ]}
      />
      {directory.error && (
        <ErrorState
          title={t('register.errorTitle')}
          error={directory.error}
          onRetry={() => void directory.refetch()}
        />
      )}
      {directory.isPending && <Skeleton />}
      {directory.data && <NewForm projectId={projectId} directory={directory.data} />}
    </>
  );
}

function NewForm({
  projectId,
  directory,
}: {
  readonly projectId: string;
  readonly directory: BlockerDirectory;
}) {
  const { t } = useTranslation('blockers');
  const user = useSignedInUser();
  const names = useNames(directory);
  const navigate = useNavigate();
  const raise = useRaise(user, projectId);
  const [values, setValues] = useState<Values>(() => emptyValues(user.organisationId ?? ''));
  const [errors, setErrors] = useState<Errors>({});
  const props = {
    values,
    errors,
    directory,
    onChange: (change: Partial<Values>) => {
      setValues((current) => ({ ...current, ...change }));
    },
  };
  const bind = useFieldProps(props);
  const companies = directory.companies
    .filter((one) => one.canBeNamed)
    .map((one) => ({ value: one.organisationId, label: names.pick(one) }));

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found = checkNew(values, dubaiToday());
    setErrors(found);
    if (Object.keys(found).length > 0) {
      // To the first field that is wrong, so that a keyboard or a screen reader lands on it.
      const form = event.currentTarget;
      requestAnimationFrame(() => {
        form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      });
      return;
    }
    raise.mutate(raiseBody(values), {
      onSuccess: (blockerId) => {
        void navigate({ to: RECORD_PATH, params: { projectId, blockerId } });
      },
    });
  };

  return (
    <form noValidate onSubmit={submit} className="flex max-w-4xl flex-col gap-5">
      {directory.truncated && <p role="note">{t('form.truncated')}</p>}
      <Part title={t('form.what')}>
        <TitleFields {...props} />
        <Select
          label={t('form.reason')}
          required
          placeholder={t('dialog.choose')}
          options={BLOCKER_REASON_CATEGORIES.map((value) => ({
            value,
            label: t(`reason.${value}`),
          }))}
          {...bind('reasonCategory')}
        />
      </Part>
      <Part title={t('form.who')}>
        <Select
          label={t('form.blockedOrg')}
          required
          // Only the client side, a consultant or the main contractor raises for another company.
          disabled={!directory.me.oversees}
          options={companies}
          {...bind('blockedOrgId')}
        />
        <Select
          label={t('form.blockingOrg')}
          options={[
            { value: '', label: values.wbsNodeId ? t('form.fromMatrix') : t('dialog.choose') },
            ...companies.filter((one) => one.value !== values.blockedOrgId),
          ]}
          {...bind('blockingOrgId')}
        />
      </Part>
      <Part title={t('form.where')}>
        <PlaceField {...props} />
        <Select
          label={t('form.activity')}
          options={[
            { value: '', label: t('form.none') },
            ...directory.activities.map((one) => ({
              value: one.id,
              label: names.activity(one.id),
            })),
          ]}
          {...bind('wbsNodeId')}
        />
        <Select
          label={t('form.trade')}
          options={[
            { value: '', label: t('form.allTrades') },
            ...DISCIPLINES.map((key) => ({
              // The short code a project writes, as the drawing numbers do.
              value: (DISCIPLINE_CODES[key][1] ?? DISCIPLINE_CODES[key][0]).toUpperCase(),
              label: t(`trade.${key}`),
            })),
          ]}
          {...bind('discipline')}
        />
      </Part>
      <Part title={t('form.when')}>
        <TextField
          type="date"
          label={t('form.neededBy')}
          required
          min={dubaiToday()}
          {...bind('neededBy')}
        />
        <ImpactFields {...props} />
        <label className="flex min-h-11 items-start gap-2 md:col-span-2">
          <input
            type="checkbox"
            className="mt-1 size-5 accent-accent"
            checked={values.hasCost}
            onChange={(event) => {
              props.onChange({ hasCost: event.target.checked });
            }}
          />
          <span>
            {t('form.hasCost')}
            <span className="block text-sm text-text-muted">{t('form.hasCostHint')}</span>
          </span>
        </label>
      </Part>
      {raise.error && <CommandError error={raise.error} />}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" isLoading={raise.isPending}>
          {t('form.submit')}
        </Button>
        <Link to={REGISTER_PATH} params={{ projectId }} className={buttonStyles('secondary')}>
          {t('form.cancel')}
        </Link>
      </div>
    </form>
  );
}
