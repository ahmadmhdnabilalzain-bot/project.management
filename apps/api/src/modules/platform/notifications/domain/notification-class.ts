/**
 * The classes of ADR-0015 D4. The locks are code, not data, so no tenant and no user can
 * unlock them: a locked channel cannot be turned off.
 */
export const NOTIFICATION_CLASSES = {
  safety_critical: { inAppLocked: true, emailLocked: true, emailByDefault: true },
  assignment: { inAppLocked: true, emailLocked: false, emailByDefault: true },
  deadline: { inAppLocked: true, emailLocked: false, emailByDefault: true },
  outcome: { inAppLocked: false, emailLocked: false, emailByDefault: true },
  activity: { inAppLocked: false, emailLocked: false, emailByDefault: false },
} as const;

export type NotificationClass = keyof typeof NOTIFICATION_CLASSES;

export const NOTIFICATION_URGENCIES = ['normal', 'urgent'] as const;
export type NotificationUrgency = (typeof NOTIFICATION_URGENCIES)[number];

export const NOTIFICATION_LOCALES = ['en', 'ar'] as const;
export type NotificationLocale = (typeof NOTIFICATION_LOCALES)[number];
