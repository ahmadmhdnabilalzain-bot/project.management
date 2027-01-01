/** What each state of a claim still allows the contractor (design §6.2). */
import type { EotAction, EotStatus } from '@pm/contracts';

const OPEN: readonly EotAction[] = ['edit', 'submit', 'withdraw'];

/** What was sent back or refused is corrected and sent again. In review nothing is touched. */
const AGAIN: readonly EotAction[] = ['edit', 'submit'];

const ACTIONS: Readonly<Partial<Record<EotStatus, readonly EotAction[]>>> = {
  draft: OPEN,
  notice_served: OPEN,
  returned: AGAIN,
  rejected: AGAIN,
};

/** While a claim is in one of these, a reviewer's company on the contract moves it. */
export const REVIEW_STATUSES: readonly EotStatus[] = ['under_assessment', 'awaiting_owner'];

export const actionsOf = (status: EotStatus): readonly EotAction[] => ACTIONS[status] ?? [];

export const isEditable = (status: EotStatus): boolean => actionsOf(status).includes('edit');
