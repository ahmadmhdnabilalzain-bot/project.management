import { getProjectCodeBasisRoute, putProjectCodeBasisRoute } from './code-basis.js';
import {
  getHintProjectSettingsRoute,
  getHintSettingsRoute,
  putHintProjectSettingsRoute,
  putHintSettingsRoute,
} from './settings.js';

export const HINT_ROUTES = [
  getProjectCodeBasisRoute,
  putProjectCodeBasisRoute,
  getHintSettingsRoute,
  putHintSettingsRoute,
  getHintProjectSettingsRoute,
  putHintProjectSettingsRoute,
] as const;
