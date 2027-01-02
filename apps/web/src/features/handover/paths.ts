export const HANDOVER_PATH = '/projects/$projectId/handover';
export const ITEMS_PATH = '/projects/$projectId/handover/items';
export const ITEM_PATH = '/projects/$projectId/handover/items/$itemId';
export const CERTIFICATES_PATH = '/projects/$projectId/handover/certificates';
export const CERTIFICATE_PATH = '/projects/$projectId/handover/certificates/$tocId';

export const inProject = (path: string, projectId: string): string =>
  path.replace('$projectId', projectId);
