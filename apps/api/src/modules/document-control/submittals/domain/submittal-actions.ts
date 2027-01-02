/**
 * Which commands a caller is offered on a submittal now (design 02 §3.3). The services refuse the
 * same cases; this is what the screen is told, so that it never offers a command that would fail.
 */
import type { SubmittalAction, SubmittalState } from '@pm/contracts';
import { checkCommand, type PreviousRevision } from './submittal-state.js';

export interface ActionPosition {
  /** Of the latest revision the caller may read. */
  readonly state: SubmittalState;
  readonly previousRevision: PreviousRevision;
  /** Whether any step of the current round has a decision. */
  readonly hasDecision: boolean;
  /** The company that sent this round has left, and the caller’s company may hold the record. */
  readonly senderLeft: boolean;
  /** Who sent the round under review; null when nothing is under review. */
  readonly submitterId: string | null;
  /** Whether another company was given the revision. */
  readonly sharedOutside: boolean;
  /** Whether the submittal was ever sent, and so has its number. */
  readonly wasSent: boolean;
}

export interface ActionViewer {
  readonly userId: string;
  /** The caller's rights on this record; each is false for a company that does not own it. */
  readonly mayEdit: boolean;
  readonly maySubmit: boolean;
  readonly mayClose: boolean;
  readonly mayCreate: boolean;
}

/**
 * A new revision follows a return, or the withdrawal of a submittal that was sent. After an approval it waits for the review actions (M02-5a),
 * without which a draft opened by mistake could be neither sent nor thrown away.
 */
export const mayBeRevised = ({ state, wasSent }: Pick<ActionPosition, 'state' | 'wasSent'>) =>
  state === 'returned' || state === 'rejected' || (state === 'withdrawn' && wasSent);

export function actionsFor(position: ActionPosition, viewer: ActionViewer): SubmittalAction[] {
  const allowed = (command: SubmittalAction) => checkCommand(command, position).ok;
  const offers: readonly (readonly [SubmittalAction, boolean])[] = [
    ['edit', viewer.mayEdit],
    ['submit', viewer.maySubmit],
    [
      'recall',
      viewer.maySubmit &&
        (position.senderLeft
          ? viewer.mayCreate
          : !position.sharedOutside && position.submitterId === viewer.userId),
    ],
    ['withdraw', viewer.mayClose],
    ['startRevision', viewer.mayCreate && mayBeRevised(position)],
  ];
  return offers.flatMap(([command, may]) => (may && allowed(command) ? [command] : []));
}
