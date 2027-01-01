import { headcountRoute } from './headcount.js';
import { absentRoute, lateRoute, manpowerRoute, musterRoute, presenceRoute } from './presence.js';

export * from './constants.js';
export * from './headcount.js';
export * from './presence.js';

export const ATTENDANCE_READ_ROUTES = [
  headcountRoute,
  presenceRoute,
  musterRoute,
  lateRoute,
  absentRoute,
  manpowerRoute,
] as const;
