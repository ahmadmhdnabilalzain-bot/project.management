/**
 * Which screens show something of a signed-in person. Outside that phase they are not in the
 * navigator at all, so nothing of theirs stays mounted or in the history.
 */
export const SIGNED_IN_SCREENS = [
  'bell',
  'drawings/[drawingId]',
  'home',
  'projects/[projectId]/blocker',
  'projects/[projectId]/index',
  'settings',
  'unsent',
  'work',
] as const;

/** Screens that show nothing of anybody: where a start and a sign-in pass through. */
export const OPEN_SCREENS = ['callback', 'connect', 'index', 'sign-in'] as const;
