/** What a screen asks before it offers the delivery log. The server checks every request itself. */
export const DELIVERY_PERMISSIONS = {
  view: 'delivery:view',
  attach: 'attachment:create',
} as const;
