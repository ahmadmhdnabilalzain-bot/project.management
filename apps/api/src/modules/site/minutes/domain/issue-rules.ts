import type { MinuteItemInput } from '@pm/contracts';
import { ActionOwnerError, MinutesIncompleteError } from '../../site.errors.js';
import { type Company, expectsCopy } from './standing.js';

/** What the draft is checked against when it is issued. */
export interface IssueFacts {
  /** The day the meeting was held, in the project's time zone. */
  readonly heldOn: string;
  readonly issuer: string;
  readonly companies: ReadonlyMap<string, Company>;
  /** The main contractor that carries what a company without a login is asked to do (L-061). */
  readonly carrier: string | null;
  readonly names: ReadonlyMap<string, { readonly nameEn: string }>;
  /** Companies with somebody whose role reports an action done, and decides on one. */
  readonly canAct: ReadonlySet<string>;
  readonly canCheck: ReadonlySet<string>;
  readonly issuerUserId: string;
  /** `organisation user` of everyone who may decide on an action of their company. */
  readonly checkers: ReadonlySet<string>;
  /** `organisation user` of the people invited by name who were recorded as attending. */
  readonly attended: ReadonlySet<string>;
}

export interface CheckedAction {
  readonly assignee: string;
  /** The company without a login the assignee acts for. */
  readonly forCompany: string | null;
  readonly personId: string | null;
  readonly dueOn: string;
  readonly checker: string;
  readonly checkerUserId: string | null;
  readonly checkOn: string;
  /** What the line itself names; the rest is filled in, and a live action keeps its own. */
  readonly named: { readonly checker: boolean; readonly checkOn: boolean };
}

export interface CheckedItem extends Omit<MinuteItemInput, 'action'> {
  readonly action: CheckedAction | null;
}

const WHY = {
  suspended: 'is suspended',
  left: 'has left the project',
  not_joined: 'has not joined the project yet',
} as const;

type Refuse = (reason: string) => ActionOwnerError;

/** The company, taking part now; else why it cannot be asked, by name. */
function takingPart(organisationId: string, facts: IssueFacts, refuse: Refuse): Company {
  const company = facts.companies.get(organisationId);
  if (company?.standing === 'active') return company;
  if (!company) throw refuse('the company does not take part in the project.');
  const name = facts.names.get(organisationId)?.nameEn ?? 'the company';
  throw refuse(`${name} ${WHY[company.standing]}. Choose another company.`);
}

/** Who carries the action: the company asked, or the main contractor for one without a login. */
function carriedBy(
  organisationId: string,
  userId: string | null,
  facts: IssueFacts,
  refuse: Refuse,
): Pick<CheckedAction, 'assignee' | 'forCompany'> {
  if (takingPart(organisationId, facts, refuse).hasLogin) {
    return { assignee: organisationId, forCompany: null };
  }
  if (userId !== null) throw refuse('a company without a login has no person to name.');
  if (facts.carrier === null) throw refuse('there is no main contractor to carry it.');
  return { assignee: facts.carrier, forCompany: organisationId };
}

/**
 * The person named to check. Nobody named: whoever issues, when their company checks another's
 * work. A company that checks itself is left open, so that a colleague can accept (ledger L-083).
 */
function checkingPerson(
  named: string | null,
  { checker, assignee }: { checker: string; assignee: string },
  facts: IssueFacts,
  refuse: Refuse,
): string | null {
  if (named !== null) {
    if (facts.checkers.has(`${checker} ${named}`)) return named;
    throw refuse('name a person of the checking company who may check, or the company alone.');
  }
  const issuerChecks = checker === facts.issuer && assignee !== facts.issuer;
  return issuerChecks && facts.checkers.has(`${checker} ${facts.issuerUserId}`)
    ? facts.issuerUserId
    : null;
}

function checkedAction(item: MinuteItemInput, at: number, facts: IssueFacts): CheckedAction | null {
  if (item.kind !== 'action') return null;
  const refuse: Refuse = (reason) => new ActionOwnerError(`Item ${at + 1}: ${reason}`);
  if (item.action === null) throw refuse('name the company that acts and the date.');
  const { organisationId, userId, dueOn, checkOrganisationId, checkOn } = item.action;
  const named = item.action.checkerUserId;
  const { assignee, forCompany } = carriedBy(organisationId, userId, facts, refuse);
  const checker = checkOrganisationId ?? facts.issuer;
  if (!takingPart(checker, facts, refuse).hasLogin) {
    throw refuse('the company that checks needs a login.');
  }
  // A company may check what it asks of itself, never what another company asked of it.
  if (checker === assignee && checker !== facts.issuer) {
    throw refuse('the company asked cannot also check itself.');
  }
  if (!facts.canAct.has(assignee) || !facts.canCheck.has(checker)) {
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
  const checkerUserId = checkingPerson(named, { checker, assignee }, facts, refuse);
  return {
    assignee,
    forCompany,
    personId: userId,
    dueOn,
    checker,
    checkerUserId,
    checkOn: check,
    named: { checker: named !== null, checkOn: checkOn !== null },
  };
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
    if (
      item.taggedOrganisationIds.some((id) => {
        const tagged = facts.companies.get(id);
        return !tagged || !expectsCopy(tagged);
      })
    ) {
      throw new MinutesIncompleteError(
        `Item ${at + 1}: a tagged company has no login on the project.`,
      );
    }
    return { ...item, action: checkedAction(item, at, facts) };
  });
}
