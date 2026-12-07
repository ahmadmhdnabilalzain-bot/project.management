import { describe, expect, it } from 'vitest';
import { PERMISSION_SCOPES, PERMISSIONS, type Permission } from './generated/catalogue.js';
import { ROLE_GRANTS, ROLE_IDS } from './generated/role-grants.js';

/**
 * Catalogue coverage invariants (P-CAT).
 *
 * 1. Every string a role template grants exists in the catalogue (spec 01 R-34).
 * 2. Every catalogue string is granted by at least one role template, unless it is listed
 *    below with the reason nobody holds it. An entry here is a decision, not a convenience:
 *    add one only with a reason, and remove it when the string gains a holder.
 */

/** Strings that no role template holds, and why. Operator-plane strings are derived, not listed. */
const UNHELD_ON_PURPOSE: Readonly<Record<string, string>> = {
  // Removed from scope by L-049 (no post-handover phase, no unit sales). Spec 01 3.3 says so.
  'dlp:view': 'L-049: no post-handover phase. Kept until spec 04 is edited',
  'dlp:create': 'L-049: no post-handover phase. Kept until spec 04 is edited',
  'dlp:edit': 'L-049: no post-handover phase. Kept until spec 04 is edited',
  'dlp:classify': 'L-049: no post-handover phase. Kept until spec 04 is edited',
  'dlp:close': 'L-049: no post-handover phase. Kept until spec 04 is edited',
  'buyer_handover:view': 'L-049: no unit sales. Kept until spec 05 is edited',
  'buyer_handover:create': 'L-049: no unit sales. Kept until spec 05 is edited',
  'buyer_handover:edit': 'L-049: no unit sales. Kept until spec 05 is edited',
  'buyer_handover:close': 'L-049: no unit sales. Kept until spec 05 is edited',
  // The bidder party class and principal kind are not in spec 01 3.4.1 yet (P-CAT open question 2).
  'tender_bid:create': 'bidder class only (tender design 4.2), class lands with the tender slice',
  'tender_bid:edit': 'bidder class only (tender design 4.2), class lands with the tender slice',
  'tender_bid:submit': 'bidder class only (tender design 4.2), class lands with the tender slice',
  'tender_bid:withdraw': 'bidder class only (tender design 4.2), class lands with the tender slice',
  'tender_clarification:create': 'the bidder asks the question (tender design 4.2)',
  'tender_addendum:edit': 'the bidder acknowledges the addendum (tender design 4.2)',
  // The company PRO role needs the case-grant condition A10, which the engine does not model yet
  // (P-CAT open question 3). Without A10 the role would read every staff document of its organisation.
  'pro_case:process': 'company PRO role waits for condition A10 (staff documents design 9.3)',
  // Suppliers have no login role template before R3 (spec 01 3.7, spec 06).
  'plant_timesheet:countersign': 'the hire supplier countersigns. Supplier logins are R3',
};

const known = new Set<string>(PERMISSIONS);
const heldBy = (permission: Permission) =>
  ROLE_IDS.filter((id) => (ROLE_GRANTS[id].permissions as readonly string[]).includes(permission));

describe('catalogue coverage (P-CAT)', () => {
  it('every string a role template grants exists in the catalogue', () => {
    for (const id of ROLE_IDS) {
      for (const permission of ROLE_GRANTS[id].permissions) {
        expect(known.has(permission), `${id}: ${permission}`).toBe(true);
      }
    }
  });

  it('every catalogue string has a holder, an operator-plane mark, or a recorded reason', () => {
    const orphans = PERMISSIONS.filter(
      (permission) =>
        heldBy(permission).length === 0 &&
        PERMISSION_SCOPES[permission] !== 'operator_plane' &&
        !(permission in UNHELD_ON_PURPOSE),
    );
    expect(orphans, `unheld strings: ${orphans.join(', ')}`).toEqual([]);
  });

  it('the unheld list is not stale: every entry is a catalogue string that nobody holds', () => {
    for (const permission of Object.keys(UNHELD_ON_PURPOSE)) {
      expect(known.has(permission), `${permission} is not in the catalogue`).toBe(true);
      expect(heldBy(permission as Permission), `${permission} now has a holder`).toEqual([]);
    }
  });

  it('no operator-plane (O) string is held by any role template', () => {
    const operatorStrings = PERMISSIONS.filter((p) => PERMISSION_SCOPES[p] === 'operator_plane');
    expect(operatorStrings.length).toBeGreaterThan(0);
    for (const permission of operatorStrings) {
      expect(heldBy(permission), permission).toEqual([]);
    }
  });
});
