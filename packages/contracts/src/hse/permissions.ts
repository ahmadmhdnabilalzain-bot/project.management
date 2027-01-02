/** The catalogue strings HSE uses (spec 01 §3.3). */
export const PTW_PERMISSIONS = {
  view: 'ptw:view',
  create: 'ptw:create',
  edit: 'ptw:edit',
  submit: 'ptw:submit',
  issue: 'ptw:issue',
  authorise: 'ptw:authorise',
  renew: 'ptw:renew',
  suspend: 'ptw:suspend',
  close: 'ptw:close',
} as const;

export const INCIDENT_PERMISSIONS = {
  view: 'incident:view',
  create: 'incident:create',
} as const;
