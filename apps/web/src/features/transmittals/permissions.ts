export const TRANSMITTAL_PERMISSIONS = {
  view: 'transmittal:view',
  /** Also keeps the distribution lists: the catalogue has no permission of their own. */
  create: 'transmittal:create',
  send: 'transmittal:send',
} as const;
