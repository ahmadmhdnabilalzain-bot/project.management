import {
  createDeliveryRequestSchema,
  type CreateDeliveryRequest,
  type Delivery,
} from '@pm/contracts';

export interface LineValues {
  /** For React only: which row is which while rows come and go. */
  readonly key: string;
  readonly description: string;
  readonly uom: string;
  readonly expectedQty: string;
  readonly materialSubmittalId: string;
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
  materialSubmittalId: '',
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
      materialSubmittalId: line.material?.submittal?.id ?? '',
    })) ?? [emptyLine()],
  };
}

const optional = <K extends string>(key: K, value: string) =>
  (value.trim() === '' ? {} : { [key]: value.trim() }) as Partial<Record<K, string>>;

/** The request the values make, or the paths of the fields that stop it. */
export function requestOf(
  values: FormValues,
): { readonly body: CreateDeliveryRequest } | { readonly wrong: ReadonlySet<string> } {
  const parsed = createDeliveryRequestSchema.safeParse({
    supplierName: values.supplierName,
    wbsNodeId: values.wbsNodeId,
    expectedOn: values.expectedOn,
    ...optional('holderOrgId', values.holderOrgId),
    ...optional('deliveryNoteNo', values.deliveryNoteNo),
    ...optional('poRef', values.poRef),
    lines: values.lines.map((line) => ({
      description: line.description,
      uom: line.uom,
      expectedQty: Number(line.expectedQty),
      ...optional('materialSubmittalId', line.materialSubmittalId),
    })),
  });
  return parsed.success
    ? { body: parsed.data }
    : { wrong: new Set(parsed.error.issues.map((issue) => issue.path.join('.'))) };
}
