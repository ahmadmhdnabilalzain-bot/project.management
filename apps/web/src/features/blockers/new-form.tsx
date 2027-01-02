import { BLOCKER_REASON_CATEGORIES, type BlockerDirectory } from '@pm/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useApiClient } from '../../api/api-client-context';
import { Button, buttonStyles, Select, TextField } from '../../components/ui';
import { describeError, logger } from '../../observability/logger';
import { useCan } from '../../shell/permissions';
import { useSignedInUser } from '../auth/session-context';
import { DISCIPLINE_CODES, DISCIPLINES } from '../document-control/disciplines';
import { ImpactFields, Part, PlaceField, TitleFields, useFieldProps } from './form-fields';
import { checkNew, type Errors, type Values } from './form-model';
import { dubaiToday, useNames } from './names';
import { OutboxFullError, type Outbox, type Photo } from './offline/outbox';
import { draftsChanged, seenSent, sendDrafts, type BlockerDraft } from './offline/session';
import { oneAfterAnother } from './one-after-another';
import { RECORD_PATH, REGISTER_PATH } from './paths';
import { BLOCKER_PERMISSIONS } from './permissions';
import { PhotoField } from './photo-field';
import { blockersKey } from './queries';

function problemOf(failure: unknown) {
  if (!(failure instanceof OutboxFullError)) return 'notKept';
  return failure.limit === 'drafts' ? 'full' : failure.limit;
}

interface NewFormProps {
  readonly clientId: string;
  readonly projectId: string;
  readonly initial: Values;
  readonly directory: BlockerDirectory;
  readonly outbox: Outbox<BlockerDraft>;
  readonly done: () => void;
}

/** The form. Every change is kept on the device; "Raise" puts it in line to be sent. */
export function NewForm({ clientId, projectId, initial, directory, outbox, done }: NewFormProps) {
  const { t } = useTranslation('blockers');
  const user = useSignedInUser();
  const names = useNames(directory);
  const can = useCan();
  const client = useApiClient();
  const queries = useQueryClient();
  const navigate = useNavigate();
  const [values, setValues] = useState<Values>(initial);
  const [errors, setErrors] = useState<Errors>({});
  const [problem, setProblem] = useState<
    'full' | 'notKept' | 'photoCount' | 'photoSize' | 'bytes'
  >();
  const [isKept, setKept] = useState(false);
  const [photos, setPhotos] = useState<readonly Photo[]>([]);

  const [inTurn] = useState(oneAfterAnother);
  const keep = (next: Values, state: 'writing' | 'waiting') =>
    inTurn(async () => {
      try {
        const content = { ...next, writerOrgId: directory.me.organisationId };
        await outbox.save(clientId, projectId, content, state);
        setProblem(undefined);
        setKept(true);
      } catch (failure) {
        logger.warn('A draft was not kept.', describeError(failure));
        setProblem(problemOf(failure));
        throw failure;
      }
    });

  // What was kept with a draft that is open again.
  useEffect(() => {
    void outbox.photosOf(clientId).then(setPhotos);
  }, [outbox, clientId]);

  const addPhotos = (files: readonly File[]) => {
    // The draft first, so that a photo never stands alone.
    keep(values, 'writing')
      .then(() =>
        inTurn(async () => {
          try {
            for (const file of files) {
              await outbox.addPhoto(clientId, projectId, crypto.randomUUID(), {
                type: file.type,
                bytes: await file.arrayBuffer(),
              });
            }
          } catch (failure) {
            logger.warn('A photo was not kept.', describeError(failure));
            setProblem(problemOf(failure));
          }
          setPhotos(await outbox.photosOf(clientId));
        }),
      )
      .catch(() => undefined);
  };

  const removePhoto = (photoId: string) => {
    void inTurn(async () => {
      await outbox.remove(photoId);
      setPhotos(await outbox.photosOf(clientId));
    });
  };

  const props = {
    values,
    errors,
    directory,
    onChange: (change: Partial<Values>) => {
      const next = { ...values, ...change };
      setValues(next);
      keep(next, 'writing').catch(() => undefined);
    },
  };
  const bind = useFieldProps(props);
  const companies = directory.companies
    .filter((one) => one.canBeNamed)
    .map((one) => ({ value: one.organisationId, label: names.pick(one) }));

  const send = async () => {
    // Offline, the sender takes it up when the signal is back.
    if (!navigator.onLine) return;
    const blockerId = (await sendDrafts(client)).get(clientId);
    if (blockerId === undefined) return;
    await queries.invalidateQueries({ queryKey: blockersKey(user, projectId) });
    if (can(BLOCKER_PERMISSIONS.view)) {
      await navigate({ to: RECORD_PATH, params: { projectId, blockerId } });
      seenSent(blockerId);
    }
  };

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found = checkNew(values, dubaiToday(), directory.me.placeRequired);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      // To the first field that is wrong, so that a keyboard or a screen reader lands on it.
      const form = event.currentTarget;
      requestAnimationFrame(() => {
        form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      });
      return;
    }
    keep(values, 'waiting')
      .then(async () => {
        done();
        draftsChanged();
        await send();
      })
      .catch((failure: unknown) => {
        logger.warn('A blocker was not sent yet.', describeError(failure));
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
      <PhotoField photos={photos} onAdd={addPhotos} onRemove={removePhoto} />
      <p role="status" className="text-sm text-text-muted">
        {problem ? t(`offline.${problem}`) : isKept ? t('offline.saved') : ''}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit">{t('form.submit')}</Button>
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            void inTurn(() => outbox.remove(clientId)).then(() => {
              done();
              draftsChanged();
            });
          }}
        >
          {t('offline.clear')}
        </Button>
        {can(BLOCKER_PERMISSIONS.view) && (
          <Link to={REGISTER_PATH} params={{ projectId }} className={buttonStyles('secondary')}>
            {t('form.cancel')}
          </Link>
        )}
      </div>
    </form>
  );
}
