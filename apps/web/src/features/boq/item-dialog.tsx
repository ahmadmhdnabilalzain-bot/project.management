import {
  BOQ_ITEM_KINDS,
  BOQ_ITEM_NO_MAX,
  BOQ_UNIT_MAX,
  boqItemInputSchema,
  type BoqItem,
  type BoqItemInput,
  type BoqItemKind,
  type BoqSection,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Select, TextArea, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useRemoveItem, useSaveItem } from './boq-queries';
import { CommandError } from './command-error';
import { FormDialog } from './form-dialog';

type Field = keyof BoqItemInput;

const draftOf = (item: BoqItem | undefined) => ({
  sectionId: item?.sectionId ?? '',
  itemNo: item?.itemNo ?? '',
  descriptionEn: item?.descriptionEn ?? '',
  descriptionAr: item?.descriptionAr ?? '',
  unit: item?.unit ?? '',
  quantity: item?.quantity ?? '',
  kind: item?.kind ?? ('measured' satisfies BoqItemKind),
});

/** A new item, or a change to one. The contract's own schema says what is wrong with a field. */
export function ItemDialog({
  projectId,
  billId,
  item,
  sections,
  onClose,
}: {
  readonly projectId: string;
  readonly billId: string;
  readonly item: BoqItem | undefined;
  readonly sections: readonly BoqSection[];
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('boq');
  const user = useSignedInUser();
  const save = useSaveItem(user, projectId, billId);
  const remove = useRemoveItem(user, projectId, billId);
  const [draft, setDraft] = useState(() => draftOf(item));
  const [faults, setFaults] = useState<readonly Field[]>([]);

  const field = (name: Field) => ({
    value: draft[name],
    error: faults.includes(name) ? t(`form.fault.${name}`) : undefined,
    onChange: (event: { target: { value: string } }) => {
      setDraft((before) => ({ ...before, [name]: event.target.value }));
    },
  });

  const submit = () => {
    const read = boqItemInputSchema.safeParse({
      ...draft,
      sectionId: draft.sectionId === '' ? null : draft.sectionId,
    });
    setFaults((read.error?.issues ?? []).map((issue) => issue.path[0] as Field));
    if (!read.success) return;
    save.mutate({ body: read.data, ...(item ? { item } : {}) }, { onSuccess: onClose });
  };

  return (
    <FormDialog
      title={t(item ? 'item.edit' : 'item.add')}
      submitLabel={t('form.save')}
      onClose={onClose}
      isSaving={save.isPending}
      error={save.error}
      onSubmit={submit}
      extra={
        item && (
          <Button
            variant="secondary"
            isLoading={remove.isPending}
            onClick={() => {
              remove.mutate(item, { onSuccess: onClose });
            }}
          >
            {t('item.remove')}
          </Button>
        )
      }
    >
      {remove.error !== null && <CommandError error={remove.error} />}
      <TextField label={t('item.no')} required maxLength={BOQ_ITEM_NO_MAX} {...field('itemNo')} />
      {sections.length > 0 && (
        <Select
          label={t('item.section')}
          placeholder={t('item.noSection')}
          options={sections.map((section) => ({
            value: section.id,
            label: `${section.code} ${section.title}`.trim(),
          }))}
          {...field('sectionId')}
        />
      )}
      <TextArea label={t('item.descriptionEn')} dir="ltr" lang="en" {...field('descriptionEn')} />
      <TextArea label={t('item.descriptionAr')} dir="rtl" lang="ar" {...field('descriptionAr')} />
      <TextField label={t('item.unit')} required maxLength={BOQ_UNIT_MAX} {...field('unit')} />
      <TextField label={t('item.quantity')} required inputMode="decimal" {...field('quantity')} />
      <Select
        label={t('item.kind')}
        options={BOQ_ITEM_KINDS.map((kind) => ({ value: kind, label: t(`kind.${kind}`) }))}
        {...field('kind')}
      />
    </FormDialog>
  );
}
