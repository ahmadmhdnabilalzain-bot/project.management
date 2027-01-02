import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** The tables the blocker register owns (design `docs/design/blocker-register.md` section 2.5). */
export const tableClasses: AreaTableClasses = {
  blocker_late_notices: 'WSH',
  blocker_updates: 'WSH',
  blockers: 'WSH',
};
