import type {
  AuthorityChoices,
  AuthorityRequirementState,
  AuthorityVisit,
  InspectionNode,
} from '@pm/contracts';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { BadgeTone } from '../../components/ui';
import { useNames } from '../quality/names';

export const STATE_TONE: Record<AuthorityRequirementState, BadgeTone> = {
  withdrawn: 'neutral',
  not_applicable: 'neutral',
  unanswered: 'warning',
  waived: 'info',
  reapproval_needed: 'danger',
  missing: 'warning',
  in_progress: 'info',
  awaiting_acceptance: 'info',
  failed: 'danger',
  open_actions: 'warning',
  expired: 'danger',
  met: 'success',
};

export const VISIT_TONE: Record<AuthorityVisit['status'], BadgeTone> = {
  requested: 'neutral',
  scheduled: 'info',
  held: 'warning',
  result_recorded: 'success',
  cancelled: 'neutral',
};

/** "demo.civil_protection" read aloud, for a key that has no words of its own. */
export const readable = (key: string): string => {
  const words = (key.split('.').at(-1) ?? key).replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** Ids and rule keys as the reader's words. */
export function useAuthorityNames(choices: AuthorityChoices | undefined) {
  const { t } = useTranslation('authority');
  const { name } = useNames();
  const company = useCallback(
    (id: string) => {
      const found = choices?.companies.find((one) => one.id === id);
      return found === undefined ? t('unknownCompany') : name(found);
    },
    [choices, name, t],
  );
  const place = useCallback(
    (id: string): InspectionNode | undefined => choices?.locations.find((one) => one.id === id),
    [choices],
  );
  const authority = useCallback(
    (key: string) =>
      t(`authorityName.${key.replaceAll('.', '_')}` as 'authorityName.demo_municipality', {
        defaultValue: readable(key),
      }),
    [t],
  );
  const visitType = useCallback(
    (type: string) => t(`visitType.${type}` as 'visitType.other', { defaultValue: readable(type) }),
    [t],
  );
  return { company, place, authority, visitType, name };
}

/** The companies a form may name: those still on the project. */
export const offeredCompanies = (choices: AuthorityChoices | undefined) =>
  (choices?.companies ?? []).filter((one) => one.isActive);

export const VISIT_TYPES = [
  'structural_pour',
  'piling',
  'shoring',
  'demolition',
  'periodic_site',
  'hse_site',
  'fire_systems_installation',
  'electrical_connection',
  'pre_completion_joint',
  'final_survey',
  'phase_closure_report',
  'other',
] as const;
