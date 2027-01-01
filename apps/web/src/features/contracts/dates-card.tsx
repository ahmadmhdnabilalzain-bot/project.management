import {
  CONTRACT_DATE_MAX,
  CONTRACT_DATE_MIN,
  CONTRACT_DATE_REASON_MAX,
  type Contract,
  type ContractDatesView,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  Card,
  ErrorState,
  Select,
  Skeleton,
  TextArea,
  TextField,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { useAppendDate, useContractDates } from './contract-queries';
import { FormDialog } from './form-dialog';

/** The completion date and every change to it. Every company on the project reads all of it. */
export function DatesCard({
  projectId,
  contract,
  canWrite,
}: {
  readonly projectId: string;
  readonly contract: Contract;
  readonly canWrite: boolean;
}) {
  const { t } = useTranslation('contracts');
  const format = useFormatters();
  const user = useSignedInUser();
  const dates = useContractDates(user, projectId, contract.id, true);
  const [isWriting, setWriting] = useState(false);
  const day = (value: string) => format.date(new Date(value));
  const { data } = dates;
  const current = data?.currentCompletionDate ?? null;

  return (
    <Card title={t('dates.title')}>
      {dates.error && !data ? (
        <ErrorState
          title={t('dates.errorTitle')}
          error={dates.error}
          onRetry={() => void dates.refetch()}
          headingLevel={3}
        />
      ) : null}
      {dates.isPending && <Skeleton />}
      {data && current === null && <p className="text-text-muted">{t('dates.none')}</p>}
      {data && current !== null && (
        <>
          <p className="text-2xl font-medium">{day(current)}</p>
          {data.initialCompletionDate !== null && data.initialCompletionDate !== current && (
            <p className="text-sm text-text-muted">
              {t('dates.original')}: {day(data.initialCompletionDate)}
            </p>
          )}
          <h3 className="mt-4 text-sm font-medium text-text-muted">{t('dates.history')}</h3>
          <ol className="divide-y divide-divider">
            {[...data.adjustments].reverse().map((entry) => (
              <li key={entry.seq} className="py-2">
                <p className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <span className="font-medium">{t(`dates.entry.${entry.kind}`)}</span>
                  <span>{day(entry.dateAfter)}</span>
                </p>
                <p>
                  <bdi>{entry.reason}</bdi>
                </p>
                <p className="text-sm text-text-muted">
                  {t('dates.recordedOn', { date: day(entry.decidedAt) })}
                  {entry.daysDelta !== 0 && (
                    <>
                      {' · '}
                      <bdi>
                        {t('dates.days', {
                          count: Math.abs(entry.daysDelta),
                          sign: entry.daysDelta > 0 ? '+' : '−',
                        })}
                      </bdi>
                    </>
                  )}
                </p>
              </li>
            ))}
          </ol>
        </>
      )}
      {data && canWrite && (
        <Button
          variant="secondary"
          size="sm"
          className="mt-3"
          onClick={() => {
            setWriting(true);
          }}
        >
          {t(current === null ? 'dates.record' : 'dates.correct')}
        </Button>
      )}
      {isWriting && data && (
        <DateDialog
          projectId={projectId}
          contract={contract}
          dates={data}
          onClose={() => {
            setWriting(false);
          }}
        />
      )}
    </Card>
  );
}

function DateDialog({
  projectId,
  contract,
  dates,
  onClose,
}: {
  readonly projectId: string;
  readonly contract: Contract;
  readonly dates: ContractDatesView;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('contracts');
  const format = useFormatters();
  const user = useSignedInUser();
  const append = useAppendDate(user, projectId, contract.id);
  // What the person saw when they started: a change meanwhile is refused, not overwritten.
  const [seen] = useState({ ifMatch: contract.rowVersion, lastSeq: dates.lastSeq });
  const isCorrection = dates.lastSeq > 0;
  const correctable = dates.adjustments.filter((entry) => entry.kind !== 'correction');
  const [correctsSeq, setCorrectsSeq] = useState(correctable.at(-1)?.seq ?? 0);
  const [dateAfter, setDateAfter] = useState('');
  const [reason, setReason] = useState('');
  const [isChecked, setChecked] = useState(false);
  const isDay = dateAfter >= CONTRACT_DATE_MIN && dateAfter <= CONTRACT_DATE_MAX;

  return (
    <FormDialog
      title={t(isCorrection ? 'dates.correct' : 'dates.record')}
      submitLabel={t('form.save')}
      onClose={onClose}
      isSaving={append.isPending}
      error={append.error}
      onSubmit={() => {
        setChecked(true);
        if (!isDay || reason.trim() === '') return;
        const written = { dateAfter, reason: reason.trim() };
        const body = isCorrection
          ? { kind: 'correction' as const, ...written, correctsSeq, lastSeq: seen.lastSeq }
          : { kind: 'initial' as const, ...written };
        append.mutate({ body, ifMatch: seen.ifMatch }, { onSuccess: onClose });
      }}
    >
      {isCorrection && (
        <Select
          label={t('dates.which')}
          value={String(correctsSeq)}
          options={correctable.map((entry) => ({
            value: String(entry.seq),
            label: t('dates.entryOption', {
              entry: t(`dates.entry.${entry.kind}`),
              date: format.date(new Date(entry.dateAfter)),
            }),
          }))}
          onChange={(event) => {
            setCorrectsSeq(Number(event.target.value));
          }}
        />
      )}
      <TextField
        type="date"
        label={t(isCorrection ? 'dates.shouldHaveBeen' : 'dates.newDate')}
        required
        min={CONTRACT_DATE_MIN}
        max={CONTRACT_DATE_MAX}
        value={dateAfter}
        error={isChecked && !isDay ? t('form.required') : undefined}
        onChange={(event) => {
          setDateAfter(event.target.value);
        }}
      />
      <TextArea
        label={t('dates.reason')}
        hint={t('dates.seenByAll')}
        required
        maxLength={CONTRACT_DATE_REASON_MAX}
        value={reason}
        error={isChecked && reason.trim() === '' ? t('form.required') : undefined}
        onChange={(event) => {
          setReason(event.target.value);
        }}
      />
    </FormDialog>
  );
}
