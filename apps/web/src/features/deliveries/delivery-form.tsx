import type { Delivery, PutDeliveryRequest, DeliveryChoices } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextField } from '../../components/ui';
import { CommandError } from './command-error';
import {
  emptyLine,
  formValues,
  KEEP_MATERIAL,
  requestOf,
  type FormValues,
  type LineValues,
} from './form-model';
import { useNames } from './names';

/** A new delivery, or an expected one being changed. */
export function DeliveryForm({
  title,
  choices,
  initial,
  isBusy,
  error,
  onClose,
  onSave,
}: {
  readonly title: string;
  readonly choices: DeliveryChoices;
  readonly initial?: Delivery;
  readonly isBusy: boolean;
  readonly error: unknown;
  readonly onClose: () => void;
  readonly onSave: (body: PutDeliveryRequest) => void;
}) {
  const { t } = useTranslation('deliveries');
  const { name, path } = useNames();
  const form = useId();
  const [values, setValues] = useState(() => formValues(initial));
  const [isTried, setTried] = useState(false);
  const made = requestOf(values);
  // Marked only after a try to save, and unmarked as soon as the field is right.
  const wrong = isTried && 'wrong' in made ? made.wrong : new Set<string>();
  const set =
    (field: Exclude<keyof FormValues, 'lines'>) => (event: { target: { value: string } }) => {
      setValues((now) => ({ ...now, [field]: event.target.value }));
    };
  const problem = (field: string) => (wrong.has(field) ? t('form.wrong') : undefined);
  const setLine = (key: string, change: Partial<LineValues>) => {
    setValues((now) => ({
      ...now,
      lines: now.lines.map((line) => (line.key === key ? { ...line, ...change } : line)),
    }));
  };

  const save = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if ('body' in made) onSave(made.body);
  };

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={title}
      footer={(dismiss) => (
        <>
          <Button variant="secondary" onClick={dismiss}>
            {t('close')}
          </Button>
          <Button type="submit" form={form} disabled={isBusy}>
            {t('form.save')}
          </Button>
        </>
      )}
    >
      <form id={form} onSubmit={save} className="flex flex-col gap-3" noValidate>
        <TextField
          label={t('supplier')}
          value={values.supplierName}
          error={problem('supplierName')}
          onChange={set('supplierName')}
        />
        <Select
          label={t('workPackage')}
          value={values.wbsNodeId}
          error={problem('wbsNodeId')}
          placeholder={t('form.choose')}
          options={choices.workPackages.map((node) => ({ value: node.id, label: path(node) }))}
          onChange={set('wbsNodeId')}
        />
        {choices.holders.length > 0 && (
          <Select
            label={t('form.holder')}
            value={values.holderOrgId}
            placeholder={t('form.ownCompany')}
            options={choices.holders.map((one) => ({ value: one.orgId, label: name(one) }))}
            onChange={set('holderOrgId')}
          />
        )}
        <TextField
          type="date"
          label={t('expectedOn')}
          value={values.expectedOn}
          error={problem('expectedOn')}
          onChange={set('expectedOn')}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            label={t('noteNo')}
            value={values.deliveryNoteNo}
            onChange={set('deliveryNoteNo')}
          />
          <TextField label={t('poRef')} value={values.poRef} onChange={set('poRef')} />
        </div>
        {values.lines.map((line, index) => (
          <LineFields
            key={line.key}
            number={index + 1}
            line={line}
            choices={choices}
            problem={(field) => problem(`lines.${String(index)}.${field}`)}
            onChange={(change) => {
              setLine(line.key, change);
            }}
            {...(values.lines.length > 1
              ? {
                  onRemove: () => {
                    setValues((now) => ({
                      ...now,
                      lines: now.lines.filter((one) => one.key !== line.key),
                    }));
                  },
                }
              : {})}
          />
        ))}
        <Button
          type="button"
          variant="secondary"
          className="self-start"
          onClick={() => {
            setValues((now) => ({ ...now, lines: [...now.lines, emptyLine()] }));
          }}
        >
          {t('form.addLine')}
        </Button>
      </form>
      <CommandError error={error} />
    </Dialog>
  );
}

function LineFields({
  number,
  line,
  choices,
  problem,
  onChange,
  onRemove,
}: {
  readonly number: number;
  readonly line: LineValues;
  readonly choices: DeliveryChoices;
  readonly problem: (field: string) => string | undefined;
  readonly onChange: (change: Partial<LineValues>) => void;
  readonly onRemove?: () => void;
}) {
  const { t } = useTranslation('deliveries');
  const { material } = useNames();
  return (
    <fieldset className="flex flex-col gap-3 rounded-card border border-card-line p-3">
      <legend className="px-1 font-medium">{t('form.line', { number })}</legend>
      <TextField
        label={t('description')}
        value={line.description}
        error={problem('description')}
        onChange={(event) => {
          onChange({ description: event.target.value });
        }}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          label={t('expectedQty')}
          inputMode="decimal"
          value={line.expectedQty}
          error={problem('expectedQty')}
          onChange={(event) => {
            onChange({ expectedQty: event.target.value });
          }}
        />
        <TextField
          label={t('unit')}
          value={line.uom}
          error={problem('uom')}
          onChange={(event) => {
            onChange({ uom: event.target.value });
          }}
        />
      </div>
      {(line.kept !== undefined || choices.materialSubmittals.length > 0) && (
        <Select
          label={t('material')}
          value={line.material}
          placeholder={t('noMaterial')}
          options={[
            ...(line.kept === undefined
              ? []
              : [
                  {
                    value: KEEP_MATERIAL,
                    label: line.kept.submittal
                      ? material(line.kept.submittal)
                      : t('materialRestricted'),
                  },
                ]),
            ...choices.materialSubmittals
              .filter((one) => one.id !== line.kept?.submittal?.id)
              .map((one) => ({ value: one.id, label: material(one) })),
          ]}
          onChange={(event) => {
            onChange({ material: event.target.value });
          }}
        />
      )}
      {onRemove && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="self-start"
          onClick={onRemove}
        >
          {t('form.removeLine', { number })}
        </Button>
      )}
    </fieldset>
  );
}
