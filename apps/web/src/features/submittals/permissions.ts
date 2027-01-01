/** The catalogue's codes for what these screens offer; the server decides either way. */
export const SUBMITTAL_PERMISSIONS = {
  view: 'submittal:view',
  create: 'submittal:create',
  send: 'submittal:send_subcontractor',
  manageContacts: 'subcontractor_contact:manage',
} as const;
