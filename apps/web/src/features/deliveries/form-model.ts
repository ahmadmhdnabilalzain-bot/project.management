import { putDeliveryRequestSchema, type Delivery, type PutDeliveryRequest } from '@pm/contracts';
import { quantityOf } from '../../i18n/digits';

/** The choice that leaves a line's link as it is, also one this person may not see. */
export const KEEP_MATERIAL = 'keep';

export interface LineValues {
  /** For React only: which row is which while rows come and go. */
  readonly key: string;
  readonly description: string;
  readonly uom: string;
  readonly expectedQty: string;
  /** `''` for none, {@link KEEP_MATERIAL}, or the submittal chosen. */
  readonly material: string;
  /** The link the line already has. */
  readonly kept?: NonNullable<Delivery['lines'][number]['material']>;
}

export interface FormValues {
  readonly supplierName: string;
  readonly wbsNodeId: string;
  readonly holderOrgId: string;
  readonly expectedOn: string;
  readonly deliveryNoteNo: string;
  readonly poRef: string;
  readonly lines: readonly LineValues[];
}

export const emptyLine = (): LineValues => ({
  key: crypto.randomUUID(),
  description: '',
  uom: '',
  expectedQty: '',
  material: '',
});

export function formValues(of: Delivery | undefined): FormValues {
  return {
    supplierName: of?.supplierName ?? '',
    wbsNodeId: of?.wbsNodeId ?? '',
    holderOrgId: of?.holderOrgId ?? '',
    expectedOn: of?.expectedOn ?? '',
    deliveryNoteNo: of?.deliveryNoteNo ?? '',
    poRef: of?.poRef ?? '',
    lines: of?.lines.map((line) => ({
      key: line.id,
      description: line.description,
      uom: line.uom,
      expectedQty: String(line.expectedQty),
      ...(line.material === null
        ? { material: '' }
        : { material: KEEP_MATERIAL, kept: line.material }),
    })) ?? [emptyLine()],
  };
}

const optional = <K extends string>(key: K, value: string) =>
  (value.trim() === '' ? {} : { [key]: value.trim() }) as Partial<Record<K, string>>;

/** The request the values make, or the paths of the fields that stop it. */
export function requestOf(
  values: FormValues,
): { readonly body: PutDeliveryRequest } | { readonly wrong: ReadonlySet<string> } {
  const parsed = putDeliveryRequestSchema.safeParse({
    supplierName: values.supplierName,
    wbsNodeId: values.wbsNodeId,
    expectedOn: values.expectedOn,
    ...optional('holderOrgId', values.holderOrgId),
    ...optional('deliveryNoteNo', values.deliveryNoteNo),
    ...optional('poRef', values.poRef),
    lines: values.lines.map((line) => ({
      description: line.description,
      uom: line.uom,
      expectedQty: quantityOf(line.expectedQty),
      // A kept line is keyed by the id of the line it came from.
      ...(line.material === KEEP_MATERIAL
        ? { keepMaterialOf: line.key }
        : optional('materialSubmittalId', line.material)),
    })),
  });
  return parsed.success
    ? { body: parsed.data }
    : { wrong: new Set(parsed.error.issues.map((issue) => issue.path.join('.'))) };
}
