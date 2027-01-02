/** What may be done to an item in each state, and by whom. Pure: no database, no request. */
import type { CloseoutAction, CloseoutStatus } from '@pm/contracts';
import type { Permission } from '@pm/policy';

const EDITABLE: readonly CloseoutStatus[] = ['draft', 'returned', 'reopened'];

export const isEditable = (status: CloseoutStatus): boolean => EDITABLE.includes(status);

/** What a permission is asked about: whose item, and in which discipline. */
export interface ItemRecord {
  readonly ownerOrgId: string;
  readonly disciplineCode: string | null;
}

export interface ItemViewer {
  readonly userId: string;
  readonly orgId: string;
  /** A contractor or subcontractor class company writes only what it provides itself. */
  readonly contractorSide: boolean;
  may(permission: Permission, item: ItemRecord): boolean;
  /** The certificate is issued: nothing new that is required is accepted. */
  readonly worksTakenOver: boolean;
}

export interface ItemStanding extends ItemRecord {
  readonly status: CloseoutStatus;
  readonly required: boolean;
}

export const isWaivable = (item: Pick<ItemStanding, 'status' | 'required'>): boolean =>
  item.required && isEditable(item.status);

export const mayWriteItem = (viewer: ItemViewer, ownerOrgId: string): boolean =>
  !viewer.contractorSide || viewer.orgId === ownerOrgId;

export function actionsFor(viewer: ItemViewer, item: ItemStanding): CloseoutAction[] {
  const { status, ownerOrgId } = item;
  const own = viewer.orgId === ownerOrgId;
  const may = (permission: Permission) => viewer.may(permission, item);
  const editable = isEditable(status);
  const offered: [CloseoutAction, boolean][] = [
    ['edit', editable && mayWriteItem(viewer, ownerOrgId) && may('closeout:edit')],
    ['attach', editable && own && may('closeout:edit')],
    ['submit', editable && own && may('closeout:submit')],
    ['set_not_applicable', editable && may('closeout:approve')],
    [
      'restore',
      status === 'not_applicable' &&
        may('closeout:approve') &&
        !(viewer.worksTakenOver && item.required),
    ],
    [
      'request_waiver',
      isWaivable(item) && mayWriteItem(viewer, ownerOrgId) && may('closeout:create'),
    ],
    ['request_due_date', editable && own && may('closeout:submit')],
    // Nobody of the contractor's side takes an acceptance back, as nobody of it gives one.
    ['reopen', status === 'accepted' && !viewer.contractorSide && may('closeout:reopen')],
  ];
  return offered.filter(([, allowed]) => allowed).map(([action]) => action);
}
