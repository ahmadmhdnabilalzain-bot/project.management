import type { MinuteItemInput } from '@pm/contracts';
import { ActionOwnerError, MinutesIncompleteError } from '../../site.errors.js';

/** What the draft is checked against when it is issued. */
export interface IssueFacts {
  /** The day the meeting was held, in the project's time zone. */
  readonly heldOn: string;
  readonly issuer: string;
  /** Companies with a login that take part now. */
  readonly active: ReadonlySet<string>;
  /** Companies with a login, a suspended one included: they still read. */
  readonly readable: ReadonlySet<string>;
  /** Companies with somebody whose role reports an action done, and decides on one. */
  readonly canAct: ReadonlySet<string>;
  readonly canCheck: ReadonlySet<string>;
  /** `organisation user` of the people invited by name who were recorded as attending. */
  readonly attended: ReadonlySet<string>;
}

export interface CheckedAction {
  readonly assignee: string;
  readonly personId: string | null;
  readonly dueOn: string;
  readonly checker: string;
  readonly checkOn: string;
}

export interface CheckedItem extends Omit<MinuteItemInput, 'action'> {
  readonly action: CheckedAction | null;
}

function checkedAction(item: MinuteItemInput, at: number, facts: IssueFacts): CheckedAction | null {
  if (item.kind !== 'action') return null;
  const refuse = (reason: string) => new ActionOwnerError(`Item ${at + 1}: ${reason}`);
  if (item.action === null) throw refuse('name the company that acts and the date.');
  const { organisationId, userId, dueOn, checkOrganisationId, checkOn } = item.action;
  const checker = checkOrganisationId ?? facts.issuer;
  if (!facts.active.has(organisationId) || !facts.active.has(checker)) {
    throw refuse('the company does not take part in the project with a login.');
  }
  if (!facts.canAct.has(organisationId) || !facts.canCheck.has(checker)) {
    throw refuse(
      'nobody of that company on the project has a role that can take this step. The client side reads actions; it does not do or check them.',
    );
  }
  if (userId !== null && !facts.attended.has(`${organisationId} ${userId}`)) {
    throw refuse('name a person of that company who attended the meeting, or the company alone.');
  }
  if (dueOn < facts.heldOn) throw refuse('the date is before the meeting.');
  const check = checkOn ?? dueOn;
  if (check < dueOn) throw refuse('the day of the check is before the date it is due.');
  return { assignee: organisationId, personId: userId, dueOn, checker, checkOn: check };
}

/** The items as they will be issued, or the first thing that is missing. */
export function checkForIssue(
  items: readonly MinuteItemInput[],
  facts: IssueFacts,
): readonly CheckedItem[] {
  if (items.length === 0) throw new MinutesIncompleteError('The minutes have no item yet.');
  return items.map((item, at) => {
    if (item.kind === 'decision' && item.decidedByPartyClass === null) {
      throw new MinutesIncompleteError(`Item ${at + 1}: say which side decided.`);
    }
    if (item.taggedOrganisationIds.some((id) => !facts.readable.has(id))) {
      throw new MinutesIncompleteError(
        `Item ${at + 1}: a tagged company has no login on the project.`,
      );
    }
    return { ...item, action: checkedAction(item, at, facts) };
  });
}
