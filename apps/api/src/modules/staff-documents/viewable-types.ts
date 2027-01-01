import type { Permission } from '@pm/policy';
import { documentAccess, type DocumentKind } from './document-access.js';

/**
 * The person document types a reader may be told of at all. A list or a count over many documents
 * is narrowed by this, so it says nothing of a document the reader could not open.
 */
export const viewableTypeIds = (
  may: (permission: Permission) => boolean,
  types: readonly (DocumentKind & { readonly id: string })[],
): string[] =>
  types.filter((type) => documentAccess(may, type, 'view') === 'allowed').map((type) => type.id);
