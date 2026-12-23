import type { Permission } from '@pm/policy';

/**
 * Which permission a person's document asks for. No company role today lacks one of these while
 * holding another, so the rule is kept here, on its own, where a test can hold it.
 */

export type DocumentAction = 'view' | 'create' | 'edit';

export interface DocumentKind {
  readonly domain: string;
  readonly health: boolean;
}

/** Competency certificates have their own permissions (design section 9.2). */
export const documentPermission = (domain: string, action: DocumentAction): Permission =>
  `${domain === 'competency' ? 'person_certificate' : 'person_document'}:${action}`;

/**
 * `hidden`: the caller may not know it is there (404). `refused`: they see it and may not do this
 * (403). A health document needs `view_health` for every action and is hidden without it.
 */
export function documentAccess(
  may: (permission: Permission) => boolean,
  { domain, health }: DocumentKind,
  action: DocumentAction,
): 'allowed' | 'hidden' | 'refused' {
  if (health && !may('person_document:view_health')) return 'hidden';
  if (!may(documentPermission(domain, 'view'))) return 'hidden';
  return may(documentPermission(domain, action)) ? 'allowed' : 'refused';
}
