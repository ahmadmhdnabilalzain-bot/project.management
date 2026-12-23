import {
  BLOCKER_IMPACT_LEVELS,
  BLOCKER_REASON_CATEGORIES,
  type BlockerChoices,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApiClient } from '../../api/api-client-context';
import { Button, Card, Select, TextArea, TextField } from '../../components/ui';
import { describeError, logger } from '../../observability/logger';
import { OutboxFullError, type Outbox } from './offline/outbox';
import { oneAfterAnother } from './one-after-another';
import { draftsChanged, sendDrafts, type BlockerDraft } from './offline/session';

export type Fields = Omit<BlockerDraft, 'blockedOrgId'>;

export const EMPTY_FIELDS: Fields = {
  title: '',
  reasonCategory: '',
  impactLevel: '',
  neededBy: '',
  wbsNodeId: '',
  blockingOrgId: '',
  description: '',
};

const REQUIRED = ['title', 'reasonCategory', 'impactLevel', 'neededBy', 'wbsNodeId'] as const;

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
  const [problem, setProblem] = useState<'full' | 'notKept'>();
  const [isKept, setKept] = useState(false);
  const [wasTried, setTried] = useState(false);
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
        setProblem(failure instanceof OutboxFullError ? 'full' : 'notKept');
        throw failure;
      }
    });

  const change = (name: keyof Fields) => (event: { target: { value: string } }) => {
    const next: Fields = { ...fields, [name]: event.target.value };
    setFields(next);
    keep(next, 'writing').catch(() => undefined);
  };

  const raise = (event: { preventDefault: () => void }) => {
    event.preventDefault();
    setTried(true);
    if (REQUIRED.some((name) => fields[name].trim() === '')) return;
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

  const error = (name: (typeof REQUIRED)[number]) =>
    wasTried && fields[name].trim() === '' ? t('form.required') : undefined;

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
        <Select
          label={t('form.activity')}
          required
          value={fields.wbsNodeId}
          placeholder={t('form.choose')}
          error={error('wbsNodeId')}
          options={choices.activities.map((activity) => ({
            value: activity.id,
            label: `${activity.code} · ${isArabic ? (activity.nameAr ?? activity.nameEn) : activity.nameEn}`,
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
          value={fields.blockingOrgId}
          options={[
            { value: '', label: t('form.blockingAuto') },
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
