import type { DecisionDetail } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card, Dialog, Heading, TextArea, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from '../submittals/command-error';
import { CheckBox } from './check-box';
import { languageOf, useBilingual } from './decision-text';
import { useDecisionPart } from './queries';

type Option = DecisionDetail['options'][number];

/** The choices put to the client. Changed only while the decision is with the company asking. */
export function DecisionOptions({
  projectId,
  decision,
}: {
  readonly projectId: string;
  readonly decision: DecisionDetail;
}) {
  const { t } = useTranslation('decisions');
  const user = useSignedInUser();
  const pick = useBilingual();
  const remove = useDecisionPart(user, projectId, decision);
  const [editing, setEditing] = useState<Option | 'new'>();
  const canEdit = decision.actions.includes('edit');
  return (
    <Card className="flex flex-col items-start gap-3">
      <Heading level={2} className="text-lg">
        {t('options')}
      </Heading>
      {remove.error && <CommandError error={remove.error} />}
      {decision.options.length === 0 ? (
        <p className="text-text-muted">{t('noOptions')}</p>
      ) : (
        <ul className="flex w-full flex-col divide-y divide-divider">
          {decision.options.map((option) => {
            const name = pick(option.labelEn, option.labelAr);
            return (
              <li key={option.id} className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0">
                <p className="flex flex-wrap items-center gap-2 font-medium">
                  <bdi>{name}</bdi>
                  {option.recommended && <Badge tone="info">{t('recommended')}</Badge>}
                  {decision.selectedOptionId === option.id && (
                    <Badge tone="success">{t('chosen')}</Badge>
                  )}
                </p>
                {option.description !== null && (
                  <p dir="auto" lang={option.lang} className="whitespace-pre-wrap">
                    {option.description}
                  </p>
                )}
                {canEdit && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label={t('editOptionNamed', { name })}
                      onClick={() => {
                        setEditing(option);
                      }}
                    >
                      {t('editOption')}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label={t('removeOptionNamed', { name })}
                      isLoading={remove.isPending}
                      onClick={() => {
                        remove.mutate({ change: 'removeOption', optionId: option.id });
                      }}
                    >
                      {t('remove')}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {canEdit && (
        <Button
          variant="secondary"
          onClick={() => {
            setEditing('new');
          }}
        >
          {t('addOption')}
        </Button>
      )}
      {editing !== undefined && (
        <OptionDialog
          projectId={projectId}
          decision={decision}
          option={editing === 'new' ? undefined : editing}
          onClose={() => {
            setEditing(undefined);
          }}
        />
      )}
    </Card>
  );
}

function OptionDialog({
  projectId,
  decision,
  option,
  onClose,
}: {
  readonly projectId: string;
  readonly decision: DecisionDetail;
  readonly option: Option | undefined;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('decisions');
  const user = useSignedInUser();
  const form = useId();
  // The version this form started from: a change made meanwhile is refused, not overwritten.
  const [base] = useState(decision);
  const save = useDecisionPart(user, projectId, base);
  const [labelEn, setLabelEn] = useState(option?.labelEn ?? '');
  const [labelAr, setLabelAr] = useState(option?.labelAr ?? '');
  const [description, setDescription] = useState(option?.description ?? '');
  const [recommended, setRecommended] = useState(option?.recommended ?? false);
  const [isTried, setTried] = useState(false);
  const isUnnamed = labelEn.trim() === '' && labelAr.trim() === '';

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (isUnnamed) return;
    const optional = (value: string) => (value.trim() === '' ? null : value.trim());
    const body = {
      labelEn: optional(labelEn),
      labelAr: optional(labelAr),
      description: optional(description),
      lang: languageOf(`${description}${labelEn}${labelAr}`),
      recommended,
    };
    save.mutate(
      option
        ? { change: 'updateOption', optionId: option.id, body }
        : { change: 'addOption', body },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog
      isOpen
      title={t(option ? 'editOption' : 'addOption')}
      onClose={onClose}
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
      <form id={form} noValidate onSubmit={submit} className="flex flex-col gap-3">
        {save.error && <CommandError error={save.error} />}
        <TextField
          label={t('field.optionEn')}
          dir="auto"
          maxLength={120}
          hint={t('field.titleHint')}
          value={labelEn}
          error={isTried && isUnnamed ? t('formError.required') : undefined}
          onChange={(event) => {
            setLabelEn(event.target.value);
          }}
        />
        <TextField
          label={t('field.optionAr')}
          dir="rtl"
          lang="ar"
          maxLength={120}
          value={labelAr}
          onChange={(event) => {
            setLabelAr(event.target.value);
          }}
        />
        <TextArea
          label={t('field.optionDescription')}
          hint={t('noMoney')}
          rows={3}
          maxLength={4000}
          value={description}
          onChange={(event) => {
            setDescription(event.target.value);
          }}
        />
        <CheckBox label={t('recommended')} checked={recommended} onChange={setRecommended} />
      </form>
    </Dialog>
  );
}
