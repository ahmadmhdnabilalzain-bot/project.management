/** The catalogue's codes for what these screens offer; the server decides either way. */
export const SITE_PERMISSIONS = {
  view: 'dsr:view',
  record: 'dsr:edit',
  configure: 'project:edit_site_settings',
} as const;
