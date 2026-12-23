import {
  BLOCKER_IMPACT_LEVELS,
  BLOCKER_REASON_CATEGORIES,
  type BlockerChoices,
} from '@pm/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApiClient } from '../../api/api-client-context';
import { Button, Card, Select, TextArea, TextField } from '../../components/ui';
import { describeError, logger } from '../../observability/logger';
import { OutboxFullError, type Outbox, type Photo } from './offline/outbox';
import { oneAfterAnother } from './one-after-another';
import { PhotoField } from './photo-field';
import { draftsChanged, sendDrafts, type BlockerDraft } from './offline/session';

export type Fields = Omit<BlockerDraft, 'blockedOrgId'>;

export const EMPTY_FIELDS: Fields = {
  title: '',
  reasonCategory: '',
  impactLevel: '',
  neededBy: '',
  wbsNodeId: '',
  locationId: '',
  blockingOrgId: '',
  description: '',
};

function problemOf(failure: unknown) {
  if (!(failure instanceof OutboxFullError)) return 'notKept';
  return failure.limit === 'drafts' ? 'full' : failure.limit;
}

type FieldName = 'title' | 'reasonCategory' | 'impactLevel' | 'neededBy' | 'wbsNodeId';
type Required = FieldName | 'locationId' | 'blockingOrgId';

/**
 * A blocker names a place or an activity, and a person limited to places names one. Without an
 * activity the responsibility matrix has nothing to find the company by, so it is chosen.
 */
function missing(fields: Fields, locationRequired: boolean): ReadonlySet<Required> {
  const wanted: Required[] = ['title', 'reasonCategory', 'impactLevel', 'neededBy'];
  if (locationRequired) wanted.push('locationId');
  else if (fields.locationId === '') wanted.push('wbsNodeId');
  if (fields.wbsNodeId === '') wanted.push('blockingOrgId');
  return new Set(wanted.filter((name) => fields[name].trim() === ''));
}

interface FormProps {
  readonly clientId: string;
  readonly projectId: string;
  readonly initial: Fields;
  readonly choices: BlockerChoices;
  readonly outbox: Outbox<BlockerDraft>;
  readonly done: () => void;
}

export function BlockerForm({ clientId, projectId, initial, choices, outbox, done }: FormProps) {
  const { t, i18n } = useTranslation('blockers');
  const client = useApiClient();
  const [fields, setFields] = useState<Fields>(initial);
  const [problem, setProblem] = useState<
    'full' | 'notKept' | 'photoCount' | 'photoSize' | 'bytes'
  >();
  const [isKept, setKept] = useState(false);
  const [wasTried, setTried] = useState(false);
  const [photos, setPhotos] = useState<readonly Photo[]>([]);
  const isArabic = i18n.language === 'ar';

  const [inTurn] = useState(oneAfterAnother);
  const keep = (next: Fields, state: 'writing' | 'waiting') =>
    inTurn(async () => {
      try {
        await outbox.save(
          clientId,
          projectId,
          { ...next, blockedOrgId: choices.organisationId },
          state,
        );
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
    keep(fields, 'writing')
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

  const change = (name: keyof Fields) => (event: { target: { value: string } }) => {
    const next: Fields = { ...fields, [name]: event.target.value };
    setFields(next);
    keep(next, 'writing').catch(() => undefined);
  };

  const raise = (event: { preventDefault: () => void }) => {
    event.preventDefault();
    setTried(true);
    if (missing(fields, choices.locationRequired).size > 0) return;
    keep(fields, 'waiting')
      .then(async () => {
        done();
        draftsChanged();
        // Offline, the sender takes it up when the signal is back.
        if (navigator.onLine) await sendDrafts(client);
      })
      .catch((failure: unknown) => {
        logger.warn('A blocker was not sent yet.', describeError(failure));
      });
  };

  const lacking = missing(fields, choices.locationRequired);
  const error = (name: Required) =>
    wasTried && lacking.has(name) ? t('form.required') : undefined;
  const named = (node: { code: string; nameEn: string; nameAr: string | null }) =>
    `${node.code} · ${isArabic ? (node.nameAr ?? node.nameEn) : node.nameEn}`;

  return (
    <Card>
      <form className="flex flex-col gap-3" onSubmit={raise} noValidate>
        <TextField
          label={t('form.title')}
          value={fields.title}
          maxLength={200}
          required
          dir="auto"
          error={error('title')}
          onChange={change('title')}
        />
        {choices.locations.length > 0 && (
          <Select
            label={t('form.place')}
            required={choices.locationRequired}
            value={fields.locationId}
            placeholder={t('form.choose')}
            error={error('locationId')}
            options={choices.locations.map((place) => ({ value: place.id, label: named(place) }))}
            onChange={change('locationId')}
          />
        )}
        <Select
          label={t('form.activity')}
          required={!choices.locationRequired && fields.locationId === ''}
          value={fields.wbsNodeId}
          placeholder={t('form.choose')}
          error={error('wbsNodeId')}
          options={choices.activities.map((activity) => ({
            value: activity.id,
            label: named(activity),
          }))}
          onChange={change('wbsNodeId')}
        />
        <Select
          label={t('form.reason')}
          required
          value={fields.reasonCategory}
          placeholder={t('form.choose')}
          error={error('reasonCategory')}
          options={BLOCKER_REASON_CATEGORIES.map((value) => ({
            value,
            label: t(`reason.${value}`),
          }))}
          onChange={change('reasonCategory')}
        />
        <Select
          label={t('form.impact')}
          required
          value={fields.impactLevel}
          placeholder={t('form.choose')}
          error={error('impactLevel')}
          options={BLOCKER_IMPACT_LEVELS.map((value) => ({ value, label: t(`impact.${value}`) }))}
          onChange={change('impactLevel')}
        />
        <TextField
          label={t('form.neededBy')}
          type="date"
          required
          value={fields.neededBy}
          error={error('neededBy')}
          onChange={change('neededBy')}
        />
        <Select
          label={t('form.blocking')}
          required={fields.wbsNodeId === ''}
          error={error('blockingOrgId')}
          value={fields.blockingOrgId}
          options={[
            {
              value: '',
              label: t(fields.wbsNodeId === '' ? 'form.choose' : 'form.blockingAuto'),
            },
            ...choices.companies
              .filter((company) => company.organisationId !== choices.organisationId)
              .map((company) => ({
                value: company.organisationId,
                label: isArabic ? (company.nameAr ?? company.nameEn) : company.nameEn,
              })),
          ]}
          onChange={change('blockingOrgId')}
        />
        <TextArea
          label={t('form.details')}
          value={fields.description}
          maxLength={4000}
          onChange={change('description')}
        />
        <PhotoField photos={photos} onAdd={addPhotos} onRemove={removePhoto} />
        <p role="status" className="text-sm text-text-muted">
          {problem ? t(`form.${problem}`) : isKept ? t('form.saved') : ''}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit">{t('form.raise')}</Button>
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
            {t('form.clear')}
          </Button>
        </div>
      </form>
    </Card>
  );
}
