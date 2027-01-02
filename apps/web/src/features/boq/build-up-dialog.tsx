/** What one unit of an item is built from. Only the company that owns the bill opens this. */
import {
  BOQ_COMPONENT_KINDS,
  BOQ_COMPONENTS_MAX,
  BOQ_CURRENCY,
  type BoqBuildUp,
  type BoqComponentKind,
  type BoqItem,
} from '@pm/contracts';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { formatAmount } from '../contracts/money';
import { useBuildUp, useSaveBuildUp, useApplyBuildUp } from './build-up-queries';
import { emptyRow, readRow, rowOf, type Row, type RowFault } from './build-up-rows';
import { ComponentFields } from './component-fields';
import { FormDialog } from './form-dialog';

interface Props {
  readonly projectId: string;
  readonly billId: string;
  readonly item: BoqItem;
  /** A draft of the company's own that the person may price. */
  readonly mayEdit: boolean;
  readonly onClose: () => void;
}

export function BuildUpDialog(props: Props) {
  const { t } = useTranslation('boq');
  const user = useSignedInUser();
  const { projectId, billId, item } = props;
  const at = { projectId, billId, itemId: item.id };
  const buildUp = useBuildUp(user, at);
  const save = useSaveBuildUp(user, at);
  const apply = useApplyBuildUp(user, at);
  const title = t('rates.title', { item: item.itemNo });

  if (buildUp.data === undefined) {
    return (
      <Dialog isOpen appliesAtOnce title={title} onClose={props.onClose}>
        {buildUp.error ? (
          <ErrorState
            title={t('rates.errorTitle')}
            error={buildUp.error}
            onRetry={() => void buildUp.refetch()}
            headingLevel={3}
          />
        ) : (
          <Skeleton />
        )}
      </Dialog>
    );
  }
  // Saved again or changed by someone else: the fields start over from what is held.
  return (
    <BuildUpForm
      key={buildUp.data.rowVersion ?? 0}
      {...props}
      title={title}
      buildUp={buildUp.data}
      save={save}
      apply={apply}
    />
  );
}

function BuildUpForm({
  title,
  item,
  buildUp,
  mayEdit,
  onClose,
  save,
  apply,
}: Props & {
  readonly title: string;
  readonly buildUp: BoqBuildUp;
  readonly save: ReturnType<typeof useSaveBuildUp>;
  readonly apply: ReturnType<typeof useApplyBuildUp>;
}) {
  const { t } = useTranslation('boq');
  const { locale } = useFormatters();
  const [initial] = useState(() =>
    buildUp.components.map((part, index) => rowOf(part, String(index))),
  );
  const [rows, setRows] = useState<readonly Row[]>(initial);
  const [faults, setFaults] = useState<ReadonlyMap<string, readonly RowFault[]>>(new Map());
  const nextKey = useRef(initial.length);
  const isChanged = JSON.stringify(rows) !== JSON.stringify(initial);

  const submit = () => {
    const read = rows.map((row) => ({ key: row.key, ...readRow(row) }));
    setFaults(new Map(read.flatMap((row) => ('faults' in row ? [[row.key, row.faults]] : []))));
    const components = read.flatMap((row) => ('part' in row ? [row.part] : []));
    if (components.length < rows.length) return;
    apply.reset();
    save.mutate({ body: { currency: BOQ_CURRENCY, components }, ifMatch: buildUp.rowVersion });
  };

  const rate = (
    <p className="text-sm">
      {t('rates.rate', { unit: item.unit })}{' '}
      <strong className="numbers">{formatAmount(buildUp.rateMinor, BOQ_CURRENCY, locale)}</strong>
      {buildUp.isUsed && <span className="text-text-muted"> · {t('rates.used')}</span>}
    </p>
  );
  const list = (
    <>
      {rows.length === 0 && <p className="text-sm text-text-muted">{t('rates.empty')}</p>}
      {rows.map((row, index) => (
        <ComponentFields
          key={row.key}
          number={index + 1}
          row={row}
          kinds={BOQ_COMPONENT_KINDS satisfies readonly BoqComponentKind[]}
          faults={faults.get(row.key) ?? []}
          isReadOnly={!mayEdit}
          onChange={(next) => {
            setRows(rows.map((each) => (each.key === row.key ? next : each)));
          }}
          onRemove={() => {
            setRows(rows.filter((each) => each.key !== row.key));
          }}
        />
      ))}
    </>
  );

  if (!mayEdit) {
    return (
      <Dialog isOpen appliesAtOnce size="wide" title={title} onClose={onClose}>
        <div className="flex flex-col gap-3">
          {list}
          {rate}
        </div>
      </Dialog>
    );
  }
  return (
    <FormDialog
      title={title}
      size="wide"
      hasEntries={isChanged}
      submitLabel={t('form.save')}
      onClose={onClose}
      isSaving={save.isPending}
      error={save.error ?? apply.error}
      onSubmit={submit}
      extra={
        <Button
          variant="secondary"
          isLoading={apply.isPending}
          // What is used is what is saved, never what is on the screen only.
          disabled={isChanged || buildUp.rowVersion === null || buildUp.isUsed}
          onClick={() => {
            if (buildUp.rowVersion !== null) {
              apply.mutate(buildUp.rowVersion, { onSuccess: onClose });
            }
          }}
        >
          {t('rates.use')}
        </Button>
      }
    >
      {list}
      <Button
        variant="secondary"
        className="self-start"
        disabled={rows.length >= BOQ_COMPONENTS_MAX}
        onClick={() => {
          setRows([...rows, emptyRow(String(nextKey.current++))]);
        }}
      >
        {t('rates.add')}
      </Button>
      {isChanged ? <p className="text-sm text-text-muted">{t('rates.unsaved')}</p> : rate}
    </FormDialog>
  );
}
