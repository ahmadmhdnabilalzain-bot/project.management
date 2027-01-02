/** The states of a claim this slice reaches, and what each one still allows (design §6.2). */
import type { EotAction, EotStatus } from '@pm/contracts';

const OPEN: readonly EotAction[] = ['edit', 'submit', 'withdraw'];

/** The states after submission are moved by the approval chain, which is the next slice. */
const ACTIONS: Readonly<Partial<Record<EotStatus, readonly EotAction[]>>> = {
  draft: OPEN,
  notice_served: OPEN,
};

export const actionsOf = (status: EotStatus): readonly EotAction[] => ACTIONS[status] ?? [];

export const isEditable = (status: EotStatus): boolean => actionsOf(status).includes('edit');
