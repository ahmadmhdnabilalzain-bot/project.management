import {
  PTW_CONFIRMATION_KINDS,
  PTW_GAS_KINDS,
  PTW_TYPES,
  type PermitDetail,
  type PtwReadingKind,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card, TextField } from '../../components/ui';
import { useSlotTime } from '../quality/slot-time';
import type { PermitCommand } from './permit-commands';

/** The gas tests and confirmations this kind of work needs. */
function neededFor(type: PermitDetail['type']): readonly PtwReadingKind[] {
  const { checks } = PTW_TYPES[type];
  const [isolation, energisation, area] = PTW_CONFIRMATION_KINDS;
  return [
    ...(checks.includes('gas_test_within_limit') ? PTW_GAS_KINDS : []),
    ...(checks.includes('isolation_confirmed') ? [isolation, energisation] : []),
    ...(checks.includes('hot_work_area_cleared') ? [area] : []),
  ];
}

const isGas = (kind: PtwReadingKind): boolean =>
  (PTW_GAS_KINDS as readonly string[]).includes(kind);

/** What was read at the place, and recording one more. The server judges each. */
export function Readings({
  permit,
  canRecord,
  isBusy,
  onRun,
}: {
  readonly permit: PermitDetail;
  readonly canRecord: boolean;
  readonly isBusy: boolean;
  readonly onRun: (command: PermitCommand) => void;
}) {
  const { t } = useTranslation('hse');
  const slotTime = useSlotTime();
  const needed = neededFor(permit.type);
  if (needed.length === 0 && permit.readings.length === 0) return null;
  return (
    <Card title={t('permit.readings')}>
      <ul>
        {permit.readings.map((reading) => (
          <li
            key={`${reading.kind}-${reading.takenAt}`}
            className="flex flex-wrap items-center gap-2 py-1"
          >
            <span>{t(`permit.reading.${reading.kind}`)}</span>
            {reading.value !== null && <bdi dir="ltr">{reading.value}</bdi>}
            <span className="text-sm text-text-muted">{slotTime(reading.takenAt)}</span>
            {!reading.withinLimit && <Badge tone="danger">{t('permit.overLimit')}</Badge>}
          </li>
        ))}
      </ul>
      {canRecord &&
        needed.map((kind) =>
          isGas(kind) ? (
            <GasReading key={kind} kind={kind} isBusy={isBusy} onRun={onRun} />
          ) : (
            <Button
              key={kind}
              className="me-2 mt-2"
              variant="secondary"
              disabled={isBusy}
              onClick={() => {
                onRun({ kind: 'reading', reading: { kind } });
              }}
            >
              {t(`permit.record.${kind as 'isolation_confirmed'}`)}
            </Button>
          ),
        )}
    </Card>
  );
}

function GasReading({
  kind,
  isBusy,
  onRun,
}: {
  readonly kind: PtwReadingKind;
  readonly isBusy: boolean;
  readonly onRun: (command: PermitCommand) => void;
}) {
  const { t } = useTranslation('hse');
  const [value, setValue] = useState('');
  const number = Number(value);
  const isNumber = value.trim() !== '' && Number.isFinite(number) && number >= 0;
  return (
    <div className="mt-2 flex flex-wrap items-end gap-2">
      <TextField
        label={t(`permit.reading.${kind}`)}
        type="number"
        inputMode="decimal"
        value={value}
        onChange={(event) => {
          setValue(event.target.value);
        }}
      />
      <Button
        variant="secondary"
        disabled={!isNumber || isBusy}
        onClick={() => {
          onRun({ kind: 'reading', reading: { kind, value: number } });
          setValue('');
        }}
      >
        {t('permit.recordValue', { name: t(`permit.reading.${kind}`) })}
      </Button>
    </div>
  );
}
