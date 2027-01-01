import { PARTY_CLASSES } from '@pm/contracts';
import type { LintOptions } from '@pm/forms';
import { PERMISSIONS } from '@pm/policy';

/**
 * What the publish checks compare a definition with (design forms-builder §2.6). A list that is
 * empty here has no owner yet, so a definition that needs it cannot be published: workflow
 * templates arrive with routed submissions. The one host record so far is the work inspection.
 * Computed fields stay off until the leader answers FQ-1 (design §1.2).
 */
export const FORM_LINT_OPTIONS: LintOptions = {
  catalogue: {
    units: new Set(['mm', 'm', 'm2', 'm3', 'kg', 't', 'mpa', 'c', 'bp', 'pct_points', 'aed']),
    moneyUnits: new Set(['aed']),
    permissions: new Set(PERMISSIONS),
    workflowTemplateKeys: new Set(),
    hostTypes: new Set(['wir']),
    // An inspection holds yes, no or not applicable for each line (design 04 Q-4).
    checklistHosts: new Map([['wir', 'quality.wir.']]),
    partyTypes: new Set(PARTY_CLASSES),
  },
  computedFieldsEnabled: false,
  // Contract forms carry prices; their contract-class tables do not exist yet (ruling R9).
  contractFormsAllowed: false,
};
