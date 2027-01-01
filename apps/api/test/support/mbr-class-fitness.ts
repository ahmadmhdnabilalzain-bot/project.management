/**
 * The membership rule of class MBR (ADR-0005 Amendment 10, ADR-0020), part of the table-class
 * fitness check. A row is reachable by the members of its conversation only, so every command needs
 * a restrictive `mbr_membership*` policy that asks about the signed-in person. A predicate such as
 * `true`, or one that looks at the row's company alone, is refused.
 */

const POLICY_PREFIX = 'mbr_membership';
/** What a predicate has to consult to be about the person and not only the row. */
const ASKS_ABOUT_THE_PERSON = ['chat_is_member(', 'chat_may_add_member(', "'app.user_id'"];
const COMMANDS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] as const;

export interface MbrPolicy {
  readonly policyname: string;
  readonly permissive: string;
  readonly cmd: string;
  readonly qual: string | null;
  readonly with_check: string | null;
}

const asks = (expression: string | null): boolean =>
  expression !== null && ASKS_ABOUT_THE_PERSON.some((call) => expression.includes(call));

/** INSERT has only a WITH CHECK, SELECT and DELETE only a USING; UPDATE needs what it writes too. */
function guards(policy: MbrPolicy, command: (typeof COMMANDS)[number]): boolean {
  if (command === 'INSERT') return asks(policy.with_check ?? policy.qual);
  if (!asks(policy.qual)) return false;
  return policy.with_check === null || asks(policy.with_check);
}

export function mbrViolations(table: string, policies: readonly MbrPolicy[]) {
  const restrictive = policies.filter(
    (policy) => policy.policyname.startsWith(POLICY_PREFIX) && policy.permissive === 'RESTRICTIVE',
  );
  const open = COMMANDS.filter((command) => {
    const covering = restrictive.filter((policy) => policy.cmd === command || policy.cmd === 'ALL');
    return !covering.some((policy) => guards(policy, command));
  });
  return open.length === 0
    ? []
    : [
        {
          table,
          rule: 'class-restrictive-policy-trivial' as const,
          detail: `no RESTRICTIVE "${POLICY_PREFIX}*" policy asks about the person for ${open.join(', ')}`,
        },
      ];
}
